// Saved replies: the agent's own texts for answers they write again and again. Kept in the app, per account.
import { h, api, toast } from './util.js';
import { icon, openDialog, openPopover } from './ui.js';
import { t } from './i18n.js';

let cache = null;
const loadReplies = () => { cache ??= api('GET', 'replies').then((r) => r.items, (e) => { cache = null; throw e; }); return cache; };
const forget = () => { cache = null; };

/** New or changed reply. Resolves with the saved reply, or null when cancelled. */
function editReply(reply = null, text = '') {
  return new Promise((resolve) => {
    let saved = null;
    const name = h('input', { id: 'reply-name', type: 'text', maxlength: '80', autocomplete: 'off', value: reply?.name ?? '' });
    const body = h('textarea', { id: 'reply-body', rows: 8, maxlength: '5000', 'aria-label': t('Text of the saved reply') });
    body.value = reply?.body ?? text;
    const dialog = openDialog({
      title: reply ? t('Edit saved reply') : t('New saved reply'),
      submit: t('Save'),
      body: [h('label', { for: 'reply-name' }, t('Name')), name, h('label', { for: 'reply-body' }, t('Text')), body],
      async onSubmit() {
        if (!body.value.trim()) throw new Error(t('Write the text of the reply.'));
        const fields = { name: name.value, body: body.value };
        saved = reply ? await api('PUT', `replies/${reply.id}`, fields) : await api('POST', 'replies', fields);
        forget();
      },
      onClose: () => resolve(saved),
    });
    name.focus();
    return dialog;
  });
}

/** The list of saved replies with New, Edit and Delete. */
export async function manageReplies() {
  const list = h('ul', { class: 'reply-list' });
  async function draw() {
    let items;
    try { items = await loadReplies(); } catch (error) { list.replaceChildren(h('li', { class: 'problem' }, error.message)); return; }
    list.replaceChildren(...(items.length ? items.map((r) => h('li', {},
      h('span', { class: 'reply-name' }, r.name, h('small', {}, r.body.replace(/\s+/g, ' ').slice(0, 70))),
      h('button', { type: 'button', class: 'link', 'aria-label': t('Edit {name}', { name: r.name }), onclick: async () => { if (await editReply(r)) draw(); } }, t('Edit')),
      h('button', { type: 'button', class: 'link danger-link', 'aria-label': t('Delete {name}', { name: r.name }), onclick: async () => {
        try { await api('DELETE', `replies/${r.id}`); forget(); draw(); } catch (error) { toast(error.message); }
      } }, t('Delete')))) : [h('li', { class: 'hint' }, t('No saved replies yet.'))]));
  }
  openDialog({
    title: t('Saved replies'), cancel: t('Close'), wide: true,
    body: [h('p', { class: 'hint' }, t('Texts for answers you write often. In a mail, choose Saved replies to put one in.')),
      list, h('button', { type: 'button', onclick: async () => { if (await editReply()) draw(); } }, icon('plus'), t('New saved reply'))],
  });
  draw();
}

/** The menu under the composer's Saved replies button. */
export async function repliesMenu(anchor, { insert, currentText }) {
  let items = [];
  try { items = await loadReplies(); } catch (error) { toast(error.message); return; }
  let popover;
  const entry = (label, run, extra = '') => h('button', { type: 'button', class: `menu-item ${extra}`, onclick: () => { popover.close(); run(); } }, label);
  popover = openPopover(anchor, h('div', { class: 'menu replies-menu' },
    ...(items.length ? items.map((r) => entry(r.name, () => insert(r.body))) : [h('p', { class: 'picker-empty' }, t('No saved replies yet.'))]),
    entry(t('Save this message as a reply…'), async () => { if (await editReply(null, currentText())) toast(t('Saved reply added')); }, 'picker-create'),
    entry(t('Manage saved replies…'), manageReplies)), { label: t('Saved replies'), className: 'menu-popover' });
  popover.element.querySelector('button')?.focus();
}
