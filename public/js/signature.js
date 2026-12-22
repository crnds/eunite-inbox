// The agent's signature: a small rich-text editor for Settings and the preview in the composer.
// Pasted HTML is copied element by element through an allowlist; nothing is ever written with innerHTML.
import { h, api, toast } from './util.js';
import { icon, openPopover } from './ui.js';
import { t } from './i18n.js';

const TAGS = new Set(['A', 'B', 'BLOCKQUOTE', 'BR', 'DIV', 'EM', 'FONT', 'I', 'IMG', 'LI', 'OL', 'P', 'SPAN', 'STRONG', 'U', 'UL', 'TABLE', 'TBODY', 'TR', 'TD']);
const ATTRIBUTES = {
  A: ['href'], IMG: ['src', 'alt', 'width', 'height'], FONT: ['color', 'size', 'face'],
  TABLE: ['border', 'cellpadding', 'cellspacing'], TD: ['align', 'valign', 'width', 'colspan', 'rowspan'], P: ['align'], DIV: ['align'],
};
const DROP = new Set(['SCRIPT', 'STYLE', 'TITLE', 'HEAD', 'META', 'TEMPLATE', 'NOSCRIPT']);
const IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,/i;
const LINK = /^(https?:|mailto:|tel:)/i;
const MAX_IMAGE_PX = 600;   // stored size; enough for sharp logos on high-DPI screens
const SHOWN_PX = 240;       // default width in the mail
const SIZES = [['Small', 120], ['Medium', 200], ['Large', 320]]; // translated when shown

/** Copies allowed elements and attributes from `from` into `into`. Other elements leave only their text. */
function copy(from, into) {
  for (const node of from.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) { into.append(node.data); continue; }
    if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.tagName)) continue;
    if (!TAGS.has(node.tagName)) { copy(node, into); continue; }
    if (node.tagName === 'IMG' && !IMAGE.test(node.getAttribute('src') ?? '')) continue;
    const element = document.createElement(node.tagName.toLowerCase());
    for (const name of ATTRIBUTES[node.tagName] ?? []) {
      const value = node.getAttribute(name);
      if (value !== null && (name !== 'href' || LINK.test(value.trim()))) element.setAttribute(name, value);
    }
    into.append(copy(node, element));
  }
  return into;
}

/** Safe nodes for a stored or pasted signature. DOMParser documents are inert: nothing loads or runs. */
export const signatureNodes = (html) => copy(new DOMParser().parseFromString(html ?? '', 'text/html').body, document.createDocumentFragment());

function serialize(root) {
  const box = copy(root, document.createElement('div'));
  return box.textContent.trim() || box.querySelector('img') ? box.innerHTML.trim() : '';
}

// ---- loading and saving ----

let cached = null;
/** The saved signature, fetched once per session. Rejects when it cannot be read. */
export function loadSignature() {
  cached ??= api('GET', 'signature').then((r) => r.html, (error) => { cached = null; throw error; });
  return cached;
}
export async function saveSignature(html) {
  const result = await api('PUT', 'signature', { html });
  cached = Promise.resolve(result.html);
  return result.html;
}
export const forgetSignature = () => { cached = null; };

// ---- editor ----

/**
 * Reads an image file and returns an <img> with a data: URL.
 * keep (the message): the file as it is, at its real size, no width set; a kind mail cannot carry (BMP…) becomes a PNG
 * of the same pixels. Otherwise (the signature): shrunk to MAX_IMAGE_PX wide and shown `shown` wide, so every mail stays small.
 */
async function imageFrom(file, { keep = false, shown = SHOWN_PX } = {}) {
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(t('This image could not be read.')));
    reader.readAsDataURL(file);
  });
  const picture = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(t('This file is not an image the app can use. Try PNG or JPEG.')));
    img.src = url;
  });
  let src = url;
  let width = picture.naturalWidth;
  if (keep ? !IMAGE.test(url) : width > MAX_IMAGE_PX || !IMAGE.test(url)) {
    if (!keep) width = Math.min(width, MAX_IMAGE_PX);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.round(picture.naturalHeight * (width / picture.naturalWidth));
    canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
    src = keep ? canvas.toDataURL('image/png') : canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9);
  }
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  if (!keep) img.setAttribute('width', String(Math.min(width, shown)));
  return img;
}

const INDENT = '\u00a0'.repeat(4); // a wide space that mail keeps: tabs and plain spaces are squeezed to one in HTML

/**
 * Tab in the message: in a list, the item moves one level in (Shift+Tab: out); elsewhere a wide space goes in
 * (Shift+Tab takes the one just before the cursor away). Escape, then Tab, leaves the box as usual,
 * so the keyboard is never stuck in it; so does Shift+Tab with nothing to take away.
 */
function indentWithTab(area) {
  let leaving = false;
  area.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { leaving = true; return; }
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) { leaving = false; return; }
    if (leaving) { leaving = false; return; }
    const selection = getSelection();
    const node = selection.rangeCount ? selection.getRangeAt(0).startContainer : null;
    if (!node || !area.contains(node)) return;
    const inList = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('li');
    if (inList && area.contains(inList)) {
      e.preventDefault();
      document.execCommand(e.shiftKey ? 'outdent' : 'indent');
      return;
    }
    if (!e.shiftKey) {
      e.preventDefault();
      document.execCommand('insertText', false, INDENT);
      return;
    }
    // Shift+Tab: take away a wide space just before the cursor, if there is one.
    const range = selection.getRangeAt(0);
    // The browser may keep it as non-breaking and plain spaces taking turns, so any 4 spaces of either kind.
    if (range.collapsed && node.nodeType === Node.TEXT_NODE && /[\u00a0 ]{4}$/.test(node.data.slice(0, range.startOffset))) {
      e.preventDefault();
      for (let i = 0; i < INDENT.length; i += 1) document.execCommand('delete');
    }
  });
}

/**
 * A small rich-text editor: the signature in Settings, and the message in the composer.
 * @param {string} html the saved text
 * @param {{label?: string, compose?: boolean, onFiles?: (files: File[]) => void}} [options]
 *   compose: bigger pictures and a taller box; onFiles gets dropped or pasted files that are not pictures
 * @returns {{element: HTMLElement, area: HTMLElement, html: () => string, text: () => string, setHtml: (html: string) => void, insertText: (text: string) => void}}
 */
export function signatureEditor(html, { label = t('Signature'), compose = false, onFiles } = {}) {
  const sizes = compose ? [['Small', 240], ['Medium', 400], ['Large', 600]] : SIZES;
  const area = h('div', { class: `signature-editor${compose ? ' compose-editor' : ''}`, contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, spellcheck: 'true' });
  area.append(signatureNodes(html));
  let picked = null; // the image the size buttons change

  // Toolbar clicks can move focus away; put the caret back where the agent left it.
  let lastRange = null;
  const remember = () => { const sel = getSelection(); if (sel.rangeCount && area.contains(sel.anchorNode)) lastRange = sel.getRangeAt(0).cloneRange(); };
  document.addEventListener('selectionchange', remember);
  const run = (command, value = null) => {
    const sel = getSelection();
    if (document.activeElement !== area || !sel.rangeCount || !area.contains(sel.anchorNode)) {
      area.focus();
      if (lastRange && area.contains(lastRange.startContainer)) { sel.removeAllRanges(); sel.addRange(lastRange); }
    }
    document.execCommand('styleWithCSS', false, false); // <b>, <i>, <font>: no style attributes, which the page policy blocks
    const keep = /List$/.test(command) && sel.isCollapsed ? caretOffset() : null;
    document.execCommand(command, false, value);
    if (keep !== null) placeCaret(keep); // Chrome moves the caret to the start of a new list
  };
  function caretOffset() {
    const range = getSelection().getRangeAt(0);
    const before = document.createRange();
    before.selectNodeContents(area);
    before.setEnd(range.endContainer, range.endOffset);
    return before.toString().length;
  }
  function placeCaret(offset) {
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(), left = offset; node; node = walker.nextNode()) {
      if (left <= node.data.length) {
        const range = document.createRange();
        range.setStart(node, left);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return;
      }
      left -= node.data.length;
    }
  }
  const insertNodes = (nodes) => { const box = document.createElement('div'); box.append(nodes); run('insertHTML', serialize(box)); };
  async function insertImages(files) {
    for (const file of files) {
      try { insertNodes(await imageFrom(file, { keep: compose })); } catch (error) { toast(error.message); }
    }
  }

  // Only the width is set, so the height follows and the picture keeps its shape; Real size takes both away.
  const resize = (px) => { if (!picked) return; if (px) picked.setAttribute('width', String(px)); else picked.removeAttribute('width'); picked.removeAttribute('height'); area.dispatchEvent(new Event('input', { bubbles: true })); };
  const sizeButtons = [...sizes, ...(compose ? [['Real size', 0]] : [])].map(([label, px]) => h('button', { type: 'button', class: 'tool', disabled: true, onclick: () => resize(px) }, t(label)));
  const pick = (img) => {
    picked?.classList.remove('picked');
    picked = img;
    img?.classList.add('picked');
    for (const b of sizeButtons) b.disabled = !img;
  };
  area.addEventListener('click', (e) => pick(e.target instanceof HTMLImageElement ? e.target : null));
  area.addEventListener('keydown', () => pick(null));
  if (compose) indentWithTab(area);

  area.addEventListener('paste', (e) => {
    const data = e.clipboardData;
    const html = data.getData('text/html');
    const pasted = html ? signatureNodes(html) : null;
    const images = [...data.files].filter((f) => f.type.startsWith('image/'));
    const others = [...data.files].filter((f) => !f.type.startsWith('image/'));
    if (onFiles && others.length && !images.length && !(pasted && pasted.textContent.trim())) { e.preventDefault(); onFiles(others); return; }
    // Text copied together with a picture (e.g. an old signature) wins; a copied picture alone becomes an image.
    if (pasted && pasted.textContent.trim()) { e.preventDefault(); insertNodes(pasted); return; }
    if (images.length) { e.preventDefault(); insertImages(images); return; }
    if (pasted) { e.preventDefault(); insertNodes(pasted); }
  });
  area.addEventListener('drop', (e) => {
    const dropped = [...(e.dataTransfer?.files ?? [])];
    const images = dropped.filter((f) => f.type.startsWith('image/'));
    const others = dropped.filter((f) => !f.type.startsWith('image/'));
    if (onFiles && others.length) { e.preventDefault(); onFiles(others); }
    if (!images.length) return;
    e.preventDefault();
    const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (range) { const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); }
    insertImages(images);
  });

  const picker = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onchange: () => { insertImages([...picker.files]); picker.value = ''; } });
  const linkButton = h('button', { type: 'button', class: 'tool', title: t('Link'), 'aria-label': t('Link'), onclick: () => addLink(linkButton) }, t('Link'));
  function addLink(anchor) {
    const selection = getSelection();
    const range = selection.rangeCount && area.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    const input = h('input', { type: 'url', placeholder: 'https://eunite.com', 'aria-label': t('Link address') });
    const popover = openPopover(anchor, h('form', { class: 'link-form', onsubmit: (e) => {
      e.preventDefault();
      let url = input.value.trim();
      if (!url) return;
      if (!LINK.test(url)) url = url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`;
      popover.close();
      area.focus();
      if (range) { selection.removeAllRanges(); selection.addRange(range); }
      if (range && !range.collapsed) run('createLink', url);
      else { const a = document.createElement('a'); a.href = url; a.textContent = input.value.trim(); insertNodes(a); }
    } }, input, h('button', { type: 'submit', class: 'primary' }, t('Add link'))), { label: t('Add a link') });
    input.focus();
  }

  const tool = (label, command, text) => h('button', { type: 'button', class: `tool tool-${command}`, title: t(label), 'aria-label': t(label), onmousedown: (e) => e.preventDefault(), onclick: () => run(command) }, text);
  const toolbar = h('div', { class: 'signature-tools', role: 'toolbar', 'aria-label': compose ? t('Text formatting') : t('Format the signature') },
    tool('Bold', 'bold', 'B'), tool('Italic', 'italic', 'I'), tool('Underline', 'underline', 'U'),
    h('button', { type: 'button', class: 'tool tool-list', title: t('Bulleted list'), 'aria-label': t('Bulleted list'), onmousedown: (e) => e.preventDefault(), onclick: () => run('insertUnorderedList') }, `• ${t('List')}`),
    h('button', { type: 'button', class: 'tool tool-list', title: t('Numbered list'), 'aria-label': t('Numbered list'), onmousedown: (e) => e.preventDefault(), onclick: () => run('insertOrderedList') }, `1. ${t('List')}`),
    linkButton,
    h('button', { type: 'button', class: 'tool', onclick: () => picker.click() }, icon('image'), t('Image')),
    h('span', { class: 'tool-group', role: 'group', 'aria-label': t('Image size') }, h('span', { class: 'tool-label' }, t('Image size')), sizeButtons),
    picker);

  const lines = (text) => { const box = document.createElement('div'); text.split('\n').forEach((line, i) => { if (i) box.append(document.createElement('br')); box.append(line); }); return box; };
  return {
    element: h('div', { class: `signature-field${compose ? ' compose-field' : ''}` }, toolbar, area), area,
    html: () => serialize(area),
    /** Bytes of the pictures in the text (data: URLs), which go out as inline attachments. */
    pictureBytes: () => [...area.querySelectorAll('img[src^="data:"]')].reduce((sum, img) => { const data = img.getAttribute('src').split(',')[1] ?? ''; return sum + Math.floor(data.replace(/\s+/g, '').length * 3 / 4); }, 0),
    text: () => area.innerText.trim(),
    setHtml: (value) => area.replaceChildren(signatureNodes(value)),
    appendHtml: (value) => { area.append(document.createElement('br'), signatureNodes(value)); area.dispatchEvent(new Event('input', { bubbles: true })); },
    insertText: (text) => { area.focus(); insertNodes(lines(text)); },
  };
}

/**
 * The signature under the message in the composer, with a box to leave it out of this one mail.
 * A load that fails is retried and never means "no signature": the mail is still signed (the server holds the
 * signature), and the agent sees a note instead of a silent gap. `settled()` lets Send wait for a load in flight.
 */
export function signaturePreview() {
  const box = h('div', { class: 'signature-preview paper' });
  const include = h('input', { type: 'checkbox', checked: true, onchange: () => box.classList.toggle('left-out', !include.checked) });
  const note = h('p', { class: 'problem', role: 'status', hidden: true }, t('Your signature could not be loaded here. It is still added when you send.'), ' ',
    h('button', { type: 'button', class: 'link', onclick: () => start(true) }, t('Try again')));
  const element = h('div', { class: 'signature-block', hidden: true }, h('label', { class: 'check' }, include, t('Add my signature')), box, note);
  let state = 'loading'; // loading, has, none or failed
  let running = null;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function load() {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const html = await loadSignature();
        if (!html) { state = 'none'; return; }
        box.replaceChildren(signatureNodes(html));
        state = 'has';
        element.hidden = false;
        note.hidden = true;
        return;
      } catch { await wait(300 * 2 ** attempt); }
    }
    state = 'failed';
    box.replaceChildren();
    element.hidden = false;
    note.hidden = false;
  }
  function start(again) {
    if (again) { state = 'loading'; note.hidden = true; }
    running = load();
    return running;
  }
  start(false);
  return {
    element,
    settled: () => running,
    included: () => state !== 'none' && state !== 'loading' && include.checked,
  };
}
