// Picture preview (PNG, JPEG, GIF, WebP, BMP), in the same frame as the PDF preview: the picture on the grey pane, its size in
// pixels, and zoom. It opens fitted to the pane, never larger than its real size; Ctrl/Cmd + and −, or a double-click, zoom.
import { h } from './util.js';
import { t } from './i18n.js';
import { viewerFrame } from './viewer.js';

const ZOOMS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8]; // of the real size

export function imageViewer(url, name) {
  const frame = viewerFrame(name, (step) => step > 0 ? zoomTo(levels().find((z) => z > scale + 0.001)) : zoomTo(levels().findLast((z) => z < scale - 0.001)));
  const { element, pane, status, where } = frame;
  pane.classList.add('image-pane');
  const img = h('img', { class: 'viewer-image', alt: name, draggable: false });
  let scale = 1;
  let fitted = true;
  let closed = false;

  const fit = () => Math.min(1, (pane.clientWidth - 32) / img.naturalWidth, (pane.clientHeight - 32) / img.naturalHeight);
  const levels = () => [...new Set([...ZOOMS, fit()])].sort((a, b) => a - b);
  function show() {
    img.style.width = `${Math.max(1, Math.round(img.naturalWidth * scale))}px`;
    img.style.height = `${Math.max(1, Math.round(img.naturalHeight * scale))}px`;
    const all = levels();
    frame.showZoom(scale, scale <= all[0] + 0.001, scale >= all.at(-1) - 0.001);
  }
  /** Zooms to `next`, keeping the middle of what is in view in the middle. */
  function zoomTo(next) {
    if (next === undefined || !img.naturalWidth) return;
    const middle = [(pane.scrollLeft + pane.clientWidth / 2) / pane.scrollWidth, (pane.scrollTop + pane.clientHeight / 2) / pane.scrollHeight];
    scale = next;
    fitted = Math.abs(next - fit()) < 0.001;
    show();
    pane.scrollLeft = middle[0] * pane.scrollWidth - pane.clientWidth / 2;
    pane.scrollTop = middle[1] * pane.scrollHeight - pane.clientHeight / 2;
  }
  img.addEventListener('dblclick', () => zoomTo(fitted && fit() < 1 ? 1 : fit()));
  const watcher = new ResizeObserver(() => { if (fitted && img.naturalWidth) { scale = fit(); show(); } });

  img.addEventListener('load', () => {
    if (closed) return;
    where.textContent = t('{width} × {height} pixels', { width: img.naturalWidth, height: img.naturalHeight });
    status.replaceWith(img);
    scale = fit();
    show();
    watcher.observe(pane);
  }, { once: true });
  img.addEventListener('error', () => { if (!closed) status.textContent = t('This picture cannot be shown. Download it to open it.'); }, { once: true });
  img.src = url;

  return { element, close() { closed = true; watcher.disconnect(); } };
}
