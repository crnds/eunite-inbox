// The agent's own folders: a tree, only in this app. A conversation is in one folder at most.
// The dialogs, the picker and the tree's helpers. The sidebar tree is drawn in app.js, like the groups and tags.
// (The mail server's folders are something else: see /api/folders.)
import { h, api } from './util.js';
import { icon, openPopover, openDialog } from './ui.js';
import { t } from './i18n.js';
import { colorPicker } from './tags.js';

const MAX_DEPTH = 8; // the server checks it too (FOLDER_DEPTH in src/db.js)

/** The folders in tree order, each with its depth (1: the top level). `open` limits it to what is expanded. */
export function folderTree(folders, open = null, parent = null, depth = 1) {
  return folders.filter((f) => f.parent === parent).flatMap((f) => [
    { folder: f, depth, children: folders.some((c) => c.parent === f.id) },
    ...(!open || open.has(f.id) ? folderTree(folders, open, f.id, depth + 1) : []),
  ]);
}

/** The folder and those above it, from the top. */
export function folderPath(folders, id) {
  const folder = folders.find((f) => f.id === id);
  return folder ? [...folderPath(folders, folder.parent), folder] : [];
}

/** "Clients / ABC"; 0 or null, the root of the tree, holds what is not filed. */
export const folderTitle = (folders, id) => folderPath(folders, id).map((f) => f.name).join(' / ') || t('Unfiled');

/** Whether `id` may move under `parent` (null: Inbox): not into itself, not where it is, not too deep. */
export function canMove(folders, id, parent) {
  const folder = folders.find((f) => f.id === id);
  if (!folder || folder.parent === parent || folderPath(folders, parent).some((f) => f.id === id)) return false;
  const height = 1 + Math.max(0, ...folderTree(folders, null, id).map((x) => x.depth));
  return folderPath(folders, parent).length + height <= MAX_DEPTH;
}

/** The folder's icon in its colour; no folder is Inbox. */
export const folderIcon = (folder) => (folder ? h('span', { class: `icon icon-folder folder-tint tag-${folder.color}`, 'aria-hidden': 'true' }) : icon('inbox'));

export const indent = (element, depth) => { element.style.setProperty('--depth', depth); return element; };

/** New folder inside `parent` (null: under Inbox), or edit one's name and colour. Resolves with the saved folder, or null. */
export function editFolder({ folder = null, parent = null, folders = [] } = {}) {
  return new Promise((resolve) => {
    let saved = null;
    const input = h('input', { id: 'folder-name', type: 'text', maxlength: '40', autocomplete: 'off', spellcheck: 'false', value: folder?.name ?? '' });
    const colours = colorPicker(folder?.color ?? 'gray');
    openDialog({
      title: folder ? t('Edit folder') : t('New folder'),
      submit: folder ? t('Save') : t('Create folder'),
      body: [
        !folder && parent !== null && h('p', { class: 'hint' }, t('Inside {where}', { where: folderTitle(folders, parent) })),
        h('label', { for: 'folder-name' }, t('Name')), input,
        colours.element,
      ],
      async onSubmit() {
        const body = { name: input.value, color: colours.value() };
        saved = folder ? await api('PATCH', `user-folders/${folder.id}`, body) : await api('POST', 'user-folders', { ...body, parent });
      },
      onClose: () => resolve(saved),
    });
    input.focus();
    input.select();
  });
}

/** Where to move a folder. Resolves true when moved. */
export function moveFolderDialog(folder, folders) {
  return new Promise((resolve) => {
    let done = false;
    const places = [{ id: null, depth: 0, name: t('Top level') }, ...folderTree(folders).map((x) => ({ id: x.folder.id, depth: x.depth, name: x.folder.name, folder: x.folder }))]
      .filter((p) => canMove(folders, folder.id, p.id));
    const choices = places.map((p, i) => h('input', { type: 'radio', name: 'folder-place', value: String(p.id ?? 0), checked: i === 0 }));
    openDialog({
      title: t('Move the folder “{name}”', { name: folder.name }),
      submit: places.length ? t('Move') : null,
      cancel: places.length ? t('Cancel') : t('Close'),
      body: places.length
        ? h('ul', { class: 'folder-choices' }, places.map((p, i) => indent(h('li', {}, h('label', { class: 'check-line' }, choices[i], folderIcon(p.folder), p.name)), p.depth)))
        : h('p', {}, t('There is no other place to move it to.')),
      async onSubmit() {
        const chosen = Number(choices.find((c) => c.checked).value);
        await api('PATCH', `user-folders/${folder.id}`, { parent: chosen || null });
        done = true;
      },
      onClose: () => resolve(done),
    });
  });
}

/** Asks before deleting. Resolves true when the folder was deleted. */
export function deleteFolder(folder, folders) {
  return new Promise((resolve) => {
    let done = false;
    openDialog({
      title: t('Delete the folder “{name}”?', { name: folder.name }),
      body: h('p', {}, t('Folders inside it are deleted too. Their conversations move to {where}. No mail is deleted.', { where: folderTitle(folders, folder.parent) })),
      submit: t('Delete folder'),
      danger: true,
      async onSubmit() { await api('DELETE', `user-folders/${folder.id}`); done = true; },
      onClose: () => resolve(done),
    });
  });
}

/**
 * The picker under a button: Inbox and every folder, the current one marked.
 * @param o {folders, current: id|0|undefined, onPick(id|null), onCreate() => Promise<folder|null>}
 */
export function pickFolder(anchor, o) {
  let picker;
  const item = (folder, depth, id = folder?.id ?? null, name = folder?.name ?? t('Unfiled')) => indent(h('li', {}, h('button', {
    type: 'button', class: 'menu-item folder-choice', 'aria-current': (o.current === undefined ? null : (o.current ?? 0) === (id ?? 0) ? 'true' : null),
    onclick: () => { picker.close(); o.onPick(id); },
  }, folderIcon(folder), h('span', { class: 'chip-name' }, name))), depth);
  const create = h('button', { type: 'button', class: 'menu-item picker-create', onclick: async () => {
    picker.close();
    const folder = await o.onCreate();
    if (folder) o.onPick(folder.id);
  } }, icon('plus'), t('New folder'));
  picker = openPopover(anchor, h('div', { class: 'picker' }, h('p', { class: 'picker-title' }, t('Move to a folder')),
    h('ul', { class: 'picker-list' }, item(null, 0), folderTree(o.folders).map((x) => item(x.folder, x.depth - 1))),
    create), { label: t('Folders'), className: 'picker-popover' });
  (picker.element.querySelector('[aria-current]') ?? picker.element.querySelector('button'))?.focus();
  return picker;
}
