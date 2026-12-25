// Word preview: docx-preview (Apache-2.0, with JSZip) draws the pages in a frame without scripts, the same way mails are shown.
// Every element goes through safeElement() below, which knows only the tags a document needs. The frame's policy
// (/api/preview/frame) lets nothing load from elsewhere, so a sender does not learn that the file was opened.
import { h, source } from './util.js';
import { t } from './i18n.js';
import { LINK } from './mail-html.js';
import { fetchFile, viewerFrame } from './viewer.js';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const HTML = 'http://www.w3.org/1999/xhtml';
const TAGS = {
  [HTML]: 'a article br col colgroup div footer header img li ol p section span style sub sup table tbody td th tr ul wbr',
  'http://www.w3.org/2000/svg': 'svg g rect ellipse line image foreignObject',
  'http://www.w3.org/1998/Math/MathML': 'math mfrac mi mn mo mover mroot mrow ms mspace msqrt mstyle msub msubsup msup mtable mtd mtext mtr munder munderover',
};
const ALLOWED = Object.fromEntries(Object.entries(TAGS).map(([ns, tags]) => [ns, new Set(tags.split(' '))]));
const PROPERTIES = new Set(['colSpan', 'rowSpan', 'id', 'lang', 'title']);
let library = null;

/** A font this computer does not have falls back to the app's plain one, not to the browser's Times. */
const withFallback = (css) => css.replace(/(font-family\s*:\s*)([^;}]+)/gi, '$1$2, system-ui, sans-serif');

/** The library's hook for making elements, with our own allowlist, in the frame's own document. */
function safeElement(page) {
  const make = (given) => {
    if (given === null || given === undefined) return page.createTextNode('');
    if (typeof given !== 'object') return page.createTextNode(String(given));
    if (given.nodeType) return given;
    const { ns = HTML, tagName, className, style, children = [], ...rest } = given;
    const nodes = () => (children ?? []).filter((c) => c !== null && c !== undefined).map(make);
    if (tagName === '#comment') return page.createComment('');
    if (tagName === '#fragment' || !ALLOWED[ns]?.has(tagName)) {
      const loose = page.createDocumentFragment();
      if (tagName === '#fragment') loose.append(...nodes());
      return loose;
    }
    const element = page.createElementNS(ns, tagName);
    if (className) element.setAttribute('class', className);
    if (typeof style === 'string') element.setAttribute('style', withFallback(style));
    else if (style) {
      Object.assign(element.style, style);
      if (element.style.fontFamily) element.style.fontFamily += ', system-ui, sans-serif';
    }
    for (const [key, value] of Object.entries(rest)) if (value !== undefined && PROPERTIES.has(key)) element[key] = value;
    if (tagName === 'a') {
      const href = String(rest.href ?? '');
      if (LINK.test(href)) Object.assign(element, { href, target: '_blank', rel: 'noopener noreferrer' });
      else if (/^#./.test(href)) element.href = href; // to a place in the document
    }
    // A picture that is elsewhere, or of a kind the browser cannot draw (EMF, WMF), is a grey box, as in mails.
    if (tagName === 'img') { element.addEventListener('error', () => { const box = page.createElement('span'); box.className = 'missing'; box.style.cssText = element.style.cssText; element.replaceWith(box); }); }
    if (tagName === 'style') element.textContent = withFallback(children.join(''));
    else element.append(...nodes());
    return element;
  };
  return make;
}

export function documentViewer(url, name) {
  const viewer = viewerFrame(name, (step) => setZoom(zoom + step));
  const { element, pane, status, onKey } = viewer;
  pane.classList.add('document-pane');
  const frame = h('iframe', { class: 'document-frame', title: name, src: source.documentFrame, sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' });
  const loaded = new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); });
  pane.append(frame);
  let zoom = 2; // 100%: the page's real size, or the width of the pane when that is less
  let closed = false;
  let pages = null;
  let widest = 0;

  function show() {
    if (!pages) return;
    pages.style.zoom = Math.min(1, frame.contentDocument.documentElement.clientWidth / widest) * ZOOMS[zoom];
    viewer.showZoom(ZOOMS[zoom], zoom === 0, zoom === ZOOMS.length - 1);
  }
  function setZoom(next) { if (ZOOMS[next] && pages) { zoom = next; show(); } }
  const resizer = new ResizeObserver(show);

  (async () => {
    try {
      library ??= import(new URL('vendor/office/docx.mjs', document.baseURI).href).catch((error) => { library = null; throw error; });
      const [{ renderAsync }, file] = await Promise.all([library, fetchFile(url), loaded]);
      if (closed) return;
      const page = frame.contentDocument;
      page.documentElement.lang = '';
      page.documentElement.style.setProperty('--around', getComputedStyle(pane).backgroundColor);
      const [styles, body] = [page.createElement('div'), page.createElement('div')];
      page.body.append(styles, body);
      await renderAsync(file, body, styles, {
        h: safeElement(page), useBase64URL: true, ignoreFonts: true, ignoreLastRenderedPageBreak: false,
        renderAltChunks: false, renderComments: false, renderChanges: false,
      });
      if (closed) return;
      if (!body.textContent.trim() && !body.querySelector('img, svg')) throw new Error('nothing to show');
      status.remove();
      frame.classList.add('ready');
      widest = Math.max(...[...body.querySelectorAll('section')].map((section) => section.offsetWidth)) + 32; // the space around the pages
      pages = body;
      show();
      resizer.observe(frame);
      // The keys work in the frame too, and it has the focus, so that they scroll the pages.
      page.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); element.closest('dialog:modal')?.close(); } else onKey(e); }); // beside the mail only × closes it
      pane.tabIndex = -1;
      if (document.activeElement === pane) frame.focus();
    } catch (error) {
      if (closed) return;
      frame.remove();
      status.textContent = error.shown ? error.message : t('This file cannot be shown. Download it to open it.');
    }
  })();

  return { element, close() { closed = true; resizer.disconnect(); } };
}
