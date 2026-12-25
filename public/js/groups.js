// The agent's groups: every conversation with a client's domain or address, or with a keyword, found by itself (src/mail/groups.js).
// The New/Edit/Delete dialogs. The sidebar list is drawn in app.js, like the tags.
import { h, api } from './util.js';
import { icon, openDialog } from './ui.js';
import { t } from './i18n.js';
import { supportMode } from './settings.js';
import { colorPicker } from './tags.js';
import { readMembers, MAX_MEMBERS } from './members.js';
import { readKeywords, keywordKey, MAX_KEYWORDS, KEYWORD_MIN, KEYWORD_MAX } from './keywords.js';

/** What differs between the two lists of a group. read: the entries in a text. holds: what one entry says while finding. */
const MEMBERS = () => ({
  id: 'group-member', max: MAX_MEMBERS, key: (m) => m,
  read: (text) => { const { members, wrong } = readMembers(text); return { items: members, wrong }; },
  wanted: (typed) => (/[\s,;]/.test(typed) ? '' : typed),
  unsure: (added) => added.startsWith('@'), // "abc.com" may look for people from there, and a whole domain is too much to add by mistake
  isList: (text) => /[\s,;]/.test(text),
  label: t('Domains and addresses'), list: t('Members'), placeholder: t('Add or find: @abc.com, john@abc.com'),
  none: t('No members yet. Add a domain or an address above.'), noMatch: t('No member matches.'),
  count: (n) => t('{n} members', { n }), added: (n) => t('Added {n} members.', { n }), wrong: (list) => t('Not a domain or an address: {list}', { list }),
  incomplete: (text) => t('“{text}” is not complete. Write a domain like @abc.com or an address like john@abc.com.', { text }),
  tooMany: (max, total) => t('A group can have up to {max} domains and addresses. With these it would have {total}.', { max, total }),
  hint: t('@abc.com for everyone at abc.com, or one address such as john@smith.com. You can paste a whole list at once.'),
});
const KEYWORDS = () => ({
  id: 'group-keyword', max: MAX_KEYWORDS, key: keywordKey,
  read: (text) => { const { keywords, wrong } = readKeywords(text); return { items: keywords, wrong }; },
  wanted: (typed) => (/[,;]/.test(typed) ? '' : typed),
  unsure: () => true,
  isList: (text) => /[\r\n,;]/.test(text),
  label: t('Keywords'), list: t('Keywords'), placeholder: t('Add or find: invoice, pay stub'),
  none: t('No keywords. Add a word or a phrase above.'), noMatch: t('No keyword matches.'),
  count: (n) => t('{n} keywords', { n }), added: (n) => t('Added {n} keywords.', { n }), wrong: (list) => t('Too short or too long for a keyword: {list}', { list }),
  incomplete: () => t('A keyword needs {min} to {max} characters, with a letter or a number.', { min: KEYWORD_MIN, max: KEYWORD_MAX }),
  tooMany: (max, total) => t('A group can have up to {max} keywords. With these it would have {total}.', { max, total }),
  hint: t('Words or phrases to look for in the subject, the mail text and the names of attached files. One of them is enough. Only whole words count; Thai words are found anywhere in the text. They are marked when you read a mail of this group.'),
});

/**
 * The members or the keywords of a group, made for hundreds of them: one field that adds and finds, and a list that scrolls by itself.
 * Added ones stand at the top until the group is saved. `onAdd` gets the first one added, `onChange` every new list.
 */
function entryList(words, start, { onAdd, onChange }) {
  let members = [...start];
  const { key } = words;
  const rows = new Map(); // the key of an entry → its row; typing only hides rows, so 1,000 of them stay quick
  const entry = h('input', { id: words.id, type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: words.placeholder, 'aria-describedby': `${words.id}-hint` });
  const count = h('span', { class: 'member-count', role: 'status' });
  const message = h('p', { class: 'member-message', role: 'status' });
  const nothing = h('li', { class: 'hint member-none' });
  const list = h('ul', { class: 'member-list', 'aria-label': words.list });

  const shown = () => members.filter((m) => !rows.get(key(m)).hidden);
  const removeButton = (m) => rows.get(key(m)).querySelector('button');
  /** One × at a time takes part in Tab; the arrow keys go to the others. Otherwise Name would be 500 Tabs away. */
  const current = (m) => {
    for (const el of list.querySelectorAll('button[tabindex="0"]')) el.setAttribute('tabindex', '-1');
    if (m) removeButton(m).setAttribute('tabindex', '0');
  };
  const say = (text = '', bad = false) => { message.textContent = text; message.classList.toggle('problem', bad); };

  /** Shows the members with the typed text in them; a whole list in the field finds nothing and hides nothing. */
  const find = () => {
    const typed = entry.value.trim().toLowerCase();
    const wanted = words.wanted(typed);
    if (!wanted) list.style.removeProperty('min-height');
    else if (!list.style.minHeight) list.style.minHeight = `${list.offsetHeight}px`; // the dialog keeps its height while finding
    for (const [m, row] of rows) row.hidden = !m.includes(wanted);
    const found = shown();
    count.textContent = wanted && members.length ? t('{found} of {total}', { found: found.length, total: members.length }) : words.count(members.length);
    nothing.hidden = found.length > 0;
    if (!found.length) {
      nothing.textContent = !wanted ? words.none
        : words.read(wanted).items.length ? t('Not in this group yet. Press Enter to add it.') : words.noMatch;
    }
    current(found[0]);
    return wanted ? found : [];
  };

  const remove = (m) => {
    const before = shown();
    const at = before.indexOf(m);
    members = members.filter((other) => other !== m);
    rows.get(key(m)).remove();
    rows.delete(key(m));
    find();
    onChange(members);
    say();
    const next = before[at + 1] ?? before[at - 1];
    if (!next) { entry.focus(); return; }
    current(next);
    removeButton(next).focus({ preventScroll: true });
    rows.get(key(next)).scrollIntoView({ block: 'nearest' });
  };
  const row = (m, fresh) => h('li', { class: fresh ? 'member fresh' : 'member' },
    h('span', { class: 'chip-name', title: m }, m),
    h('button', { type: 'button', class: 'chip-remove', tabindex: '-1', title: t('Remove'), 'aria-label': t('Remove {name}', { name: m }), onclick: () => remove(m) }, icon('close')));

  /** Adds everything in the text that can be in the list, and says what happened. False when something is left to correct. */
  const add = (text) => {
    const read = words.read(text);
    if (!read.items.length && !read.wrong.length) return true;
    const added = read.items.filter((m) => !rows.has(key(m)));
    const known = read.items.length - added.length;
    if (members.length + added.length > words.max) {
      say(words.tooMany(words.max.toLocaleString('en'), (members.length + added.length).toLocaleString('en')), true);
      return false;
    }
    if (read.wrong.length === 1 && !read.items.length) {
      say(words.incomplete(read.wrong[0]), true);
      return false;
    }
    members = [...added, ...members];
    const made = added.map((m) => { const el = row(m, true); rows.set(key(m), el); return el; });
    list.prepend(...made);
    if (added.length) { onAdd(added[0]); onChange(members); }
    entry.value = '';
    find();
    list.scrollTop = 0;
    say([
      added.length === 1 ? t('Added {name}.', { name: added[0] }) : added.length > 1 && words.added(added.length),
      known === 1 && !added.length ? t('{name} is already in this group.', { name: read.items[0] }) : known > 0 && t('{n} were already in this group.', { n: known }),
      read.wrong.length > 0 && words.wrong(read.wrong.slice(0, 5).join(', ') + (read.wrong.length > 5 ? '…' : '')),
    ].filter(Boolean).join(' '), read.wrong.length > 0);
    return true;
  };
  /** Enter and Add. A search is not a mistake: with rows still showing, half an address says nothing. */
  const addTyped = () => { if (words.read(entry.value).items.length || !find().length) add(entry.value); entry.focus(); };

  entry.addEventListener('input', () => { say(); find(); });
  entry.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); addTyped(); } // Enter adds the member; Save saves the group
    else if (event.key === 'Escape' && entry.value) { event.preventDefault(); entry.value = ''; say(); find(); } // the next one closes the dialog
  });
  // A field of one line would glue the lines of a pasted list together.
  entry.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!words.isList(text.trim())) return;
    event.preventDefault();
    add(text);
  });
  list.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step || !event.target.matches('.chip-remove')) return;
    event.preventDefault();
    const all = shown();
    const next = all[all.findIndex((m) => removeButton(m) === event.target) + step];
    if (next) { current(next); removeButton(next).focus(); }
  });

  for (const m of members) rows.set(key(m), row(m, false));
  list.append(...rows.values(), nothing);
  find();
  return {
    items: () => members,
    /**
     * Before saving: a complete new entry still in the field counts, and a search is left alone. What may be either (`unsure`),
     * the agent says. False: do not save yet.
     */
    finish() {
      const typed = entry.value.trim();
      if (!typed) return true;
      const read = words.read(typed);
      const added = read.items.filter((m) => !rows.has(key(m)));
      const found = find().length > 0;
      if (found && !added.length) return true;
      if (found && words.unsure(added[0])) say(t('“{text}” is still in the field. Press Add to put it in the group, or clear the field.', { text: typed }), true);
      else if (add(typed) && !read.wrong.length) return true;
      entry.focus();
      return false;
    },
    element: [
      h('div', { class: 'member-head' }, h('label', { for: words.id }, words.label), count),
      h('div', { class: 'member-add' }, entry, h('button', { type: 'button', onclick: addTyped }, icon('plus'), t('Add'))),
      message,
      list,
      h('p', { class: 'hint member-hint', id: `${words.id}-hint` }, words.hint),
    ],
  };
}

/** New group or edit one: a name, its members and its keywords. Resolves with the saved group, or null. */
export function editGroup({ group = null } = {}) {
  return new Promise((resolve) => {
    let saved = null;
    const name = h('input', { id: 'group-name', type: 'text', maxlength: '40', autocomplete: 'off', spellcheck: 'false', value: group?.name ?? '', placeholder: t('e.g. @abc.com or ABC Company') });
    const onAdd = (first) => { if (!name.value.trim()) name.value = first.slice(0, 40); }; // a new group is named after its first member or keyword
    // Only a group with both has something to choose.
    const onChange = () => { choice.hidden = !members.items().length || !keywords.items().length; };
    const members = entryList(MEMBERS(), group?.members ?? [], { onAdd, onChange });
    const keywords = entryList(KEYWORDS(), group?.keywords ?? [], { onAdd, onChange });
    const either = h('input', { type: 'radio', name: 'group-match', id: 'group-either', checked: group?.match === 'either' });
    const both = h('input', { type: 'radio', name: 'group-match', id: 'group-both', checked: group?.match !== 'either' });
    const choice = h('fieldset', { class: 'group-filter group-match' }, h('legend', {}, t('Show a conversation when')),
      h('label', { class: 'check-line', for: 'group-both' }, both, t('It is from one of the addresses and has a keyword')),
      h('label', { class: 'check-line', for: 'group-either' }, either, t('It is from one of the addresses, or has a keyword from anyone')));
    onChange();
    // The group's own filter, by who wrote last and however old. It never changes the 5 categories.
    const box = (id, checked, label, hint) => {
      const input = h('input', { type: 'checkbox', id, checked: Boolean(checked), 'aria-describedby': `${id}-hint` });
      return { input, element: [h('label', { class: 'check-line', for: id }, input, label), h('p', { class: 'hint', id: `${id}-hint` }, hint)] };
    };
    const awaiting = box('group-awaiting', group?.filter?.awaiting, t('Waiting for Respond'), t('The client wrote last and is waiting for your reply.'));
    const answered = box('group-answered', group?.filter?.answered, t('Responded'), t('You or a colleague wrote last, however long ago.'));

    const colours = colorPicker(group?.color ?? 'gray');

    openDialog({
      title: group ? t('Edit group') : t('New group'),
      submit: group ? t('Save') : t('Create group'),
      wide: true,
      kind: 'group-dialog',
      body: [
        h('label', { for: 'group-name' }, t('Name')), name,
        ...members.element,
        ...keywords.element,
        choice,
        colours.element,
        supportMode() && h('fieldset', { class: 'group-filter' }, h('legend', {}, t('Filter')), ...awaiting.element, ...answered.element,
          h('p', { class: 'hint' }, t('Tick one to show only those in this group, however old. Leave both unticked to show every conversation. The 5 categories are not affected.'))),
      ],
      async onSubmit() {
        if (!members.finish() || !keywords.finish()) return false;
        const body = { name: name.value, color: colours.value(), members: members.items(), keywords: keywords.items(), match: either.checked ? 'either' : 'both', filter: { awaiting: awaiting.input.checked, answered: answered.input.checked } };
        saved = group ? await api('PATCH', `groups/${group.id}`, body) : await api('POST', 'groups', body);
        return true;
      },
      onClose: () => resolve(saved),
    });
    name.focus();
  });
}

/** Asks before deleting. Resolves true when the group was deleted. */
export function deleteGroup(group) {
  return new Promise((resolve) => {
    let done = false;
    openDialog({
      title: t('Delete the group “{name}”?', { name: group.name }),
      body: h('p', {}, t('Only the group goes. The conversations and their mail stay as they are.')),
      submit: t('Delete group'),
      danger: true,
      async onSubmit() { await api('DELETE', `groups/${group.id}`); done = true; },
      onClose: () => resolve(done),
    });
  });
}
