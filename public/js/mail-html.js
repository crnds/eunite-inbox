// Copies HTML for the editor or for a mail through an allowlist into new elements, with the text sizes and colours the server allows.
// Nothing is ever written with innerHTML.

import { COLOR_NAMES } from './tags.js';
import { t } from './i18n.js';

const TAGS = new Set(['A', 'B', 'BLOCKQUOTE', 'BR', 'DIV', 'EM', 'FONT', 'I', 'IMG', 'LI', 'OL', 'P', 'SPAN', 'STRONG', 'U', 'UL', 'TABLE', 'TBODY', 'TR', 'TD']);
const ATTRIBUTES = {
  A: ['href'], IMG: ['src', 'alt', 'width', 'height'], FONT: ['color', 'size', 'face'],
  TABLE: ['border', 'cellpadding', 'cellspacing'], TD: ['align', 'valign', 'width', 'colspan', 'rowspan'], P: ['align'], DIV: ['align'],
};
const DROP = new Set(['SCRIPT', 'STYLE', 'TITLE', 'HEAD', 'META', 'TEMPLATE', 'NOSCRIPT']);
export const IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,/i;
export const LINK = /^(https?:|mailto:|tel:)/i;

// Text sizes in the message, in points: the server's list and default (src/mail/text-sizes.js), given at sign-in. No copy is kept here.
export let SIZE_LIST = [];
export let STANDARD_SIZE = 0;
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
export const faceOf = (pt) => `pt${pt}, ${getComputedStyle(document.documentElement).getPropertyValue('--body').trim()}`;
export const sizeInFace = (face) => Number(/^["']?pt(\d+)\b/.exec(face ?? '')?.[1]) || null;

/** What an element's style attribute says, also when the page policy keeps it from counting (then element.style is empty). */
export const styleOf = (element, name) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(element.getAttribute('style') ?? '')?.[1].trim() ?? null;

/** The size set on this very element, as the nearest one of ours, or null. Not from pixels: browsers put their page's on all they copy. */
export function ownSize(element) {
  const pt = sizeInFace(styleOf(element, 'font-family')) ?? sizeInFace(element.getAttribute('face'))
    ?? (Number(/^([\d.]+)pt$/i.exec(styleOf(element, 'font-size'))?.[1]) || null)
    ?? (element.tagName === 'FONT' && LEGACY_SIZES[element.getAttribute('size')]) ?? null;
  return pt ? SIZE_LIST.reduce((best, x) => (Math.abs(x - pt) < Math.abs(best - pt) ? x : best)) : null;
}

// Text and background colours in the message: the server's list (src/mail/text-colors.js), given at sign-in. No copy is kept here.
export let COLORS = { text: {}, background: {} };
/** @param {{text: Object<string, string>, background: Object<string, string>}} given from GET /api/session: name → #rrggbb */
export function useTextColors(given) { COLORS = given; }
/** 'red-dark' → "Red, dark", in the agent's language. */
export function colorWord(name) {
  const [hue, shade] = name.split('-');
  const colour = { black: t('Black'), white: t('White'), yellow: t('Yellow') }[hue] ?? t(COLOR_NAMES[hue]);
  return shade ? { pale: t('{colour}, pale', { colour }), medium: t('{colour}, medium', { colour }), dark: t('{colour}, dark', { colour }), deep: t('{colour}, very dark', { colour }) }[shade] : colour;
}

/** '#rrggbb' for a colour as browsers write it, or null (see-through, or a name). */
export function hexOf(color) {
  if (/^#[0-9a-f]{6}$/i.test(color ?? '')) return color.toLowerCase();
  const rgb = /^rgb\((\d+), ?(\d+), ?(\d+)\)$/.exec(color ?? '');
  return rgb && `#${rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}
export const nameIn = (palette, hex) => Object.keys(palette).find((name) => palette[name] === hex) ?? null;

// A background is <span style="background-color: …">, as the browser's editing writes it; the page policy keeps that from showing
// until script sets the same (showStyles() in the editor). Where HTML goes in as text (insertHTML) the policy takes the style
// away altogether, so there a background travels as a class, "mark-yellow-pale".
/** The background from our list set on this very element, by name, or null. Only an exact match: browsers put their page's white on all they copy. */
export function ownMark(element) {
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

export function serialize(root, sizes = null) {
  const box = copy(root, document.createElement('div'), sizes);
  return box.textContent.trim() || box.querySelector('img') ? box.innerHTML.trim() : '';
}
