// Small building blocks shared by the screens: icons, popovers and dialogs.
import { h } from './util.js';
import { t } from './i18n.js';

/** A decorative icon; the shapes live in app.css (.icon-*). */
export const icon = (name) => h('span', { class: `icon icon-${name}`, 'aria-hidden': 'true' });

function place(box, anchor) {
  const r = anchor.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: hgt } = box;
  let top = r.bottom + 4;
  if (top + hgt > innerHeight - 8) top = Math.max(8, r.top - hgt - 4);
  const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  box.style.top = `${top}px`;
  box.style.left = `${left}px`;
}

/**
 * Opens a small panel under `anchor` that closes on Escape or a click elsewhere.
 * @returns {{element: HTMLElement, close: () => void}}
 */
export function openPopover(anchor, content, { label, className = '' } = {}) {
  const box = h('div', { class: `popover ${className}`, popover: 'auto', role: 'dialog', 'aria-label': label }, content);
  (anchor.closest('dialog[open]') ?? document.body).append(box); // inside a modal dialog it must be inside it, or the page behind (and so the popover) is inert
  anchor.setAttribute('aria-expanded', 'true');
  box.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    anchor.setAttribute('aria-expanded', 'false');
    const lost = box.contains(document.activeElement) || document.activeElement === document.body;
    box.remove();
    if (lost && anchor.isConnected) anchor.focus();
  });
  box.showPopover();
  place(box, anchor);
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
 * return false (or throw) from it to keep the dialog open.
 */
export function openDialog({ title, body, submit, danger = false, cancel = t('Cancel'), onSubmit, onClose, wide = false, kind = '' }) {
  const titleId = `dialog-${Math.random().toString(36).slice(2)}`;
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = submit && h('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, submit);
  const form = h('form', { class: 'dialog-form', novalidate: true },
    h('h2', { id: titleId }, title),
    h('div', { class: 'dialog-body' }, body),
    problem,
    h('div', { class: 'dialog-actions' },
      h('button', { type: 'button', class: submit ? '' : 'primary', onclick: () => dialog.close() }, cancel),
      button));
  const dialog = h('dialog', { class: ['dialog', wide && 'wide', kind].filter(Boolean).join(' '), 'aria-labelledby': titleId }, form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!onSubmit) { dialog.close(); return; }
    problem.textContent = '';
    button.disabled = true;
    try {
      if ((await onSubmit()) !== false) dialog.close();
    } catch (error) { problem.textContent = error.message; }
    if (button.isConnected) button.disabled = false;
  });
  dialog.addEventListener('close', () => { dialog.remove(); onClose?.(); });
  document.body.append(dialog);
  dialog.showModal();
  return { element: dialog, problem, close: () => dialog.close() };
}
