// Drag handles on the column borders: the sidebar and the conversation list can be made wider or narrower.
import { h } from './util.js';
import { savedWidth, saveWidth } from './settings.js';

const STEP = 16;

/**
 * A separator that sets a CSS variable on `shell` to the width of `pane`.
 * Arrow keys move it too; a double click goes back to the default width.
 * `end`: the pane is at the right of its handle, so it grows to the left.
 * @param {{shell: HTMLElement, pane: HTMLElement, variable: string, key: string, label: string, min: number, max: () => number, end?: boolean}} options
 */
export function resizer({ shell, pane, variable, key, label, min, max, end = false }) {
  const way = end ? -1 : 1;
  const clamp = (width) => Math.round(Math.min(Math.max(width, min), Math.max(min, max())));
  const handle = h('div', {
    class: `resizer resizer-${key}`, role: 'separator', tabindex: '0', 'aria-orientation': 'vertical',
    'aria-label': label, 'aria-controls': pane.id, 'aria-valuemin': String(min), title: `${label}. Double-click to reset.`,
  });
  const set = (width) => {
    const value = clamp(width);
    shell.style.setProperty(variable, `${value}px`);
    handle.setAttribute('aria-valuenow', String(value));
    handle.setAttribute('aria-valuemax', String(Math.max(min, Math.round(max()))));
    return value;
  };
  const width = () => pane.getBoundingClientRect().width;

  let start = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    start = { x: e.clientX, width: width() };
    shell.classList.add('resizing');
    handle.classList.add('active');
  });
  handle.addEventListener('pointermove', (e) => { if (start) set(start.width + (e.clientX - start.x) * way); });
  const stop = () => {
    if (!start) return;
    start = null;
    shell.classList.remove('resizing');
    handle.classList.remove('active');
    saveWidth(key, Math.round(width()));
  };
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
  handle.addEventListener('lostpointercapture', stop);
  handle.addEventListener('dblclick', () => {
    shell.style.removeProperty(variable);
    saveWidth(key, null);
    handle.setAttribute('aria-valuenow', String(Math.round(width())));
  });
  handle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? STEP * 4 : STEP;
    const to = { ArrowLeft: width() - step * way, ArrowRight: width() + step * way, Home: min, End: max() }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    saveWidth(key, set(to));
  });

  // Not laid out yet, so no clamping here: the grid itself keeps the reading pane wide enough.
  const saved = savedWidth(key);
  if (saved) {
    shell.style.setProperty(variable, `${saved}px`);
    handle.setAttribute('aria-valuenow', String(saved));
  }
  return handle;
}
