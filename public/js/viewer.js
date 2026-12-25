// The frame shared by the PDF and picture previews: a toolbar (what is shown on the left, zoom on the right) over a pane that scrolls.
import { h } from './util.js';
import { icon } from './ui.js';
import { serverText, t } from './i18n.js';

/** The file to preview; its error may be shown as it is (`shown`). */
export async function fetchFile(url) {
  const response = await fetch(url).catch(() => null);
  if (response?.ok) return response.arrayBuffer();
  const { error } = await response?.json().catch(() => ({})) ?? {};
  throw Object.assign(new Error(error ? serverText(error) : t('This file cannot be shown.')), { shown: true });
}

const DRAG_PX = 4; // less is a click

/** Drags what is in the pane about with the mouse. A finger or a pen scrolls it already. Returns what shows whether there is anything to drag. */
function dragToPan(pane) {
  let last = null; // the button is down: where the pointer was
  let panned = false;
  const look = () => { pane.classList.toggle('pannable', pane.scrollWidth > pane.clientWidth + 1 || pane.scrollHeight > pane.clientHeight + 1); };
  /** Scrolls by this much and returns what the browser rounded off, for the next step: it would add up. At the edge nothing is owed. */
  const scroll = (side, by) => {
    const wanted = pane[side] + by;
    pane[side] = wanted;
    const rest = wanted - pane[side];
    return Math.abs(rest) < 1 ? rest : 0;
  };
  pane.addEventListener('pointerenter', look);
  pane.addEventListener('pointerdown', (e) => {
    panned = false;
    last = null;
    const { left, top } = pane.getBoundingClientRect();
    const onScrollbar = e.clientX - left - pane.clientLeft >= pane.clientWidth || e.clientY - top - pane.clientTop >= pane.clientHeight;
    if (e.pointerType !== 'mouse' || e.button !== 0 || onScrollbar) return;
    look();
    last = { x: e.clientX, y: e.clientY };
  });
  pane.addEventListener('pointermove', (e) => {
    if (!last) return;
    if (!(e.buttons & 1)) { stop(); return; } // let go outside the window
    if (!panned) {
      if (Math.hypot(e.clientX - last.x, e.clientY - last.y) < DRAG_PX) return;
      panned = true; // also with nothing to drag: a drag is never a click
      if (!pane.classList.contains('pannable')) { last = null; return; }
      pane.setPointerCapture(e.pointerId);
      pane.classList.add('panning');
    }
    // Step by step, not from where it began: pages above may find their real size meanwhile.
    last = { x: e.clientX + scroll('scrollLeft', last.x - e.clientX), y: e.clientY + scroll('scrollTop', last.y - e.clientY) };
  });
  const stop = () => { last = null; pane.classList.remove('panning'); };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pane.addEventListener(type, stop);
  pane.addEventListener('click', (e) => { if (panned) { e.preventDefault(); e.stopPropagation(); } }, true); // the end of a drag is no click: it would zoom
  return look;
}

/**
 * onZoom(step) is called with -1 or +1 from the buttons and from Ctrl/Cmd + and − in the pane.
 * `lead`: a button before what is shown; `side`: a panel at the left of the pane; `pan`: what is in the pane can be dragged about.
 */
export function viewerFrame(label, onZoom, { lead, side, pan = false } = {}) {
  const status = h('p', { class: 'viewer-status', role: 'status' }, t('Loading…'));
  const pane = h('div', { class: 'viewer-pane', tabindex: '0', autofocus: true, 'aria-label': label }, status);
  const where = h('span', { class: 'viewer-where' });
  const zoomText = h('span', { class: 'viewer-zoom' }, '100%');
  const zoomOut = h('button', { type: 'button', class: 'icon-button small', title: t('Zoom out'), 'aria-label': t('Zoom out'), disabled: true, onclick: () => onZoom(-1) }, icon('minus'));
  const zoomIn = h('button', { type: 'button', class: 'icon-button small', title: t('Zoom in'), 'aria-label': t('Zoom in'), disabled: true, onclick: () => onZoom(1) }, icon('plus'));
  const onKey = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); onZoom(1); }
    if (e.key === '-') { e.preventDefault(); onZoom(-1); }
  };
  pane.addEventListener('keydown', onKey);
  const lookAgain = pan ? dragToPan(pane) : null;
  const element = h('div', { class: 'file-viewer' }, h('div', { class: 'viewer-tools' }, h('span', { class: 'viewer-lead' }, lead, where), h('span', { class: 'viewer-zoom-tools' }, zoomOut, zoomText, zoomIn)), side, pane);
  return {
    element, pane, status, where, onKey,
    /** Shows the zoom as a percentage and turns the buttons off at either end. */
    showZoom(value, first, last) {
      zoomText.textContent = `${Math.round(value * 100)}%`;
      zoomOut.disabled = first;
      zoomIn.disabled = last;
      lookAgain?.();
    },
  };
}
