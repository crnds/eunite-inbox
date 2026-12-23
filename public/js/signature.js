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
const SIZES = [['Small', 120], ['Medium', 200], ['Large', 320]]; // in the signature; translated when shown

// Text sizes in the message, in points: the server's list and default (src/mail/text-sizes.js), given at sign-in. No copy is kept here.
let SIZE_LIST = [];
let STANDARD_SIZE = 0;
let sizeSheet = null;
/** @param {{sizes: number[], standard: number}} given from GET /api/session */
export function useTextSizes({ sizes, standard }) {
  SIZE_LIST = sizes;
  STANDARD_SIZE = standard;
  if (!sizeSheet) { sizeSheet = new CSSStyleSheet(); document.adoptedStyleSheets.push(sizeSheet); } // made by script, so the page policy allows it
  sizeSheet.replaceSync([`.signature-editor.compose-editor { font-size: ${standard}pt; }`, ...sizes.map((pt) => `.compose-editor font[face^="pt${pt},"] { font-size: ${pt}pt; }`)].join('\n'));
}
const LEGACY_SIZES = { 1: 7.5, 2: 10, 3: 12, 4: 13.5, 5: 18, 6: 24, 7: 36 }; // <font size>, in text pasted from old mail

// While it is edited, a size is a font name: <font face="pt18, …the app's own fonts">. The browser's editing then does the
// rest by itself (typing, Enter, sizes inside sizes, undo). A style attribute cannot do this: the page policy keeps the ones the
// browser writes from showing, so the box and the mail would differ. Outside the box a size is style="font-size: 18pt".
const faceOf = (pt) => `pt${pt}, ${getComputedStyle(document.documentElement).getPropertyValue('--body').trim()}`;
const sizeInFace = (face) => Number(/^["']?pt(\d+)\b/.exec(face ?? '')?.[1]) || null;

/** The size set on this very element, as the nearest one of ours, or null. Not from pixels: browsers put their page's on all they copy. */
function ownSize(element) {
  const pt = sizeInFace(element.getAttribute('face'))
    ?? (Number(/(?:^|;)\s*font-size\s*:\s*([\d.]+)pt/i.exec(element.getAttribute('style') ?? '')?.[1]) || null)
    ?? (element.tagName === 'FONT' && LEGACY_SIZES[element.getAttribute('size')]) ?? null;
  return pt ? SIZE_LIST.reduce((best, x) => (Math.abs(x - pt) < Math.abs(best - pt) ? x : best)) : null;
}

/**
 * Copies allowed elements and attributes from `from` into `into`. Other elements leave only their text.
 * `sizes` (the message only) keeps text sizes too: 'edit' as the box has them, 'mail' as they are kept and sent.
 */
function copy(from, into, sizes = null) {
  for (const node of from.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) { into.append(node.data); continue; }
    if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.tagName)) continue;
    if (!TAGS.has(node.tagName)) { copy(node, into, sizes); continue; }
    if (node.tagName === 'IMG' && !IMAGE.test(node.getAttribute('src') ?? '')) continue;
    const element = document.createElement(node.tagName.toLowerCase());
    for (const name of ATTRIBUTES[node.tagName] ?? []) {
      const value = node.getAttribute(name);
      if (value !== null && (name !== 'href' || LINK.test(value.trim()))) element.setAttribute(name, value);
    }
    into.append(element);
    const size = sizes && ownSize(node);
    if (!size) { copy(node, element, sizes); continue; }
    element.removeAttribute('size');
    const typeface = element.getAttribute('face') && !sizeInFace(element.getAttribute('face')); // its own: the size then goes one element in
    const font = node.tagName === 'FONT' && !typeface ? element : element.appendChild(document.createElement('font'));
    if (sizes === 'edit') font.setAttribute('face', faceOf(size));
    else { if (sizeInFace(font.getAttribute('face'))) font.removeAttribute('face'); font.style.fontSize = `${size}pt`; }
    copy(node, font, sizes);
  }
  return into;
}

/** Safe nodes for a stored or pasted signature. DOMParser documents are inert: nothing loads or runs. */
export const signatureNodes = (html, sizes = null) => copy(new DOMParser().parseFromString(html ?? '', 'text/html').body, document.createDocumentFragment(), sizes);

function serialize(root, sizes = null) {
  const box = copy(root, document.createElement('div'), sizes);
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
/** For the composer: a load that fails is tried again, and rejects only after the fourth time. It never means "no signature". */
export async function loadSignatureSurely() {
  for (let attempt = 0; ; attempt += 1) {
    try { return await loadSignature(); } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
    }
  }
}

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
 *   compose: text sizes, bigger pictures and a taller box; onFiles gets dropped or pasted files that are not pictures
 * @returns {{element: HTMLElement, area: HTMLElement, html: () => string, text: () => string, setHtml: (html: string) => void, insertText: (text: string) => void}}
 */
export function signatureEditor(html, { label = t('Signature'), compose = false, onFiles } = {}) {
  const sizes = compose ? [['Small', 240], ['Medium', 400], ['Large', 600], ['Real size', 0]] : SIZES; // picture widths; 0: none set
  const area = h('div', { class: `signature-editor${compose ? ' compose-editor' : ''}`, contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, spellcheck: 'true' });
  const nodes = (from) => signatureNodes(from, compose ? 'edit' : null); // the message keeps its text sizes; a signature has none
  area.append(nodes(html));
  let picked = null; // the picture the Image size menu changes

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
    // Chrome leaves the caret at the start of the line that became a list item. Only letters skipped that way are made up for:
    // with none (an empty line, the start of a line) it is right already, and counting would end up on the line above.
    if (keep !== null && caretOffset() !== keep) placeCaret(keep);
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
  const insertNodes = (content) => { const box = document.createElement('div'); box.append(content); run('insertHTML', serialize(box, compose ? 'edit' : null)); };

  /** A toolbar button that opens its choices ([value, words]) as a menu; arrow keys move, and it opens on the current one. */
  function choose(button, label, choices, current, act, end = false) {
    const items = choices.map(([value, words]) => h('button', { type: 'button', class: 'menu-item', 'aria-current': value === current ? 'true' : null, onclick: () => { menu.close(); act(value); } }, words));
    const menu = openPopover(button, h('div', { class: 'menu size-menu' }, items), { label, className: 'menu-popover', end });
    menu.element.addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    });
    (items.find((item) => item.hasAttribute('aria-current')) ?? items[0]).focus();
  }

  // ---- text size (the message) ----
  const sizeButton = h('button', { type: 'button', class: 'tool tool-size', 'aria-haspopup': 'dialog', title: t('Font size'), onmousedown: (e) => e.preventDefault(), onclick: () => chooseSize() });
  let size = null;
  /** Shows the size at the cursor, or the one chosen for what is typed next (the browser knows both). */
  function drawSize() {
    const sel = getSelection();
    const inside = sel.rangeCount && area.contains(sel.anchorNode);
    if (size && !inside) return; // the text lost the focus: the size stays as it was
    const parent = inside && (sel.anchorNode.nodeType === Node.ELEMENT_NODE ? sel.anchorNode : sel.anchorNode.parentElement);
    size = (inside && (sizeInFace(document.queryCommandValue('fontName')) ?? sizeInFace(parent.closest('font[face^="pt"]')?.getAttribute('face')))) || STANDARD_SIZE;
    const text = t('{n}pt', { n: size });
    if (sizeButton.textContent === text) return;
    sizeButton.textContent = text;
    sizeButton.setAttribute('aria-label', `${t('Font size')}: ${text}`);
  }
  const chooseSize = () => choose(sizeButton, t('Font size'), SIZE_LIST.map((pt) => [pt, t('{n}pt', { n: pt })]), size, (pt) => { run('fontName', faceOf(pt)); drawSize(); });
  if (compose) {
    drawSize();
    document.addEventListener('selectionchange', drawSize);
    area.addEventListener('input', drawSize);
  }

  async function insertImages(files) {
    for (const file of files) {
      try { insertNodes(await imageFrom(file, { keep: compose })); } catch (error) { toast(error.message); }
    }
  }

  // Only the width is set, so the height follows and the picture keeps its shape; Real size takes both away.
  const resize = (px) => { if (!picked) return; if (px) picked.setAttribute('width', String(px)); else picked.removeAttribute('width'); picked.removeAttribute('height'); drawImageSize(); area.dispatchEvent(new Event('input', { bubbles: true })); };
  // Click a picture, then choose. With none clicked it is off and shows the size pictures come in at.
  const imageSizeButton = h('button', { type: 'button', class: 'tool tool-image-size', 'aria-haspopup': 'dialog', disabled: true, onclick: () => choose(imageSizeButton, t('Image size'), sizes.map(([label, px]) => [px, t(label)]), imageWidth(), resize, true) });
  const imageWidth = () => (picked ? Number.parseInt(picked.getAttribute('width'), 10) || 0 : compose ? 0 : SHOWN_PX);
  function drawImageSize() {
    const width = imageWidth();
    const label = sizes.find(([, px]) => px === width)?.[0] ?? (width ? null : 'Real size');
    const text = label ? t(label) : t('{n}px', { n: width });
    imageSizeButton.textContent = text;
    imageSizeButton.setAttribute('aria-label', `${t('Image size')}: ${text}`);
    imageSizeButton.disabled = !picked;
  }
  drawImageSize();
  const pick = (img) => {
    picked?.classList.remove('picked');
    picked = img;
    img?.classList.add('picked');
    drawImageSize();
  };
  area.addEventListener('click', (e) => pick(e.target instanceof HTMLImageElement ? e.target : null));
  area.addEventListener('keydown', () => pick(null));
  if (compose) indentWithTab(area);

  area.addEventListener('paste', (e) => {
    const data = e.clipboardData;
    const html = data.getData('text/html');
    const pasted = html ? nodes(html) : null;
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
    compose && sizeButton,
    tool('Bold', 'bold', 'B'), tool('Italic', 'italic', 'I'), tool('Underline', 'underline', 'U'),
    h('button', { type: 'button', class: 'tool tool-list', title: t('Bulleted list'), 'aria-label': t('Bulleted list'), onmousedown: (e) => e.preventDefault(), onclick: () => run('insertUnorderedList') }, `• ${t('List')}`),
    h('button', { type: 'button', class: 'tool tool-list', title: t('Numbered list'), 'aria-label': t('Numbered list'), onmousedown: (e) => e.preventDefault(), onclick: () => run('insertOrderedList') }, `1. ${t('List')}`),
    linkButton,
    h('button', { type: 'button', class: 'tool', onclick: () => picker.click() }, icon('image'), t('Image')),
    h('span', { class: 'tool-group' }, h('span', { class: 'tool-label', 'aria-hidden': 'true' }, t('Image size')), imageSizeButton),
    picker);

  const lines = (text) => { const box = document.createElement('div'); text.split('\n').forEach((line, i) => { if (i) box.append(document.createElement('br')); box.append(line); }); return box; };
  // The signature in a message: an empty line to write on, then the signature, as text like any other.
  let signatureText = '';
  const signatureLines = (from) => {
    const block = document.createElement('div');
    block.append(nodes(from));
    signatureText = block.textContent.trim();
    const line = document.createElement('div');
    line.append(document.createElement('br'));
    return [line, block];
  };
  return {
    element: h('div', { class: `signature-field${compose ? ' compose-field' : ''}` }, toolbar, area), area,
    html: () => serialize(area, compose ? 'mail' : null),
    /** Bytes of the pictures in the text (data: URLs), which go out as inline attachments. */
    pictureBytes: () => [...area.querySelectorAll('img[src^="data:"]')].reduce((sum, img) => { const data = img.getAttribute('src').split(',')[1] ?? ''; return sum + Math.floor(data.replace(/\s+/g, '').length * 3 / 4); }, 0),
    text: () => area.innerText.trim(),
    /** What the agent wrote, without the signature as it was put in (one they changed is theirs, and stays). */
    ownText: () => {
      const block = signatureText && [...area.querySelectorAll('div')].find((div) => div.textContent.trim() === signatureText);
      if (block) block.hidden = true;
      const text = area.innerText.trim();
      if (block) block.hidden = false;
      return text;
    },
    /** Tells the box which signature is the agent's; returns what the box holds with it before anyone writes. */
    signatureIs: (from) => { const box = document.createElement('div'); box.append(...signatureLines(from)); return serialize(box, 'mail'); },
    /** Puts the signature below what is written; in an empty box, below an empty line with the cursor on it. */
    addSignature: (from) => {
      const empty = !area.textContent.trim() && !area.querySelector('img');
      if (empty) area.replaceChildren();
      area.append(...signatureLines(from));
      if (empty && document.activeElement === area) getSelection().collapse(area.firstChild, 0);
    },
    setHtml: (value) => area.replaceChildren(nodes(value)),
    appendHtml: (value) => { area.append(document.createElement('br'), nodes(value)); area.dispatchEvent(new Event('input', { bubbles: true })); },
    insertText: (text) => { area.focus(); insertNodes(lines(text)); },
  };
}
