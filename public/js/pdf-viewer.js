// PDF preview: pdf.js (Mozilla, Apache-2.0, served from public/vendor/pdfjs) draws each page on a canvas in the page.
// The PDF is only read: its scripts, forms (XFA) and links never run, and nothing is loaded from elsewhere.
// Pages are drawn when they come near the view and freed when they are far from it, so a long PDF opens at once and stays light.
// Beside them a strip of small pages, after macOS Preview: a click or the arrow keys go to a page. The pages are scrolled, or dragged with the mouse.
import { h, source } from './util.js';
import { icon } from './ui.js';
import { t } from './i18n.js';
import { viewerFrame } from './viewer.js';

const BASE = new URL('vendor/pdfjs/', document.baseURI).href;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const UPRIGHT_REM = 56; // the widest an upright page opens; a landscape one fills the pane
const THUMB_REM = { width: 7, height: 10 };
const MAX_PIXELS = 2 ** 25; // of one canvas: past this a page is drawn a little less sharp
const RESIZE_MS = 120;
const STRIP = 'eunite-inbox-pdf-thumbnails';
let library = null;

/** pdf.js, loaded the first time a PDF is shown. */
function pdfjs() {
  library ??= source.library('vendor/pdfjs/pdf.min.mjs').then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.mjs`;
    return lib;
  }).catch((error) => { library = null; throw error; });
  return library;
}

const stripWanted = () => { try { return localStorage.getItem(STRIP) !== 'off'; } catch { return true; } };
const keepStrip = (open) => { try { localStorage.setItem(STRIP, open ? 'on' : 'off'); } catch { /* private mode: not remembered */ } };
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
const sizeOf = (page) => { const { width, height } = page.getViewport({ scale: 1 }); return { width, height }; };

/** The page drawn at this scale, as sharp as the screen. The stylesheet stretches the canvas over its box. */
async function paint(page, scale) {
  const viewport = page.getViewport({ scale });
  const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)));
  const canvas = h('canvas', { class: 'pdf-canvas', 'aria-hidden': 'true' });
  canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
  canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
  await page.render({ canvas, viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] }).promise;
  page.cleanup();
  return canvas;
}

/**
 * A viewer for the PDF at `url`: a toolbar (page, zoom) over the pages and their strip. `element` goes in the dialog;
 * `close()` stops it and frees the memory when the dialog closes.
 */
export function pdfViewer(url, name) {
  const strip = h('nav', { class: 'pdf-strip', 'aria-label': t('Page thumbnails'), hidden: true });
  const toggle = h('button', { type: 'button', class: 'icon-button small strip-toggle', title: t('Page thumbnails'), 'aria-label': t('Page thumbnails'), 'aria-expanded': 'false', hidden: true, onclick: () => showStrip(strip.hidden, true) }, icon('sidebar'));
  const frame = viewerFrame(t('Pages of {name}', { name }), (step) => setZoom(zoom + step), { lead: toggle, side: strip, pan: true });
  const { element, pane: pages, status, where } = frame;

  let doc = null;
  let task = null;
  let zoom = 2; // index in ZOOMS: 100% of the size a page opens at
  let closed = false;
  let current = null; // the page being read
  let chosen = null; // the page picked in the strip: current until the pages are scrolled, also when it is too short to reach the top
  let resizing = null;
  let thumbnails = Promise.resolve(); // drawn one after another, so the pages themselves come first
  const shown = []; // { number, size, box, near, drawn (the scale), drawing, failed, thumb, paper, thumbNear, thumbDrawn }
  const itemOf = (node) => shown[Number(node.dataset.index)];

  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const item = itemOf(entry.target);
      item.near = entry.isIntersecting;
      if (item.near) draw(item); else release(item);
    }
    showWhere();
  }, { root: pages, rootMargin: '100% 0px' });
  const stripWatcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const item = itemOf(entry.target);
      item.thumbNear = entry.isIntersecting;
      if (item.thumbNear && !item.thumbDrawn) thumbnails = thumbnails.then(() => drawThumb(item));
    }
  }, { root: strip, rootMargin: '200px 0px' });
  // The strip shown or hidden, or the window made larger or smaller: the pages fill the new width.
  const resizer = new ResizeObserver(() => { clearTimeout(resizing); resizing = setTimeout(layout, RESIZE_MS); });

  function scaleFor({ width, height }) {
    const room = pages.clientWidth - 1 - 2 * rem(); // the pane's padding; clientWidth is rounded, and a part of a pixel too much brings a scrollbar
    return Math.max(0.1, (height > width ? Math.min(room, UPRIGHT_REM * rem()) : room) / width) * ZOOMS[zoom];
  }
  function fitBox(item) {
    const scale = scaleFor(item.size);
    item.box.style.width = `${Math.floor(item.size.width * scale)}px`;
    item.box.style.height = `${Math.floor(item.size.height * scale)}px`;
  }
  function fitPaper(item) {
    const scale = Math.min(THUMB_REM.width / item.size.width, THUMB_REM.height / item.size.height);
    item.paper.style.width = `${item.size.width * scale}rem`;
    item.paper.style.height = `${item.size.height * scale}rem`;
  }
  /** Until a page is read it is taken to be as large as the first one. */
  function learnSize(item, page) {
    const size = sizeOf(page);
    if (size.width === item.size.width && size.height === item.size.height) return;
    item.size = size;
    fitBox(item);
    fitPaper(item);
  }

  async function draw(item) {
    if (closed || item.drawing || item.failed || item.drawn === scaleFor(item.size)) return;
    item.drawing = true;
    try {
      const page = await doc.getPage(item.number);
      if (closed) return;
      learnSize(item, page);
      const scale = scaleFor(item.size);
      const canvas = await paint(page, scale);
      if (closed || !item.near) return;
      item.box.replaceChildren(canvas);
      item.drawn = scale;
    } catch {
      if (closed) return;
      item.failed = true;
      item.box.replaceChildren(h('p', { class: 'viewer-status' }, t('This page cannot be shown.')));
    } finally {
      item.drawing = false;
    }
    if (item.near) draw(item); // zoomed or resized meanwhile
  }
  /** A page far from the view gives its memory back; its box keeps the place. */
  function release(item) {
    if (item.drawn === null) return;
    item.drawn = null;
    const canvas = item.box.firstChild;
    canvas.width = 0;
    canvas.remove();
  }
  async function drawThumb(item) {
    if (closed || item.thumbDrawn || !item.thumbNear) return; // scrolled past before its turn
    item.thumbDrawn = true;
    try {
      const page = await doc.getPage(item.number);
      if (closed) return;
      learnSize(item, page);
      item.paper.replaceChildren(await paint(page, parseFloat(item.paper.style.width) * rem() / item.size.width));
    } catch { /* white paper with its number: the page itself says what is wrong */ }
  }

  function showWhere() {
    if (!doc || !shown.length) return;
    const top = pages.scrollTop;
    const bottom = top + pages.clientHeight;
    if (chosen && (chosen.box.offsetTop >= bottom || chosen.box.offsetTop + chosen.box.offsetHeight <= top)) chosen = null;
    const next = chosen ?? shown.findLast((item) => item.box.offsetTop <= top + pages.clientHeight / 3) ?? shown[0];
    if (next === current) return;
    if (current) { current.thumb.removeAttribute('aria-current'); current.thumb.tabIndex = -1; }
    current = next;
    current.thumb.setAttribute('aria-current', 'true');
    current.thumb.tabIndex = 0; // the strip is one stop for Tab
    where.textContent = t('Page {page} of {pages}', { page: current.number, pages: doc.numPages });
    reveal();
  }
  /** Scrolls the strip, and nothing else, just enough to show the current page. */
  function reveal() {
    if (!current || strip.hidden) return;
    const { offsetTop: top, offsetHeight: height } = current.thumb;
    const space = rem() / 2;
    if (top - space < strip.scrollTop) strip.scrollTop = top - space;
    else if (top + height + space > strip.scrollTop + strip.clientHeight) strip.scrollTop = top + height + space - strip.clientHeight;
  }
  function goTo(item) {
    chosen = item;
    pages.scrollTop = item.box.offsetTop - rem();
    showWhere();
  }

  /** Lays the pages out at the zoom and the width there is, keeping the place in the PDF, and draws those near the view again. */
  function layout() {
    if (closed || !shown.length || !pages.clientWidth) return;
    const past = current && pages.scrollTop - current.box.offsetTop; // how much of the page is above the view; less than 0: it starts below the top
    const share = current && past / current.box.offsetHeight;
    shown.forEach(fitBox);
    if (current) pages.scrollTop = current.box.offsetTop + (past < 0 ? past : share * current.box.offsetHeight);
    frame.showZoom(ZOOMS[zoom], zoom === 0, zoom === ZOOMS.length - 1);
    for (const item of shown) if (item.near) draw(item);
    showWhere();
  }
  const setZoom = (next) => { if (next < 0 || next >= ZOOMS.length || !doc) return; zoom = next; layout(); };

  function showStrip(open, keep = false) {
    strip.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (keep) keepStrip(open);
    layout();
    reveal();
  }
  strip.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const index = shown.indexOf(current);
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: shown.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    if (!shown[next]) return;
    goTo(shown[next]);
    shown[next].thumb.focus({ preventScroll: true });
  });
  pages.addEventListener('scroll', showWhere, { passive: true });
  // Scrolled by hand: the page is again the one in view. The scroll event alone cannot tell, going to a page scrolls too.
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) pages.addEventListener(type, () => { chosen = null; }, { passive: true });

  (async () => {
    try {
      const [lib, data] = await Promise.all([pdfjs(), fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(t('This file cannot be shown.')))))]);
      if (closed) return;
      task = lib.getDocument({
        data: new Uint8Array(data), enableXfa: false, useWasm: false, useSystemFonts: false,
        standardFontDataUrl: `${BASE}standard_fonts/`, wasmUrl: `${BASE}wasm/`,
      });
      doc = await task.promise;
      const size = sizeOf(await doc.getPage(1));
      if (closed) return;
      status.remove();
      for (let number = 1; number <= doc.numPages; number += 1) {
        const index = String(number - 1);
        const paper = h('span', { class: 'pdf-thumb-page' });
        const item = { number, size, near: false, drawn: null, paper, box: h('div', { class: 'pdf-page', 'data-index': index }) };
        item.thumb = h('button', { type: 'button', class: 'pdf-thumb', 'data-index': index, tabindex: '-1', 'aria-label': t('Page {page}', { page: number }), onclick: () => goTo(item) }, paper, h('span', {}, String(number)));
        shown.push(item);
        fitPaper(item);
      }
      pages.append(...shown.map((item) => item.box));
      strip.append(...shown.map((item) => item.thumb));
      toggle.hidden = shown.length < 2; // one page: nowhere to go
      showStrip(shown.length > 1 && stripWanted());
      for (const item of shown) { watcher.observe(item.box); stripWatcher.observe(item.thumb); }
      resizer.observe(pages);
    } catch (error) {
      if (closed) return;
      status.textContent = error?.name === 'PasswordException' ? t('This PDF has a password. Download it to open it.') : t('This PDF cannot be shown. Download it to open it.');
    }
  })();

  return {
    element,
    close() {
      closed = true;
      clearTimeout(resizing);
      watcher.disconnect();
      stripWatcher.disconnect();
      resizer.disconnect();
      task?.destroy();
    },
  };
}
