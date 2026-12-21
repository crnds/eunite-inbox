// The frame shared by the PDF and picture previews: a toolbar (what is shown on the left, zoom on the right) over a pane that scrolls.
import { h } from './util.js';
import { icon } from './ui.js';
import { t } from './i18n.js';

/** onZoom(step) is called with -1 or +1 from the buttons and from Ctrl/Cmd + and − in the pane. */
export function viewerFrame(label, onZoom) {
  const status = h('p', { class: 'viewer-status', role: 'status' }, t('Loading…'));
  const pane = h('div', { class: 'viewer-pane', tabindex: '0', 'aria-label': label }, status);
  const where = h('span', { class: 'viewer-where' });
  const zoomText = h('span', { class: 'viewer-zoom' }, '100%');
  const zoomOut = h('button', { type: 'button', class: 'icon-button small', title: t('Zoom out'), 'aria-label': t('Zoom out'), disabled: true, onclick: () => onZoom(-1) }, icon('minus'));
  const zoomIn = h('button', { type: 'button', class: 'icon-button small', title: t('Zoom in'), 'aria-label': t('Zoom in'), disabled: true, onclick: () => onZoom(1) }, icon('plus'));
  pane.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); onZoom(1); }
    if (e.key === '-') { e.preventDefault(); onZoom(-1); }
  });
  const element = h('div', { class: 'file-viewer' }, h('div', { class: 'viewer-tools' }, where, h('span', { class: 'viewer-zoom-tools' }, zoomOut, zoomText, zoomIn)), pane);
  return {
    element, pane, status, where,
    /** Shows the zoom as a percentage and turns the buttons off at either end. */
    showZoom(value, first, last) {
      zoomText.textContent = `${Math.round(value * 100)}%`;
      zoomOut.disabled = first;
      zoomIn.disabled = last;
    },
  };
}
