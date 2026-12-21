// PDF preview: pdf.js (Mozilla, Apache-2.0, served from public/vendor/pdfjs) draws each page on a canvas in the page.
// The PDF is only read: its scripts, forms (XFA) and links never run, and nothing is loaded from elsewhere.
// Pages are drawn when they come into view, so a long PDF opens at once.
import { h } from './util.js';
import { t } from './i18n.js';
import { viewerFrame } from './viewer.js';

const BASE = new URL('vendor/pdfjs/', document.baseURI).href;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
let library = null;

/** pdf.js, loaded the first time a PDF is shown. */
function pdfjs() {
  library ??= import(`${BASE}pdf.min.mjs`).then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.mjs`;
    return lib;
  }).catch((error) => { library = null; throw error; });
  return library;
}

/**
 * A viewer for the PDF at `url`: a toolbar (page, zoom) over the pages. `element` goes in the dialog;
 * `close()` stops it and frees the memory when the dialog closes.
 */
export function pdfViewer(url, name) {
  const frame = viewerFrame(t('Pages of {name}', { name }), (step) => setZoom(zoom + step));
  const { element, pane: pages, status, where } = frame;

  let doc = null;
  let task = null;
  let zoom = 2; // index in ZOOMS: 100% of the width that fits
  let closed = false;
  const shown = []; // { box, canvas, number, drawn, rendering }
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) draw(shown[Number(entry.target.dataset.index)]);
    showWhere();
  }, { root: pages, rootMargin: '600px 0px' });

  const fitScale = (viewport) => Math.max(0.1, (pages.clientWidth - 32) / viewport.width);
  const scaleFor = (viewport) => fitScale(viewport) * ZOOMS[zoom];

  async function draw(item) {
    if (!item || item.drawn === zoom || item.rendering || closed) return;
    item.rendering = true;
    try {
      const page = await doc.getPage(item.number);
      const viewport = page.getViewport({ scale: scaleFor(page.getViewport({ scale: 1 })) });
      const ratio = window.devicePixelRatio || 1;
      const canvas = h('canvas', { class: 'pdf-canvas', 'aria-hidden': 'true' });
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      await page.render({ canvas, viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] }).promise;
      if (closed) return;
      item.box.style.width = canvas.style.width;
      item.box.style.height = canvas.style.height;
      item.box.replaceChildren(canvas);
      item.drawn = zoom;
      page.cleanup();
    } catch (error) {
      if (!closed) item.box.replaceChildren(h('p', { class: 'viewer-status' }, t('This page cannot be shown.')));
    } finally {
      item.rendering = false;
    }
  }

  function showWhere() {
    if (!doc) return;
    const top = pages.scrollTop + pages.clientHeight / 3;
    const current = shown.findLast((item) => item.box.offsetTop <= top) ?? shown[0];
    where.textContent = t('Page {page} of {pages}', { page: current.number, pages: doc.numPages });
  }

  /** Lays the pages out at the zoom, keeping the place in the PDF, and draws the ones in view again. */
  async function layout() {
    const first = await doc.getPage(1);
    const size = first.getViewport({ scale: 1 });
    const scale = scaleFor(size);
    const keep = pages.scrollHeight ? pages.scrollTop / pages.scrollHeight : 0;
    for (const item of shown) {
      if (item.drawn === zoom) continue;
      item.drawn = null;
      item.box.style.width = `${Math.floor(size.width * scale)}px`;
      item.box.style.height = `${Math.floor(size.height * scale)}px`;
    }
    pages.scrollTop = keep * pages.scrollHeight;
    frame.showZoom(ZOOMS[zoom], zoom === 0, zoom === ZOOMS.length - 1);
    for (const item of shown) {
      const r = item.box.getBoundingClientRect();
      const view = pages.getBoundingClientRect();
      if (r.bottom > view.top - 600 && r.top < view.bottom + 600) draw(item);
    }
  }
  const setZoom = (next) => { if (next < 0 || next >= ZOOMS.length || !doc) return; zoom = next; layout(); };
  pages.addEventListener('scroll', showWhere, { passive: true });

  (async () => {
    try {
      const [lib, data] = await Promise.all([pdfjs(), fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(t('This file cannot be shown.')))))]);
      if (closed) return;
      task = lib.getDocument({
        data: new Uint8Array(data), enableXfa: false, useWasm: false, useSystemFonts: false,
        standardFontDataUrl: `${BASE}standard_fonts/`, wasmUrl: `${BASE}wasm/`,
      });
      doc = await task.promise;
      if (closed) { doc.destroy(); return; }
      status.remove();
      for (let number = 1; number <= doc.numPages; number += 1) {
        const box = h('div', { class: 'pdf-page', 'data-index': String(number - 1) });
        shown.push({ box, number, drawn: null, rendering: false });
        pages.append(box);
        watcher.observe(box);
      }
      await layout();
      showWhere();
    } catch (error) {
      if (closed) return;
      status.textContent = error?.name === 'PasswordException' ? t('This PDF has a password. Download it to open it.') : t('This PDF cannot be shown. Download it to open it.');
    }
  })();

  return {
    element,
    close() {
      closed = true;
      watcher.disconnect();
      task?.destroy();
    },
  };
}
