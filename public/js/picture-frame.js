// The frame round the picture that was clicked in a message: drag a corner or an edge to make it larger or smaller.
import { h } from './util.js';

const LEAST = 12; // the shorter side of a picture, in its own pixels: smaller could hardly be caught again
// Which way each handle points: x and y are 1 to the right and down, -1 to the left and up, 0 for an edge that only moves the other way.
const HANDLES = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0], nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1] };

/**
 * The picture always keeps its shape: whatever is dragged, only its width is set and the height follows.
 * The frame lies over the text box, not in it, so it is never a part of the mail, and it follows the picture when the text scrolls.
 * @param {HTMLElement} area the text box
 * @param {{onWidth: () => void, onDone: () => void, onGone: () => void}} on onWidth: while dragging; onDone: let go at another size; onGone: the picture left the text
 * @returns {{element: HTMLElement, show: (img: HTMLImageElement | null) => void, draw: () => void}}
 */
export function pictureFrame(area, { onWidth, onDone, onGone }) {
  let img = null;
  let drag = null;
  const frame = h('div', { class: 'picture-frame', hidden: true }, Object.keys(HANDLES).map((way) =>
    h('span', { class: `picture-handle picture-handle-${way}`, onmousedown: (e) => e.preventDefault() /* the cursor stays in the text */, onpointerdown: (e) => start(e, HANDLES[way]) })));
  const element = h('div', { class: 'picture-layer', 'aria-hidden': 'true' }, frame);

  const zoom = () => parseFloat(getComputedStyle(area).zoom) || 1; // the box is scaled with Text size; a width is not
  const setWidth = (width) => { if (width === null) img.removeAttribute('width'); else img.setAttribute('width', String(width)); img.removeAttribute('height'); };

  function draw() {
    if (!img) return;
    if (!area.contains(img)) { onGone(); return; } // deleted, or undone
    const [box, layer] = [img.getBoundingClientRect(), element.getBoundingClientRect()];
    Object.assign(frame.style, { left: `${box.left - layer.left}px`, top: `${box.top - layer.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  }

  function start(event, [x, y]) {
    if (event.button !== 0 || !img || drag) return;
    event.preventDefault();
    const scale = zoom();
    const { width, height } = img.getBoundingClientRect();
    if (!width || !height) return;
    const before = { width: img.getAttribute('width'), height: img.getAttribute('height') };
    const style = getComputedStyle(area);
    // As wide as the text box at most, or as the list or table cell it is in.
    setWidth(Math.floor(area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    const most = Math.floor(img.getBoundingClientRect().width / scale);
    restore(before);
    const least = Math.min(Math.ceil(LEAST * Math.max(1, width / height)), Math.round(width / scale));
    const handle = event.currentTarget;
    const over = new AbortController();
    drag = { over, before, moved: false };

    handle.setPointerCapture(event.pointerId);
    const move = (e) => {
      const [across, down] = [(e.clientX - event.clientX) * x, (e.clientY - event.clientY) * y];
      if (!drag.moved && !across && !down) return;
      // How much larger: along the edge's own way, or for a corner along the line between two corners, so the pointer stays on it.
      const factor = !y ? 1 + across / width : !x ? 1 + down / height : 1 + (across * width + down * height) / (width * width + height * height);
      const wanted = Math.round(Math.min(most, Math.max(least, (width * factor) / scale)));
      // A picture larger than the box is already shown as wide as it goes: pulling it further out leaves its real size alone.
      if (factor >= 1 && wanted <= Math.round(width / scale)) { restore(before); drag.moved = false; }
      else { setWidth(wanted === img.naturalWidth ? null : wanted); drag.moved = true; }
      draw();
      onWidth();
    };
    const options = { signal: over.signal };
    handle.addEventListener('pointermove', move, options);
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(end, () => stop(), options);
    // Escape gives the picture its size back, and does nothing else (it would close the window).
    addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; e.preventDefault(); e.stopImmediatePropagation(); stop(true); }, { ...options, capture: true });
  }

  function restore(before) {
    for (const [name, value] of Object.entries(before)) if (value === null) img.removeAttribute(name); else img.setAttribute(name, value);
  }

  function stop(undo = false) {
    if (!drag) return;
    const { over, before, moved } = drag;
    drag = null;
    over.abort();
    if (undo) { restore(before); draw(); onWidth(); } else if (moved) onDone();
  }

  area.addEventListener('scroll', draw);
  area.addEventListener('input', draw);
  const sizes = new ResizeObserver(draw); // full screen, another width of the window, a picture that has just loaded
  sizes.observe(area);

  return {
    element, draw,
    show(next) {
      stop();
      if (img) sizes.unobserve(img);
      img = next;
      frame.hidden = !img;
      if (img) { sizes.observe(img); draw(); }
    },
  };
}
