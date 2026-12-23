// The agent's groups: every conversation with a client's domain or address, found by itself (src/mail/groups.js).
// The New/Edit/Delete dialogs. The sidebar list is drawn in app.js, like the tags.
import { h, api } from './util.js';
import { icon, openDialog } from './ui.js';
import { t } from './i18n.js';
import { supportMode } from './settings.js';
import { colorPicker } from './tags.js';

/** As typed, written the way the server keeps it: 'ABC.com' → '@abc.com'. The server checks it properly on Save. */
const tidy = (text) => {
  const value = text.trim().toLowerCase();
  return !value || value.includes('@') ? value : `@${value}`;
};

/** New group or edit one: a name and its members. Resolves with the saved group, or null. */
export function editGroup({ group = null } = {}) {
  return new Promise((resolve) => {
    let saved = null;
    const members = [...(group?.members ?? [])];
    const name = h('input', { id: 'group-name', type: 'text', maxlength: '40', autocomplete: 'off', spellcheck: 'false', value: group?.name ?? '', placeholder: t('e.g. @abc.com or ABC Company') });
    const entry = h('input', { id: 'group-member', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: t('@abc.com or john@abc.com'), 'aria-describedby': 'group-member-hint' });
    const chips = h('ul', { class: 'member-list', 'aria-label': t('Members') });
    // The group's own filter, by who wrote last and however old. It never changes the 5 categories.
    const box = (id, checked, label, hint) => {
      const input = h('input', { type: 'checkbox', id, checked: Boolean(checked), 'aria-describedby': `${id}-hint` });
      return { input, element: [h('label', { class: 'check-line', for: id }, input, label), h('p', { class: 'hint', id: `${id}-hint` }, hint)] };
    };
    const awaiting = box('group-awaiting', group?.filter?.awaiting, t('Waiting for Respond'), t('The client wrote last and is waiting for your reply.'));
    const answered = box('group-answered', group?.filter?.answered, t('Responded'), t('You or a colleague wrote last, however long ago.'));

    const colours = colorPicker(group?.color ?? 'gray');

    const draw = () => chips.replaceChildren(...(members.length ? members.map((m) => h('li', { class: 'chip member' },
      h('span', { class: 'chip-name' }, m),
      h('button', { type: 'button', class: 'chip-remove', title: t('Remove'), 'aria-label': t('Remove {name}', { name: m }), onclick: () => { members.splice(members.indexOf(m), 1); draw(); entry.focus(); } }, icon('close'))))
      : [h('li', { class: 'hint' }, t('No members yet. Add a domain or an address below.'))]));
    /** Adds what is typed. A new group without a name is named after its first member. */
    const add = () => {
      const member = tidy(entry.value);
      if (!member) return false;
      if (!members.includes(member)) members.push(member);
      if (!name.value.trim()) name.value = member;
      entry.value = '';
      draw();
      return true;
    };
    entry.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault(); // Enter adds the member; Save saves the group
      add();
    });

    openDialog({
      title: group ? t('Edit group') : t('New group'),
      submit: group ? t('Save') : t('Create group'),
      body: [
        h('label', { for: 'group-member' }, t('Domains and addresses')),
        chips,
        h('div', { class: 'member-add' }, entry, h('button', { type: 'button', onclick: () => { add(); entry.focus(); } }, icon('plus'), t('Add'))),
        h('p', { class: 'hint member-hint', id: 'group-member-hint' }, t('@abc.com for everyone at abc.com, or one address such as john@smith.com. Every conversation with mail from one of them shows in the group by itself.')),
        h('label', { for: 'group-name' }, t('Name')), name,
        colours.element,
        supportMode() && h('fieldset', { class: 'group-filter' }, h('legend', {}, t('Filter')), ...awaiting.element, ...answered.element,
          h('p', { class: 'hint' }, t('Tick one to show only those in this group, however old. Leave both unticked to show every conversation. The 5 categories are not affected.'))),
      ],
      async onSubmit() {
        add(); // what is still in the field counts too
        const body = { name: name.value, color: colours.value(), members, filter: { awaiting: awaiting.input.checked, answered: answered.input.checked } };
        saved = group ? await api('PATCH', `groups/${group.id}`, body) : await api('POST', 'groups', body);
      },
      onClose: () => resolve(saved),
    });
    draw();
    (group ? name : entry).focus();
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
