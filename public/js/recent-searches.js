// Search suggestions: the last five searches, and people while typing, under the search box while it has focus.
// Recent searches are kept on this computer only,
// per account (localStorage), never sent anywhere. Typing narrows the list to those that contain the text.
import { h } from './util.js';
import { icon } from './ui.js';
import { t } from './i18n.js';

const KEEP = 5;
const keyFor = (account) => `eunite-inbox-recent-searches:${String(account ?? '').toLowerCase()}`;

function load(account) {
  try {
    const list = JSON.parse(localStorage.getItem(keyFor(account)) ?? '[]');
    return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q.trim()).slice(0, KEEP) : [];
  } catch { return []; }
}
function save(account, list) {
  try { localStorage.setItem(keyFor(account), JSON.stringify(list.slice(0, KEEP))); } catch { /* private mode: not remembered */ }
}

/** Puts a search at the top of the account's recent searches (once, newest first, five at most). */
export function rememberSearch(account, query) {
  const text = String(query ?? '').trim();
  if (text.length < 2) return;
  save(account, [text, ...load(account).filter((q) => q.toLowerCase() !== text.toLowerCase())]);
}

/**
 * Adds the suggestions list under the search box: the recent searches, and while typing (2 letters or more) the people
 * whose name or address holds the text, from mail already in the app (`people(text)`). Choosing a person searches their
 * mail (from:address). `search(text)` runs a search. The box's form must be position: relative.
 * Arrow keys move through the list, Enter runs the chosen one, Delete removes a recent search, Escape closes it.
 */
export function recentSearches(input, account, search, people = async () => []) {
  const box = h('ul', { class: 'suggest recent-searches', id: 'recent-searches', role: 'listbox', hidden: true, 'aria-label': t('Search suggestions') });
  input.after(box);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', box.id);
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-autocomplete', 'list');
  let items = []; // { query } for a recent search, { person } for a person
  let found = []; // people for what is typed now
  let active = -1; // nothing chosen until an arrow key: Enter then searches for what was typed
  let ticket = 0;
  let timer = 0;

  const close = () => { ++ticket; clearTimeout(timer); items = []; found = []; active = -1; box.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const option = (item, i, content) => h('li', {
    role: 'option', id: `recent-search-${i}`, 'aria-selected': String(i === active),
    onmousedown: (e) => { e.preventDefault(); if (!e.target.closest('.recent-remove')) pick(item); },
  }, content);
  const draw = () => {
    const rows = [];
    items.forEach((item, i) => {
      if (item.person && (i === 0 || !items[i - 1].person)) rows.push(h('li', { class: 'suggest-head', role: 'presentation' }, t('People')));
      if (item.query !== undefined) {
        rows.push(option(item, i, [icon('waiting'), h('span', { class: 'recent-text' }, item.query),
          h('button', { type: 'button', class: 'icon-button small recent-remove', tabindex: '-1', title: t('Remove'), 'aria-label': t('Remove “{query}” from recent searches', { query: item.query }),
            onclick: () => remove(item.query) }, icon('close'))]));
      } else {
        rows.push(option(item, i, [icon('group'), h('span', { class: 'recent-text' }, item.person.name && h('span', { class: 'suggest-name' }, item.person.name), ' ',
          h('span', { class: 'suggest-address' }, item.person.address)), h('span', { class: 'suggest-hint' }, t('Their mail'))]));
      }
    });
    box.replaceChildren(...rows);
    box.hidden = !items.length;
    input.setAttribute('aria-expanded', String(items.length > 0));
    if (active >= 0) input.setAttribute('aria-activedescendant', `recent-search-${active}`);
    else input.removeAttribute('aria-activedescendant');
  };
  function open() {
    const typed = input.value.trim().toLowerCase();
    const recent = load(account).filter((q) => !typed || (q.toLowerCase().includes(typed) && q.toLowerCase() !== typed)).map((query) => ({ query }));
    items = [...recent, ...found.map((person) => ({ person }))];
    active = Math.min(active, items.length - 1);
    draw();
  }
  /** People for what is typed: a plain word of 2 letters or more, not a filter like from: or a date. */
  function lookUp() {
    clearTimeout(timer);
    const typed = input.value.trim();
    const mine = ++ticket;
    found = [];
    if (typed.length < 2 || /\s|:/.test(typed)) return;
    timer = setTimeout(async () => {
      try {
        const matches = (await people(typed)).slice(0, 5);
        if (mine !== ticket || document.activeElement !== input) return;
        found = matches;
        open();
      } catch { /* no suggestions, the search still works */ }
    }, 150);
  }
  function remove(query) {
    save(account, load(account).filter((q) => q !== query));
    open();
  }
  function pick(item) {
    const query = item.person ? `from:${item.person.address}` : item.query;
    input.value = query;
    close();
    search(query);
  }

  input.addEventListener('focus', () => { open(); lookUp(); });
  input.addEventListener('input', () => { active = -1; lookUp(); open(); });
  input.addEventListener('keydown', (e) => {
    if (box.hidden) { if (e.key === 'ArrowDown') { open(); if (items.length) e.preventDefault(); } return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = active < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1) : (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      draw();
    } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(items[active]); }
    else if (e.key === 'Delete' && active >= 0 && items[active].query !== undefined) { e.preventDefault(); remove(items[active].query); }
    else if (e.key === 'Enter') close();
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  input.addEventListener('blur', close);
  input.form?.addEventListener('submit', close);
  return { close };
}
