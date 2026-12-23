// The agent's signature: a small rich-text editor for Settings and the preview in the composer.
// Pasted HTML is copied element by element through an allowlist; nothing is ever written with innerHTML.
import { h, api, toast } from './util.js';
import { icon, openPopover } from './ui.js';
import { COLOR_NAMES } from './tags.js';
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
  sizeSheet.replaceSync([`.signature-editor.compose-editor { font-size: ${standard}pt; }`, ...sizes.map((pt) => `.compose-editor :is(font[face^="pt${pt},"], [style*="font-family: pt${pt},"]) { font-size: ${pt}pt; }`)].join('\n'));
}
const LEGACY_SIZES = { 1: 7.5, 2: 10, 3: 12, 4: 13.5, 5: 18, 6: 24, 7: 36 }; // <font size>, in text pasted from old mail

// While it is edited, a size is a font name: <font face="pt18, …the app's own fonts">. The browser's editing then does the
// rest by itself (typing, Enter, sizes inside sizes, undo). A style attribute cannot do this: the page policy keeps the ones the
// browser writes from showing, so the box and the mail would differ. Outside the box a size is style="font-size: 18pt".
const faceOf = (pt) => `pt${pt}, ${getComputedStyle(document.documentElement).getPropertyValue('--body').trim()}`;
const sizeInFace = (face) => Number(/^["']?pt(\d+)\b/.exec(face ?? '')?.[1]) || null;

/** What an element's style attribute says, also when the page policy keeps it from counting (then element.style is empty). */
const styleOf = (element, name) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(element.getAttribute('style') ?? '')?.[1].trim() ?? null;

/** The size set on this very element, as the nearest one of ours, or null. Not from pixels: browsers put their page's on all they copy. */
function ownSize(element) {
  const pt = sizeInFace(styleOf(element, 'font-family')) ?? sizeInFace(element.getAttribute('face'))
    ?? (Number(/^([\d.]+)pt$/i.exec(styleOf(element, 'font-size'))?.[1]) || null)
    ?? (element.tagName === 'FONT' && LEGACY_SIZES[element.getAttribute('size')]) ?? null;
  return pt ? SIZE_LIST.reduce((best, x) => (Math.abs(x - pt) < Math.abs(best - pt) ? x : best)) : null;
}

// Text and background colours in the message: the server's list (src/mail/text-colors.js), given at sign-in. No copy is kept here.
let COLORS = { text: {}, background: {} };
/** @param {{text: Object<string, string>, background: Object<string, string>}} given from GET /api/session: name → #rrggbb */
export function useTextColors(given) { COLORS = given; }
/** 'red-dark' → "Red, dark", in the agent's language. */
function colorWord(name) {
  const [hue, shade] = name.split('-');
  const colour = { black: t('Black'), white: t('White'), yellow: t('Yellow') }[hue] ?? t(COLOR_NAMES[hue]);
  return shade ? { pale: t('{colour}, pale', { colour }), medium: t('{colour}, medium', { colour }), dark: t('{colour}, dark', { colour }), deep: t('{colour}, very dark', { colour }) }[shade] : colour;
}

/** '#rrggbb' for a colour as browsers write it, or null (see-through, or a name). */
function hexOf(color) {
  if (/^#[0-9a-f]{6}$/i.test(color ?? '')) return color.toLowerCase();
  const rgb = /^rgb\((\d+), ?(\d+), ?(\d+)\)$/.exec(color ?? '');
  return rgb && `#${rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}
const nameIn = (palette, hex) => Object.keys(palette).find((name) => palette[name] === hex) ?? null;

// A background is <span style="background-color: …">, as the browser's editing writes it; the page policy keeps that from showing
// until script sets the same (showStyles() in the editor). Where HTML goes in as text (insertHTML) the policy takes the style
// away altogether, so there a background travels as a class, "mark-yellow-pale".
/** The background from our list set on this very element, by name, or null. Only an exact match: browsers put their page's white on all they copy. */
function ownMark(element) {
  const style = styleOf(element, 'background-color');
  const name = style ? nameIn(COLORS.background, hexOf(style)) : /(?:^|\s)mark-([a-z-]+)/.exec(element.getAttribute('class') ?? '')?.[1];
  return name && Object.hasOwn(COLORS.background, name) ? name : null;
}
const isMarked = (element) => Boolean(element && (ownMark(element) || isMarked(element.parentElement)));
const NO_TEXT = new Set(['TABLE', 'TBODY', 'TR', 'UL', 'OL', 'IMG', 'BR']); // no text right inside them

/**
 * Copies allowed elements and attributes from `from` into `into`. Other elements leave only their text.
 * `sizes` (the message only) keeps text sizes and colours too: 'edit' as the box has them, 'mail' as they are kept and sent.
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
    const mark = sizes && !NO_TEXT.has(node.tagName) && ownMark(node);
    // A colour in a style: in the box, the browser's own editing put it there. From elsewhere (a paste), only one of our list;
    // black and white, which programs put on nearly all they copy, only on one of our backgrounds: white alone could not be seen.
    const styled = sizes && !NO_TEXT.has(node.tagName) && hexOf(styleOf(node, 'color'));
    const ink = styled && (sizes === 'mail' || (nameIn(COLORS.text, styled) && (!/^#(000000|ffffff)$/.test(styled) || isMarked(node)))) ? styled : null;
    if (!size && !mark && !ink) { copy(node, element, sizes); continue; }
    if (size) element.removeAttribute('size');
    const typeface = element.getAttribute('face') && !sizeInFace(element.getAttribute('face')); // its own: the size then goes one element in
    const font = node.tagName === 'FONT' && !typeface ? element : element.appendChild(document.createElement('font'));
    if (ink) font.setAttribute('color', ink);
    if (sizes === 'edit') {
      if (size) font.setAttribute('face', faceOf(size));
      if (mark) font.className = `mark-${mark}`;
    } else {
      if (sizeInFace(font.getAttribute('face'))) font.removeAttribute('face');
      if (size) font.style.fontSize = `${size}pt`;
      if (mark) font.style.backgroundColor = COLORS.background[mark];
    }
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
 *   compose: text sizes and colours, bigger pictures and a taller box; onFiles gets dropped or pasted files that are not pictures
 * @returns {{element: HTMLElement, area: HTMLElement, html: () => string, text: () => string, setHtml: (html: string) => void, insertText: (text: string) => void}}
 */
export function signatureEditor(html, { label = t('Signature'), compose = false, onFiles } = {}) {
  const sizes = compose ? [['Small', 240], ['Medium', 400], ['Large', 600], ['Real size', 0]] : SIZES; // picture widths; 0: none set
  const area = h('div', { class: `signature-editor${compose ? ' compose-editor' : ''}`, contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, spellcheck: 'true' });
  const nodes = (from) => signatureNodes(from, compose ? 'edit' : null); // the message keeps its text sizes and backgrounds; a signature has none
  area.append(nodes(html));
  /**
   * Lets sizes and colours in style attributes be seen. The browser's editing writes them (every background; a colour or size when
   * it splits one), but the page policy only allows a style set by script. So: the same again, by script; anything else goes. Undo writes attributes anew.
   */
  function showStyles() {
    if (!compose) return;
    for (const element of area.querySelectorAll('[style], [class*="mark-"]')) {
      if (element.hasAttribute('style') && element.style.cssText === element.getAttribute('style')) continue; // shown already; where they differ, the attribute is newer
      const [mark, color, family] = [ownMark(element), hexOf(styleOf(element, 'color')), styleOf(element, 'font-family')];
      element.removeAttribute('style');
      if (element.classList.length) element.removeAttribute('class');
      if (mark) element.style.backgroundColor = COLORS.background[mark];
      if (sizeInFace(family)) element.style.fontFamily = family;
      if (color && element.tagName !== 'A' /* a link keeps its own; one chosen for it is inside it */ && color !== hexOf(getComputedStyle(element).color)) element.style.color = color;
    }
  }
  showStyles();
  area.addEventListener('input', showStyles); // before all other listeners, so they see the text as it is shown
  let picked = null; // the picture the Image size menu changes

  // Toolbar clicks can move focus away; put the caret back where the agent left it.
  let lastRange = null;
  const remember = () => { const sel = getSelection(); if (sel.rangeCount && area.contains(sel.anchorNode)) lastRange = sel.getRangeAt(0).cloneRange(); };
  document.addEventListener('selectionchange', remember);
  const backToText = () => {
    const sel = getSelection();
    if (document.activeElement !== area || !sel.rangeCount || !area.contains(sel.anchorNode)) {
      area.focus();
      if (lastRange && area.contains(lastRange.startContainer)) { sel.removeAllRanges(); sel.addRange(lastRange); }
    }
    return sel;
  };
  const run = (command, value = null, css = false) => {
    const sel = backToText();
    document.execCommand('styleWithCSS', false, css); // off: <b>, <i>, <font>, no style attributes, which the page policy blocks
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

  // A double click in a menu would select its words, and the text would lose its cursor.
  const keepCursor = (menu) => menu.element.addEventListener('mousedown', (e) => e.preventDefault());

  /** A toolbar button that opens its choices ([value, words]) as a menu; arrow keys move, and it opens on the current one. */
  function choose(button, label, choices, current, act, end = false) {
    const items = choices.map(([value, words]) => h('button', { type: 'button', class: 'menu-item', 'aria-current': value === current ? 'true' : null, onclick: () => { menu.close(); act(value); } }, words));
    const menu = openPopover(button, h('div', { class: 'menu size-menu' }, items), { label, className: 'menu-popover', end });
    keepCursor(menu);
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
  const chooseSize = () => choose(sizeButton, t('Font size'), SIZE_LIST.map((pt) => [pt, t('{n}pt', { n: pt })]), size, (pt) => style('size', pt));
  if (compose) {
    drawSize();
    document.addEventListener('selectionchange', drawSize);
    area.addEventListener('input', drawSize);
  }

  // ---- text and background colour (the message) ----
  const colorButton = (label, sign, open) => h('button', { type: 'button', class: 'tool tool-color', 'aria-haspopup': 'dialog', title: label, 'aria-label': label, onmousedown: (e) => e.preventDefault(), onclick: open },
    sign, h('span', { class: 'color-bar', 'aria-hidden': 'true' }));
  const inkButton = colorButton(t('Text colour'), h('span', { class: 'color-letter', 'aria-hidden': 'true' }, 'A'),
    () => chooseColor(inkButton, t('Text colour'), t('Default colour'), COLORS.text, ink, (name) => style('ink', COLORS.text[name] ?? null)));
  const markButton = colorButton(t('Background colour'), icon('marker'),
    () => chooseColor(markButton, t('Background colour'), t('No background'), COLORS.background, mark, (name) => style('mark', name)));
  let ink = null; // the colours at the cursor, or chosen for what is typed next; null: none of ours
  let mark = null;
  function drawColors() {
    const sel = getSelection();
    if (!sel.rangeCount || !area.contains(sel.anchorNode)) return; // the text lost the focus: they stay as they were
    const front = hexOf(document.queryCommandValue('foreColor'));
    ink = nameIn(COLORS.text, front);
    mark = nameIn(COLORS.background, hexOf(document.queryCommandValue('backColor')));
    const draw = (button, label, name, color) => {
      button.lastChild.style.backgroundColor = color ?? '';
      button.setAttribute('aria-label', name ? `${label}: ${colorWord(name)}` : label);
    };
    draw(inkButton, t('Text colour'), ink, front); // a pasted colour shows too, without a name
    draw(markButton, t('Background colour'), mark, COLORS.background[mark]);
  }
  if (compose) {
    document.addEventListener('selectionchange', drawColors);
    area.addEventListener('input', drawColors);
  }

  /** The palette under its button: no colour, black and white; then a column per colour, light to dark. Arrow keys move, and it opens on the current one. */
  function chooseColor(button, label, none, palette, current, act) {
    const choice = (name, attributes, ...content) => h('button', { type: 'button', 'aria-current': name === current ? 'true' : null, onclick: () => { menu.close(); act(name); }, ...attributes }, content);
    const items = [choice(null, { class: 'menu-item' }, none), ...Object.entries(palette).map(([name, color]) => {
      const swatch = choice(name, { class: 'color-swatch', title: colorWord(name), 'aria-label': colorWord(name) });
      swatch.style.backgroundColor = color;
      return swatch;
    })];
    const top = 1 + Object.keys(palette).filter((name) => !name.includes('-')).length;
    const menu = openPopover(button, h('div', { class: 'menu color-menu' }, h('div', { class: 'color-top' }, items.slice(0, top)), h('div', { class: 'color-grid' }, items.slice(top))), { label, className: 'menu-popover' });
    keepCursor(menu);
    menu.element.addEventListener('keydown', (e) => {
      const at = items.indexOf(document.activeElement);
      const columns = 9; // as .color-grid in app.css
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at < top ? top : at + columns, ArrowUp: at < top + columns ? 0 : at - columns }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      items[to]?.focus();
    });
    (items.find((item) => item.hasAttribute('aria-current')) ?? items[0]).focus();
  }

  // ---- giving text a size or a colour (the message) ----
  // While a command works, the styles it has just written do not count yet (see showStyles()), so where sizes and colours meet the
  // browser misjudges: it takes them off the letters beside the selection, leaves some as they were, or gives what is typed next
  // the old ones. So every letter is compared with what it should be, and the command runs again on those that differ.
  const plainInk = () => getComputedStyle(area).color;
  const linkInk = () => getComputedStyle(area.querySelector('a')).color; // of the link itself: a colour chosen for one is on an element inside it
  const COMMANDS = {
    size: (pt, css) => run('fontName', faceOf(pt), css),
    ink: (hex, css) => run('foreColor', hex === 'link' ? linkInk() : hex ?? plainInk(), css),
    // For what is typed next, white: "transparent" does not end a background there. White is not in the list, so it stays out of the mail.
    mark: (name, css) => run('hiliteColor', COLORS.background[name] ?? (getSelection().isCollapsed ? '#ffffff' : 'transparent'), css),
  };
  const textNodes = () => { const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT); const found = []; while (walker.nextNode()) found.push(walker.currentNode); return found; };
  /** {size, ink, mark, link} of every letter in the box (ink: #rrggbb, null for the usual, 'link' for a link's own; link: it is in one); null for text that is not on the screen (line breaks between blocks). */
  function letters() {
    const plain = hexOf(plainInk());
    const purple = area.querySelector('a') && hexOf(linkInk());
    return textNodes().flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      if (!range.getClientRects().length) return Array(node.data.length).fill(null);
      const found = {}; // the nearest element that sets each
      for (let e = node.parentElement; e !== area; e = e.parentElement) {
        found.size ??= ownSize(e) ?? undefined;
        found.mark ??= ownMark(e) ?? undefined;
        found.ink ??= hexOf(styleOf(e, 'color')) ?? e.getAttribute('color') ?? (e.tagName === 'A' ? 'link' : undefined);
        found.link ??= e.tagName === 'A' || undefined;
      }
      const ink = found.link ? (found.ink === purple ? 'link' : found.ink) : found.ink === plain ? null : found.ink ?? null;
      return Array(node.data.length).fill({ size: found.size ?? STANDARD_SIZE, mark: found.mark ?? null, ink, link: Boolean(found.link) });
    });
  }
  /** How many letters come before this place. */
  function lettersBefore(node, offset) {
    const range = document.createRange();
    range.selectNodeContents(area);
    range.setEnd(node, offset);
    return range.toString().length;
  }
  function selectLetters(from, to) {
    const range = document.createRange();
    let seen = 0;
    let started = false;
    for (const node of textNodes()) {
      const end = seen + node.data.length;
      if (!started && from < end) { range.setStart(node, from - seen); started = true; }
      if (started && to <= end) { range.setEnd(node, to - seen); break; }
      seen = end;
    }
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }
  /** Runs the commands again until every letter is as wanted. */
  function settle(wanted) {
    const tried = new Map(); // what and where → times: a letter that cannot be changed is left after four
    for (let pass = 0; pass < 100; pass += 1) {
      const now = letters();
      let what;
      const wrong = (i) => now[i] && wanted[i] && now[i][what] !== wanted[i][what] && !(tried.get(`${what}${i}`) >= 4);
      let start = -1;
      for (what of Object.keys(COMMANDS)) { start = now.findIndex((_, i) => wrong(i)); if (start >= 0) break; }
      if (start < 0) return;
      let end = start + 1;
      while (end < now.length && wrong(end) && wanted[end][what] === wanted[start][what]) end += 1;
      const times = tried.get(`${what}${start}`) ?? 0;
      tried.set(`${what}${start}`, times + 1);
      selectLetters(start, end);
      COMMANDS[what](wanted[start][what], times % 2 === 1); // the other way of writing it gets through where the first does not
    }
  }
  /** The usual colour is purple for a letter in a link. */
  const usual = (what, value, letter) => (what === 'ink' && value === null && letter?.link ? 'link' : value);
  let next = null; // chosen with only a cursor, for what is typed there: {size, ink, mark, node, offset}
  const nextHere = () => { const sel = getSelection(); next = { size, ink: COLORS.text[ink] ?? null, mark, node: sel.anchorNode, offset: sel.anchorOffset }; };
  /** Gives the selection, or what is typed next, a size (points), a text colour (#rrggbb, null: the usual) or a background (name, null: none). */
  function style(what, value) {
    const sel = backToText();
    if (sel.isCollapsed) {
      COMMANDS[what](value);
      drawSize();
      drawColors();
      nextHere();
      return;
    }
    const range = sel.getRangeAt(0);
    const from = lettersBefore(range.startContainer, range.startOffset);
    const to = from + range.toString().length;
    const wanted = letters().map((was, i) => (was && i >= from && i < to ? { ...was, [what]: usual(what, value, was) } : was));
    COMMANDS[what](value);
    settle(wanted);
    if (to > from) selectLetters(from, to);
    drawSize();
    drawColors();
  }
  if (compose) {
    let typing = null;
    area.addEventListener('beforeinput', (e) => {
      const sel = getSelection();
      typing = null;
      if (!next || !sel.isCollapsed || sel.anchorNode !== next.node || sel.anchorOffset !== next.offset) { next = null; return; }
      if (e.inputType === 'insertText' && !e.isComposing) typing = { was: letters(), at: lettersBefore(sel.anchorNode, sel.anchorOffset), as: next };
    });
    area.addEventListener('input', (e) => {
      if (next && /^insert(Paragraph|LineBreak)$/.test(e.inputType)) { nextHere(); return; } // on the new line, still what was chosen
      if (!typing) return;
      const { was, at, as } = typing;
      typing = next = null;
      const now = letters();
      const count = now.length - was.length;
      if (count < 1) return;
      settle([...was.slice(0, at), ...now.slice(at, at + count).map((letter) => ({ size: as.size, ink: usual('ink', as.ink, letter), mark: as.mark })), ...was.slice(at)]);
      selectLetters(at, at + count);
      getSelection().collapseToEnd();
    });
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
    compose && inkButton, compose && markButton,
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
      showStyles();
      if (empty && document.activeElement === area) getSelection().collapse(area.firstChild, 0);
    },
    setHtml: (value) => { area.replaceChildren(nodes(value)); showStyles(); },
    appendHtml: (value) => { area.append(document.createElement('br'), nodes(value)); area.dispatchEvent(new Event('input', { bubbles: true })); },
    insertText: (text) => { area.focus(); insertNodes(lines(text)); },
  };
}
