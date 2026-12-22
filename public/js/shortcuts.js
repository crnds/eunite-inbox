// Keyboard shortcuts and their cheat sheet.
import { h, MOD } from './util.js';
import { openDialog } from './ui.js';
import { t } from './i18n.js';
import { supportMode } from './settings.js';

/** Keys and what they do; the words are translated when shown. */
export const SHORTCUTS = [
  ['j / k', 'Open the next / previous conversation'],
  ['↑ ↓', 'Move through the list (when the list has focus)'],
  ['x', 'Select the open conversation, for batch actions'],
  ['e', 'Mark done (the selected conversations, or the open one)'],
  ['u', 'Mark unread, and return to the list'],
  ['r', 'Reply'],
  ['a', 'Reply all'],
  ['f', 'Forward'],
  ['c', 'Compose mail'],
  ['/', 'Search'],
  [`${MOD} + Enter`, 'Send the mail you are writing'],
  ['Tab', 'Indent in the mail you are writing (Shift + Tab: back; Esc, then Tab: leave the box)'],
  ['?', 'Show this list'],
];

export function showShortcuts() {
  openDialog({
    title: t('Keyboard shortcuts'), cancel: t('Close'),
    body: [h('p', { class: 'hint' }, t('They work when you are not typing in a field.')),
      h('dl', { class: 'shortcuts' }, SHORTCUTS.filter(([keys]) => keys !== 'e' || supportMode()).flatMap(([keys, what]) => [h('dt', {}, keys.split(' / ').map((k) => h('kbd', {}, k))), h('dd', {}, t(what, { mod: MOD }))]))],
  });
}

/** `actions` maps a key to a function. Keys are ignored while typing, in dialogs and in menus. */
export function installShortcuts(actions, active) {
  document.addEventListener('keydown', (e) => {
    if (!active() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (document.querySelector('dialog[open], .popover')) return;
    const run = actions[e.key];
    if (run && run(e) !== false) e.preventDefault();
  });
}
