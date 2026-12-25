// Small building blocks shared by the screens: icons, popovers and dialogs.
import { h } from './util.js';
import { t } from './i18n.js';

/** A decorative icon; the shapes live in app.css (.icon-*). */
export const icon = (name) => h('span', { class: `icon icon-${name}`, 'aria-hidden': 'true' });

/**
 * Takes a closed dialog or popover off the page once its exit has played (app.css, "Motion"). Until then it is only a
 * picture: it cannot be clicked or read out, and it has given up its ids, so the same panel can open again at once.
 */
export function leave(element) {
  element.inert = true;
  element.setAttribute('aria-hidden', 'true'); // or its aria-labelledby would find the title of the next one
  element.dataset.leaving = '';
  for (const el of [element, ...element.querySelectorAll('[id]')]) el.removeAttribute('id');
  const played = document.hidden ? null : Promise.allSettled(element.getAnimations().map((a) => a.finished));
  // A window that stops drawing never finishes an animation: do not wait for it for ever.
  Promise.race([played, new Promise((done) => setTimeout(done, 600))]).then(() => element.remove());
}

/** Under the anchor, or above it when there is no room; `alignTo` gives another left edge, `end` lines up the right edges. It grows out of the anchor. */
function place(box, anchor, alignTo = anchor, end = false) {
  const r = anchor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: hgt } = box;
  let top = r.bottom + 4;
  if (top + hgt > innerHeight - 8) top = Math.max(8, r.top - hgt - 4);
  const left = Math.max(8, Math.min(end ? r.right - w : alignTo.getBoundingClientRect().left, innerWidth - w - 8));
  box.style.top = `${top}px`;
  box.style.left = `${left}px`;
  const x = Math.max(0, Math.min(r.left + r.width / 2 - left, w));
  box.style.transformOrigin = `${x}px ${top < r.top ? hgt : 0}px`;
}

const leaving = new WeakMap(); // anchor → its panel that is still on its way out

/**
 * Opens a small panel under `anchor` that closes on Escape or a click elsewhere.
 * @returns {{element: HTMLElement, close: () => void}}
 */
export function openPopover(anchor, content, { label, className = '', alignTo, end } = {}) {
  const box = h('div', { class: `popover ${className}`, popover: 'auto', role: 'dialog', 'aria-label': label }, content);
  (anchor.closest('dialog[open]') ?? document.body).append(box); // inside a modal dialog it must be inside it, or the page behind (and so the popover) is inert
  anchor.setAttribute('aria-expanded', 'true');
  // Pressing the anchor again closes the panel. The browser has closed it by the time of the click, which must not open it anew.
  const swallow = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const press = () => {
    anchor.addEventListener('click', swallow, { capture: true, once: true });
    const over = new AbortController();
    const release = () => { over.abort(); setTimeout(() => anchor.removeEventListener('click', swallow, true), 100); };
    for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, release, { capture: true, signal: over.signal });
  };
  anchor.addEventListener('pointerdown', press);
  box.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    anchor.removeEventListener('pointerdown', press);
    anchor.setAttribute('aria-expanded', 'false');
    const lost = box.contains(document.activeElement) || document.activeElement === document.body;
    leaving.set(anchor, box);
    leave(box);
    if (lost && anchor.isConnected) anchor.focus();
  });
  // Opened again while the last one is still leaving: it takes over from where that one is on the screen.
  const last = leaving.get(anchor);
  if (last?.isConnected) {
    const { opacity, scale } = getComputedStyle(last);
    box.style.setProperty('--from-opacity', opacity);
    if (scale !== 'none') box.style.setProperty('--from-scale', scale);
    last.remove();
  }
  box.showPopover();
  place(box, anchor, alignTo, end);
  return { element: box, close: () => { if (box.isConnected) box.hidePopover(); } };
}

/** A list of actions under a button, e.g. Edit and Delete for a tag. */
export function openMenu(anchor, label, items) {
  let menu;
  const buttons = items.map((item) => h('button', { type: 'button', class: `menu-item${item.danger ? ' danger' : ''}`, onclick: () => { menu.close(); item.run(); } }, item.icon && icon(item.icon), item.label));
  menu = openPopover(anchor, h('div', { class: 'menu' }, buttons), { label, className: 'menu-popover' });
  buttons[0]?.focus();
  return menu;
}

/**
 * A modal dialog with a title, a body and buttons. `onSubmit` runs for the submit button;
 * return false (or throw) from it to keep the dialog open. `other` is a third way out, at the left: {label, run}.
 * `tools` (elements): a dialog to look at something, with these and × beside the title and no buttons at the bottom.
 * `host` and `modal`: not over the page but a part of it, inside `host` (class `beside`); setModal() turns the one into the other.
 */
export function openDialog({ title, body, submit, danger = false, cancel = t('Cancel'), other, onSubmit, onClose, wide = false, kind = '', tools, notice, host = document.body, modal = true }) {
  const titleId = `dialog-${Math.random().toString(36).slice(2)}`;
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = submit && h('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, submit);
  const third = other && h('button', { type: 'button', class: 'other danger-text', onclick: () => { other.run(); dialog.close(); } }, other.label);
  const closer = tools && h('button', { type: 'button', class: 'icon-button small', title: t('Close'), 'aria-label': t('Close'), onclick: () => shown.close() }, icon('close'));
  const form = h('form', { class: 'dialog-form', novalidate: true },
    tools ? h('header', { class: 'dialog-head' }, h('h2', { id: titleId, title }, title), tools, closer) : h('h2', { id: titleId }, title),
    notice && h('p', { class: 'dialog-notice', id: `${titleId}-notice` }, icon('info'), h('span', {}, notice)),
    h('div', { class: 'dialog-body' }, body),
    problem,
    !tools && h('div', { class: 'dialog-actions' }, third,
      h('button', { type: 'button', class: submit ? '' : 'primary', onclick: () => dialog.close() }, cancel),
      button));
  const dialog = h('dialog', { class: ['dialog', wide && 'wide', kind].filter(Boolean).join(' '), 'aria-labelledby': titleId, 'aria-describedby': notice ? `${titleId}-notice` : null }, form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!onSubmit) { dialog.close(); return; }
    problem.textContent = '';
    button.disabled = true;
    if (third) third.disabled = true;
    try {
      if ((await onSubmit()) !== false) dialog.close();
    } catch (error) { problem.textContent = error.message; }
    if (button.isConnected) button.disabled = false;
    if (third) third.disabled = false;
  });
  let turned = 0; // closed only to be opened in the other way: not the end
  dialog.addEventListener('close', () => { if (turned) { turned -= 1; return; } leave(dialog); onClose?.(); });
  const show = (over) => { dialog.classList.toggle('beside', !over); if (over) dialog.showModal(); else dialog.show(); };
  const shown = {
    element: dialog, problem, close: () => dialog.close(),
    setModal(over) {
      const focused = document.activeElement;
      turned += 1;
      dialog.close();
      show(over);
      if (focused?.isConnected && (!over || dialog.contains(focused))) focused.focus({ preventScroll: true });
    },
  };
  host.append(dialog);
  show(modal);
  if (tools && !dialog.querySelector('[autofocus]')) closer.focus(); // not the first tool: Enter would run it
  return shown;
}
