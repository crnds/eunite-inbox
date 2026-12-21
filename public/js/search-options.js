// Search options: a panel under the search box that writes the search for the agent, as the filters
// the search box itself understands (from: to: subject: date: in: group: tag: has:attachment is:unread). The server
// reads them (src/mail/query.js); here they are only read back to fill the panel from what is already in the box.
import { h } from './util.js';
import { openPopover } from './ui.js';
import { t } from './i18n.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const TOKENS = /(?:(\w+):)?(?:"([^"]*)"|(\S+))/g;
const SCOPES = ['in', 'group', 'tag']; // where to look: a category, a group, a tag

/** A value as the search box writes it: in quotes when it has a space. */
export const quoteValue = (value) => (/\s/.test(value) ? `"${value.replace(/"/g, '')}"` : value.replace(/"/g, ''));

/** The search box text as the panel's fields. Anything else stays in "Has the words", as typed. */
export function readQuery(text) {
  const fields = { words: [], from: '', to: '', subject: '', since: '', until: '', in: '', group: '', tag: '', attachment: false, unread: false };
  for (const [whole, key, quoted, plain] of String(text ?? '').matchAll(TOKENS)) {
    const value = quoted ?? plain ?? '';
    const name = key?.toLowerCase();
    const [since, until] = value.includes('..') ? value.split('..') : [value, value];
    if (['from', 'to', 'subject', ...SCOPES].includes(name)) fields[name] = value;
    else if (name === 'has' && /^attach/i.test(value)) fields.attachment = true;
    else if (name === 'is' && value.toLowerCase() === 'unread') fields.unread = true;
    else if (name === 'date' && (!since || ISO_DAY.test(since)) && (!until || ISO_DAY.test(until)) && (since || until)) Object.assign(fields, { since, until });
    else fields.words.push(whole);
  }
  return { ...fields, words: fields.words.join(' ') };
}

/** The panel's fields as search box text: the words, then the filters. */
export function writeQuery({ words = '', from = '', to = '', subject = '', since = '', until = '', attachment = false, unread = false, ...scope }) {
  if (since && until && since > until) [since, until] = [until, since];
  return [
    ...SCOPES.map((key) => scope[key]?.trim() && `${key}:${quoteValue(scope[key].trim())}`),
    words.trim(),
    from.trim() && `from:${quoteValue(from.trim())}`,
    to.trim() && `to:${quoteValue(to.trim())}`,
    subject.trim() && `subject:${quoteValue(subject.trim())}`,
    (since || until) && `date:${since === until ? since : `${since}..${until}`}`,
    attachment && 'has:attachment',
    unread && 'is:unread',
  ].filter(Boolean).join(' ');
}

/** Where a search looks, if it says: { in, group, tag } (only those it names), or null for all mail. */
export function scopeOf(text) {
  const { in: category, group, tag } = readQuery(text);
  return category || group || tag ? { in: category, group, tag } : null;
}

/** The same search in all mail: without in:, group: and tag:. */
export const withoutScope = (text) => [...String(text ?? '').matchAll(TOKENS)]
  .filter(([, key]) => !SCOPES.includes(key?.toLowerCase())).map(([whole]) => whole).join(' ');

/**
 * Opens the panel under `anchor` (lined up with `alignTo`, the search box), filled from `current`.
 * `lists`: { categories: [[key, label]], groups: [name], tags: [name] } for the menus. `search(text)` runs the search it writes.
 */
export function openSearchOptions(anchor, alignTo, current, lists, search) {
  const fields = readQuery(current);
  const field = (id, label, value, type = 'text') => {
    const input = h('input', { id: `search-${id}`, type, value, autocomplete: 'off', spellcheck: 'false' });
    return { input, element: h('div', { class: 'search-field' }, h('label', { for: input.id }, label), input) };
  };
  const menu = (id, label, value, options) => {
    // A value typed by hand that is not in the list (part of a name) is kept as a choice of its own.
    const known = options.some(([v]) => v.toLowerCase() === value.toLowerCase());
    const input = h('select', { id: `search-${id}` },
      [['', t('Any')], ...options, ...(value && !known ? [[value, value]] : [])].map(([v, text]) => h('option', { value: v, selected: v.toLowerCase() === value.toLowerCase() }, text)));
    return { input, element: h('div', { class: 'search-field' }, h('label', { for: input.id }, label), input) };
  };
  const box = (id, label, checked) => {
    const input = h('input', { type: 'checkbox', id: `search-${id}`, checked });
    return { input, element: h('label', { class: 'check-line', for: input.id }, input, label) };
  };
  const from = field('from', t('From'), fields.from);
  const to = field('to', t('To'), fields.to);
  const subject = field('subject', t('Subject'), fields.subject);
  const words = field('words', t('Has the words'), fields.words);
  const category = menu('in', t('Category'), fields.in, lists.categories);
  const group = menu('group', t('Group'), fields.group, lists.groups.map((name) => [name, name]));
  const tag = menu('tag', t('Tag'), fields.tag, lists.tags.map((name) => [name, name]));
  const since = field('since', t('From date'), fields.since, 'date');
  const until = field('until', t('To date'), fields.until, 'date');
  const attachment = box('attachment', t('Has attachment'), fields.attachment);
  const unread = box('unread', t('Unread only'), fields.unread);
  const all = [from, to, subject, words, category, group, tag, since, until];
  let panel;
  const form = h('form', { class: 'search-options', onsubmit: (event) => {
    event.preventDefault();
    const text = writeQuery({ words: words.input.value, from: from.input.value, to: to.input.value, subject: subject.input.value,
      in: category.input.value, group: group.input.value, tag: tag.input.value,
      since: since.input.value, until: until.input.value, attachment: attachment.input.checked, unread: unread.input.checked });
    panel.close();
    search(text);
  } },
  from.element, to.element, subject.element, words.element,
  h('div', { class: 'search-scope-fields' }, category.element, group.element, tag.element),
  h('fieldset', { class: 'search-dates' }, h('legend', {}, t('Date')), since.element, until.element),
  h('div', { class: 'search-checks' }, attachment.element, unread.element),
  h('div', { class: 'search-actions' },
    h('button', { type: 'button', onclick: () => { for (const f of all) f.input.value = ''; attachment.input.checked = false; unread.input.checked = false; from.input.focus(); } }, t('Clear')),
    h('button', { type: 'submit', class: 'primary' }, t('Search'))));
  panel = openPopover(anchor, form, { label: t('Search options'), className: 'search-options-popover' });
  const left = alignTo.getBoundingClientRect().left;
  panel.element.style.left = `${Math.max(8, Math.min(left, innerWidth - panel.element.offsetWidth - 8))}px`;
  from.input.focus();
  return panel;
}
