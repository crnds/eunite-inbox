// The agent's groups: every conversation with a client's domain or address, found by itself (src/mail/groups.js).
// The New/Edit/Delete dialogs. The sidebar list is drawn in app.js, like the tags.
import { h, api } from './util.js';
import { icon, openDialog } from './ui.js';
import { t } from './i18n.js';
import { supportMode } from './settings.js';
import { colorPicker } from './tags.js';
import { readMembers, MAX_MEMBERS } from './members.js';

/**
 * The members of a group, made for hundreds of them: one field that adds and finds, and a list that scrolls by itself.
 * Added ones stand at the top until the group is saved. `onAdd` gets the first one added.
 */
function memberList(start, { onAdd }) {
  let members = [...start];
  const rows = new Map(); // member → its row; typing only hides rows, so 1,000 of them stay quick
  const entry = h('input', { id: 'group-member', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: t('Add or find: @abc.com, john@abc.com'), 'aria-describedby': 'group-member-hint' });
  const count = h('span', { class: 'member-count', role: 'status' });
  const message = h('p', { class: 'member-message', role: 'status' });
  const nothing = h('li', { class: 'hint member-none' });
  const list = h('ul', { class: 'member-list', 'aria-label': t('Members') });

  const shown = () => members.filter((m) => !rows.get(m).hidden);
  const removeButton = (m) => rows.get(m).querySelector('button');
  /** One × at a time takes part in Tab; the arrow keys go to the others. Otherwise Name would be 500 Tabs away. */
  const current = (m) => {
    for (const el of list.querySelectorAll('button[tabindex="0"]')) el.setAttribute('tabindex', '-1');
    if (m) removeButton(m).setAttribute('tabindex', '0');
  };
  const say = (text = '', bad = false) => { message.textContent = text; message.classList.toggle('problem', bad); };

  /** Shows the members with the typed text in them; a whole list in the field finds nothing and hides nothing. */
  const find = () => {
    const typed = entry.value.trim().toLowerCase();
    const wanted = /[\s,;]/.test(typed) ? '' : typed;
    if (!wanted) list.style.removeProperty('min-height');
    else if (!list.style.minHeight) list.style.minHeight = `${list.offsetHeight}px`; // the dialog keeps its height while finding
    for (const [m, row] of rows) row.hidden = !m.includes(wanted);
    const found = shown();
    count.textContent = wanted && members.length ? t('{found} of {total}', { found: found.length, total: members.length }) : t('{n} members', { n: members.length });
    nothing.hidden = found.length > 0;
    if (!found.length) {
      nothing.textContent = !wanted ? t('No members yet. Add a domain or an address above.')
        : readMembers(wanted).members.length ? t('Not in this group yet. Press Enter to add it.') : t('No member matches.');
    }
    current(found[0]);
    return wanted ? found : [];
  };

  const remove = (m) => {
    const before = shown();
    const at = before.indexOf(m);
    members = members.filter((other) => other !== m);
    rows.get(m).remove();
    rows.delete(m);
    find();
    say();
    const next = before[at + 1] ?? before[at - 1];
    if (!next) { entry.focus(); return; }
    current(next);
    removeButton(next).focus({ preventScroll: true });
    rows.get(next).scrollIntoView({ block: 'nearest' });
  };
  const row = (m, fresh) => h('li', { class: fresh ? 'member fresh' : 'member' },
    h('span', { class: 'chip-name', title: m }, m),
    h('button', { type: 'button', class: 'chip-remove', tabindex: '-1', title: t('Remove'), 'aria-label': t('Remove {name}', { name: m }), onclick: () => remove(m) }, icon('close')));

  /** Adds everything in the text that is a domain or an address, and says what happened. False when something is left to correct. */
  const add = (text) => {
    const read = readMembers(text);
    if (!read.members.length && !read.wrong.length) return true;
    const added = read.members.filter((m) => !rows.has(m));
    const known = read.members.length - added.length;
    if (members.length + added.length > MAX_MEMBERS) {
      say(t('A group can have up to {max} domains and addresses. With these it would have {total}.', { max: MAX_MEMBERS.toLocaleString('en'), total: (members.length + added.length).toLocaleString('en') }), true);
      return false;
    }
    if (read.wrong.length === 1 && !read.members.length) {
      say(t('“{text}” is not complete. Write a domain like @abc.com or an address like john@abc.com.', { text: read.wrong[0] }), true);
      return false;
    }
    members = [...added, ...members];
    const made = added.map((m) => { const el = row(m, true); rows.set(m, el); return el; });
    list.prepend(...made);
    if (added.length) onAdd(added[0]);
    entry.value = '';
    find();
    list.scrollTop = 0;
    say([
      added.length === 1 ? t('Added {name}.', { name: added[0] }) : added.length > 1 && t('Added {n} members.', { n: added.length }),
      known === 1 && !added.length ? t('{name} is already in this group.', { name: read.members[0] }) : known > 0 && t('{n} were already in this group.', { n: known }),
      read.wrong.length > 0 && t('Not a domain or an address: {list}', { list: read.wrong.slice(0, 5).join(', ') + (read.wrong.length > 5 ? '…' : '') }),
    ].filter(Boolean).join(' '), read.wrong.length > 0);
    return true;
  };
  /** Enter and Add. A search is not a mistake: with rows still showing, half an address says nothing. */
  const addTyped = () => { if (readMembers(entry.value).members.length || !find().length) add(entry.value); entry.focus(); };

  entry.addEventListener('input', () => { say(); find(); });
  entry.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); addTyped(); } // Enter adds the member; Save saves the group
    else if (event.key === 'Escape' && entry.value) { event.preventDefault(); entry.value = ''; say(); find(); } // the next one closes the dialog
  });
  // A field of one line would glue the lines of a pasted list together.
  entry.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!/[\s,;]/.test(text.trim())) return;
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

  for (const m of members) rows.set(m, row(m, false));
  list.append(...rows.values(), nothing);
  find();
  return {
    entry,
    members: () => members,
    /**
     * Before saving: a complete new member still in the field counts, and a search is left alone. "abc.com" with people from
     * abc.com in the list may be either, and a whole domain is too much to add by mistake: the agent says. False: do not save yet.
     */
    finish() {
      const typed = entry.value.trim();
      if (!typed) return true;
      const read = readMembers(typed);
      const added = read.members.filter((m) => !rows.has(m));
      const found = find().length > 0;
      if (found && !added.length) return true;
      if (found && added[0].startsWith('@')) say(t('“{text}” is still in the field. Press Add to put it in the group, or clear the field.', { text: typed }), true);
      else if (add(typed) && !read.wrong.length) return true;
      entry.focus();
      return false;
    },
    element: [
      h('div', { class: 'member-head' }, h('label', { for: 'group-member' }, t('Domains and addresses')), count),
      h('div', { class: 'member-add' }, entry, h('button', { type: 'button', onclick: addTyped }, icon('plus'), t('Add'))),
      message,
      list,
      h('p', { class: 'hint member-hint', id: 'group-member-hint' }, t('@abc.com for everyone at abc.com, or one address such as john@smith.com. You can paste a whole list at once. Every conversation with mail from one of them shows in the group by itself.')),
    ],
  };
}

/** New group or edit one: a name and its members. Resolves with the saved group, or null. */
export function editGroup({ group = null } = {}) {
  return new Promise((resolve) => {
    let saved = null;
    const name = h('input', { id: 'group-name', type: 'text', maxlength: '40', autocomplete: 'off', spellcheck: 'false', value: group?.name ?? '', placeholder: t('e.g. @abc.com or ABC Company') });
    const members = memberList(group?.members ?? [], { onAdd: (first) => { if (!name.value.trim()) name.value = first; } }); // a new group is named after its first member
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
        ...members.element,
        h('label', { for: 'group-name' }, t('Name')), name,
        colours.element,
        supportMode() && h('fieldset', { class: 'group-filter' }, h('legend', {}, t('Filter')), ...awaiting.element, ...answered.element,
          h('p', { class: 'hint' }, t('Tick one to show only those in this group, however old. Leave both unticked to show every conversation. The 5 categories are not affected.'))),
      ],
      async onSubmit() {
        if (!members.finish()) return false;
        const body = { name: name.value, color: colours.value(), members: members.members(), filter: { awaiting: awaiting.input.checked, answered: answered.input.checked } };
        saved = group ? await api('PATCH', `groups/${group.id}`, body) : await api('POST', 'groups', body);
        return true;
      },
      onClose: () => resolve(saved),
    });
    (group ? name : members.entry).focus();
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
