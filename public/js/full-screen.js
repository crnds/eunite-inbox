// The writing form over the whole window, with nothing else to click until it is switched back.
import { h } from './util.js';
import { icon } from './ui.js';
import { t } from './i18n.js';

/** Scrolls the text box so that the line being written is in view; the box has just changed its size. */
function showCaret(area) {
  const selection = getSelection();
  if (!selection.rangeCount || !area.contains(selection.focusNode)) return;
  const range = document.createRange();
  range.setStart(selection.focusNode, selection.focusOffset);
  const node = selection.focusNode;
  const line = range.getClientRects()[0] ?? (node.childNodes[selection.focusOffset] ?? node).getBoundingClientRect?.(); // an empty line has no rectangle of its own
  if (!line) return;
  const box = area.getBoundingClientRect();
  const zoom = parseFloat(getComputedStyle(area).zoom) || 1;
  if (line.bottom > box.bottom) area.scrollTop += (line.bottom - box.bottom) / zoom + 16;
  else if (line.top < box.top) area.scrollTop -= (box.top - line.top) / zoom + 16;
}

/**
 * Lets the form in `dialog` fill the window. The dialog is modal then, so the browser keeps the page behind it out of reach.
 * The form itself is never moved: its text, cursor and undo stay as they are.
 * @param {HTMLDialogElement} dialog
 * @param {{area: HTMLElement, inThread?: boolean}} options area: the message; inThread: at normal size the dialog is not open but shown
 *   as a part of the conversation (.reply-box in app.css), otherwise it is a modal dialog at both sizes
 * @returns {{button: HTMLButtonElement, set: (on: boolean) => void, readonly on: boolean}}
 */
export function fullScreen(dialog, { area, inThread = false }) {
  let on = false;
  let scrolled = 0; // where the conversation behind it was
  // Pressing it leaves the cursor in the text, like the tools of the editor.
  const button = h('button', { type: 'button', class: 'icon-button small full-screen', onmousedown: (e) => e.preventDefault(), onclick: () => set(!on) });
  const draw = () => {
    const label = on ? t('Exit full screen') : t('Full screen');
    button.title = label;
    button.setAttribute('aria-label', label);
    button.replaceChildren(icon(on ? 'fullscreen-exit' : 'fullscreen'));
  };

  function set(next) {
    if (next === on) return;
    on = next;
    if (inThread) turn(); else dialog.classList.toggle('full', on);
    draw();
    showCaret(area);
  }

  /** Opening and closing a dialog moves the focus: it goes back to where it was, with the cursor or the selected text. */
  function turn() {
    const focused = document.activeElement;
    const selection = getSelection();
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    const pane = dialog.closest('.reading');
    if (on && pane) scrolled = pane.scrollTop;
    dialog.classList.toggle('full', on);
    if (on) dialog.showModal(); else if (dialog.open) dialog.close();
    if (dialog.contains(focused)) focused.focus({ preventScroll: true });
    else if (on) area.focus({ preventScroll: true });
    if (focused === area && area.contains(anchorNode) && area.contains(focusNode)) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    if (!on && pane) pane.scrollTop = scrolled;
  }

  dialog.addEventListener('keydown', (e) => {
    if (!on || e.key !== 'Escape' || e.defaultPrevented || e.isComposing || dialog.querySelector('.popover:not([data-leaving])')) return; // an open menu closes first
    e.preventDefault(); // also tells Compose mail that this Escape is used up
    set(false);
  });
  if (inThread) {
    dialog.addEventListener('cancel', (e) => { if (e.target === dialog) { e.preventDefault(); set(false); } });
    dialog.addEventListener('close', () => { if (!dialog.open) set(false); }); // closed by the system in another way
  }
  draw();
  return { button, set, get on() { return on; } };
}
