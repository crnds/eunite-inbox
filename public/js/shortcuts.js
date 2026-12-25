// Keyboard shortcuts and their cheat sheet.
import { h, MOD } from './util.js';
import { openDialog } from './ui.js';
import { t } from './i18n.js';
import { supportMode } from './settings.js';

/**
 * Keys and what they do; the words are translated when shown. All are for the left hand alone: index finger on F,
 * thumb on the space bar (so ⌘/Ctrl). The arrows and Enter still work as they do on any page.
 */
export const SHORTCUTS = [
  ['d / e', 'Open the next / previous conversation'],
  ['x', 'Select the open conversation, for batch actions'],
  ['g', 'Mark done (the selected conversations, or the open one)'],
  ['w', 'Mark unread, and return to the list'],
  ['r', 'Reply'],
  ['a', 'Reply all'],
  ['f', 'Forward (the selected conversations, or the open mail)'],
  ['c', 'Compose mail'],
  ['v', 'Move to a folder (the selected conversations, or the open one)'],
  ['s', 'Search'],
  [`${MOD} + S`, 'Send the mail you are writing'],
  ['Tab', 'Indent in the mail you are writing (Shift + Tab: back; Esc, then Tab: leave the box)'],
  ['q', 'Show this list'],
];

export function showShortcuts() {
  openDialog({
    title: t('Keyboard shortcuts'), cancel: t('Close'),
    body: [h('p', { class: 'hint' }, t('They work when you are not typing in a field.')),
      h('dl', { class: 'shortcuts' }, SHORTCUTS.filter(([keys]) => keys !== 'g' || supportMode()).flatMap(([keys, what]) => [h('dt', {}, keys.split(' / ').map((k) => h('kbd', {}, k))), h('dd', {}, t(what, { mod: MOD }))]))],
  });
}

/** `actions` maps a key to a function. Keys are ignored while typing, in dialogs and in menus; a preview beside the mail is no dialog in their way. */
export function installShortcuts(actions, active) {
  document.addEventListener('keydown', (e) => {
    if (!active() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (document.querySelector('dialog:modal, .popover:not([data-leaving])')) return;
    const run = actions[e.key];
    if (run && run(e) !== false) e.preventDefault();
  });
}
