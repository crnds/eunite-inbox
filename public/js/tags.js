// The agent's own tags: chips, the picker on a conversation, and the New/Edit/Delete dialogs.
import { h, api } from './util.js';
import { icon, openPopover, openDialog } from './ui.js';
import { t } from './i18n.js';

/** Colour names, translated when shown. */
export const COLOR_NAMES = { gray: 'Gray', red: 'Red', orange: 'Orange', green: 'Green', teal: 'Teal', blue: 'Blue', purple: 'Purple', pink: 'Pink' };
const COLORS = Object.keys(COLOR_NAMES);

export const tagDot = (tag) => h('span', { class: `dot tag-${tag.color}`, 'aria-hidden': 'true' });

/** A tag on a row or on an open conversation. With onRemove it gets an × button. */
export function tagChip(tag, onRemove) {
  return h('span', { class: `chip tag-${tag.color}` }, tagDot(tag), h('span', { class: 'chip-name' }, tag.name),
    onRemove && h('button', { type: 'button', class: 'chip-remove', title: t('Remove tag'), 'aria-label': t('Remove tag {name}', { name: tag.name }), onclick: onRemove }, icon('close')));
}

/** The eight colours to choose from, for a tag or a group. */
export function colorPicker(selected) {
  const inputs = COLORS.map((c) => h('input', { type: 'radio', name: 'tag-color', value: c, checked: c === selected }));
  return {
    element: h('fieldset', { class: 'swatches' }, h('legend', {}, t('Colour')), COLORS.map((c, i) => h('label', { class: `swatch tag-${c}`, title: t(COLOR_NAMES[c]) },
      inputs[i], h('span', { class: 'sr' }, t(COLOR_NAMES[c]))))),
    value: () => inputs.find((input) => input.checked)?.value ?? selected,
  };
}

/** New tag (optionally with a name already typed) or edit an existing one. Resolves with the saved tag, or null. */
export function editTag({ tag = null, name = '', used = [] } = {}) {
  return new Promise((resolve) => {
    let saved = null;
    const fresh = ['blue', 'green', 'orange', 'purple', 'teal', 'pink', 'red', 'gray'].find((c) => !used.includes(c)) ?? 'blue';
    const colours = colorPicker(tag?.color ?? fresh);
    const input = h('input', { id: 'tag-name', type: 'text', maxlength: '40', autocomplete: 'off', spellcheck: 'false', value: tag?.name ?? name });
    const dialog = openDialog({
      title: tag ? t('Edit tag') : t('New tag'),
      submit: tag ? t('Save') : t('Create tag'),
      body: [
        h('label', { for: 'tag-name' }, t('Name')), input,
        colours.element,
      ],
      async onSubmit() {
        const color = colours.value();
        saved = tag ? await api('PATCH', `tags/${tag.id}`, { name: input.value, color }) : await api('POST', 'tags', { name: input.value, color });
      },
      onClose: () => resolve(saved),
    });
    input.focus();
    input.select();
  });
}

/** Asks before deleting. Resolves true when the tag was deleted. */
export function deleteTag(tag, count) {
  return new Promise((resolve) => {
    let done = false;
    openDialog({
      title: t('Delete the tag “{name}”?', { name: tag.name }),
      body: h('p', {}, count
        ? t('It is removed from {n} conversations. The conversations and their mail stay as they are.', { n: count })
        : t('No conversation has this tag. Mail is not affected.')),
      submit: t('Delete tag'),
      danger: true,
      async onSubmit() { await api('DELETE', `tags/${tag.id}`); done = true; },
      onClose: () => resolve(done),
    });
  });
}

/**
 * The picker on an open conversation: tick tags on and off, or type a new name to create one.
 * @param o {tags, selected:number[], onChange(ids) => Promise, onCreate(name) => Promise<tag|null>}
 */
export function pickTags(anchor, o) {
  const selected = new Set(o.selected);
  const filter = h('input', { type: 'search', placeholder: t('Find or create a tag'), 'aria-label': t('Find or create a tag'), autocomplete: 'off' });
  const list = h('ul', { class: 'picker-list' });
  const create = h('button', { type: 'button', class: 'menu-item picker-create' });
  const typed = () => filter.value.replace(/\s+/g, ' ').trim();

  function draw() {
    const q = typed().toLowerCase();
    const shown = o.tags.filter((tg) => tg.name.toLowerCase().includes(q));
    list.replaceChildren(...shown.map((tg) => h('li', {}, h('label', { class: 'menu-item picker-item' },
      h('input', { type: 'checkbox', checked: selected.has(tg.id), onchange: (e) => toggle(tg, e.target.checked) }), tagDot(tg), h('span', { class: 'chip-name' }, tg.name)))));
    if (!shown.length) list.append(h('li', { class: 'picker-empty' }, o.tags.length ? t('No tag has that name.') : t('You have no tags yet.')));
    create.hidden = o.tags.some((tg) => tg.name.toLowerCase() === q);
    create.replaceChildren(icon('plus'), q ? t('Create “{name}”', { name: typed() }) : t('Create a new tag'));
  }

  async function toggle(tag, on) {
    if (on) selected.add(tag.id); else selected.delete(tag.id);
    try { await o.onChange([...selected]); } catch { if (on) selected.delete(tag.id); else selected.add(tag.id); draw(); }
  }

  create.addEventListener('click', async () => {
    const name = typed();
    picker.close();
    const tag = await o.onCreate(name);
    if (tag) { selected.add(tag.id); await o.onChange([...selected]); }
  });
  filter.addEventListener('input', draw);
  filter.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const q = typed().toLowerCase();
    const exact = o.tags.find((tg) => tg.name.toLowerCase() === q);
    if (exact) toggle(exact, !selected.has(exact.id)).then(draw);
    else if (q) create.click();
  });

  draw();
  const picker = openPopover(anchor, h('div', { class: 'picker' }, h('p', { class: 'picker-title' }, t('Tag this conversation')), filter, list, create), { label: t('Tags'), className: 'picker-popover' });
  filter.focus();
  return picker;
}
