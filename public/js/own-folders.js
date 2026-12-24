// The agent's own folders in the sidebar: Unfiled, then the tree; one folder per conversation.

import { h, api, toast } from './util.js';
import { icon, openMenu } from './ui.js';
import { folderTree, folderTitle, folderPath, canMove, indent, folderIcon, editFolder, moveFolderDialog, deleteFolder, pickFolder } from './user-folders.js';
import { t } from './i18n.js';
import { app, selected, base, chosen } from './state.js';
import { go } from './navigation.js';
import { closeDrawer, putOrder, sidebarItems } from './sidebar.js';
import { drawList, DRAG_TYPE } from './list.js';
import { refresh } from './live.js';

// ---- the agent's folders in the sidebar: Unfiled, then the tree; one folder per conversation ----

const OPEN_FOLDERS = 'eunite-inbox-open-folders';
const FOLDER_TYPE = 'application/x-eunite-folder';
let movingFolder = null; // the id of the folder row being dragged
const openFolders = (() => { try { return new Set(JSON.parse(localStorage.getItem(OPEN_FOLDERS)) ?? []); } catch { return new Set(); } })();
const keepOpen = () => { try { localStorage.setItem(OPEN_FOLDERS, JSON.stringify([...openFolders])); } catch { /* not remembered */ } };

/** Expands the folders above this one, so the one being read shows in the tree. */
export function revealFolder(id) {
  const above = folderPath(app.userFolders, id).slice(0, -1).filter((f) => !openFolders.has(f.id));
  if (!above.length) return;
  for (const f of above) openFolders.add(f.id);
  keepOpen();
  drawUserFolders();
}

export async function loadUserFolders() {
  try { app.userFolders = await sidebarItems('user-folders'); } catch { return; }
  drawUserFolders();
  if (app.state.category === 'filed' && app.list.loaded) drawList(); // the heading is the folder's path
}

function drawUserFolders() {
  if (!app.ui) return;
  const listEl = app.ui.userFolderList;
  const focused = listEl.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  const row = (folder, depth, children) => {
    const id = folder?.id ?? 0;
    const name = folder?.name ?? t('Unfiled');
    const link = h('a', { href: `#/my-folder/${id}`, class: 'nav-item tag-item folder-row-item', title: folder ? folderTitle(app.userFolders, id) : t('Conversations in no folder'), 'data-focus': `link-${id}`, 'data-folder': String(id), onclick: closeDrawer, draggable: 'false' },
      folderIcon(folder), h('span', { class: 'nav-label' }, name), h('span', { class: 'count' }, app.list.folderCounts?.[id] || ''));
    if (app.state.category === 'filed' && app.state.filed === id) link.setAttribute('aria-current', 'page');
    const open = openFolders.has(id);
    const toggle = children && h('button', { type: 'button', class: 'folder-toggle', 'data-focus': `toggle-${id}`, 'aria-expanded': String(open), 'aria-label': t('Folders inside {name}', { name }),
      onclick: () => { if (open) openFolders.delete(id); else openFolders.add(id); keepOpen(); drawUserFolders(); } }, icon('chevron'));
    const more = folder && h('button', { type: 'button', class: 'icon-button small tag-more', 'data-focus': `more-${id}`, title: t('Options for {name}', { name }), 'aria-label': t('Options for folder {name}', { name }),
      onclick: (e) => openMenu(e.currentTarget, t('Folder {name}', { name }), [
        folderPath(app.userFolders, id).length < 8 && { label: t('New folder inside'), icon: 'plus', run: () => newFolder(id) },
        { label: t('Edit folder'), icon: 'edit', run: () => changeFolder(folder) },
        ...folderSteps(folder),
        { label: t('Move to…'), icon: 'folder', run: () => moveUserFolder(folder) },
        { label: t('Delete folder'), icon: 'trash', danger: true, run: () => removeFolder(folder) },
      ].filter(Boolean)) }, icon('more'));
    const li = indent(h('li', {}, toggle, link, more), depth);
    acceptIntoFolder(li, folder);
    if (folder) {
      li.draggable = true;
      li.addEventListener('dragstart', (e) => { movingFolder = id; e.dataTransfer.setData(FOLDER_TYPE, String(id)); e.dataTransfer.effectAllowed = 'move'; li.classList.add('is-moving'); });
      li.addEventListener('dragend', () => { movingFolder = null; li.classList.remove('is-moving'); for (const x of listEl.querySelectorAll('.drop-before, .drop-after')) x.classList.remove('drop-before', 'drop-after'); });
    }
    return li;
  };
  listEl.replaceChildren(row(null, 0, false), ...folderTree(app.userFolders, openFolders).map((x) => row(x.folder, x.depth - 1, x.children))); // top folders stand level with Unfiled, not inside it
  if (focused) listEl.querySelector(`[data-focus="${focused}"]`)?.focus();
}

const levelOf = (parent) => app.userFolders.filter((f) => f.parent === parent);

/** Puts a level's folders in this order, on screen at once and on the server. */
async function orderFolders(parent, level) {
  let at = 0;
  app.userFolders = app.userFolders.map((f) => (f.parent === parent ? level[at++] : f));
  drawUserFolders();
  try { await putOrder('user-folders/order', { parent, ids: level.map((f) => f.id) }); } catch (error) { toast(error.message); await loadUserFolders(); }
}

/** Move up / Move down among the folders of its level: the same as dragging, for keyboards. */
function folderSteps(folder) {
  const level = levelOf(folder.parent);
  const at = level.findIndex((f) => f.id === folder.id);
  const to = (i) => () => { const next = level.slice(); next.splice(i, 0, next.splice(at, 1)[0]); return orderFolders(folder.parent, next); };
  return [
    at > 0 && { label: t('Move up'), icon: 'up', run: to(at - 1) },
    at < level.length - 1 && { label: t('Move down'), icon: 'down', run: to(at + 1) },
  ].filter(Boolean);
}

/**
 * A folder row takes dragged conversations and dragged folders. A folder of the same level dropped on the top or
 * bottom edge is put before or after this one; dropped on the middle, or from another level, it moves inside.
 */
function acceptIntoFolder(li, folder) {
  const link = li.querySelector('a');
  const folderId = folder?.id ?? null;
  const clear = () => {
    link.classList.remove('drop-over');
    for (const x of app.ui.userFolderList.querySelectorAll('.drop-before, .drop-after')) x.classList.remove('drop-before', 'drop-after');
  };
  const kind = (e) => {
    if (app.dragged && e.dataTransfer.types.includes(DRAG_TYPE)) return 'inside';
    const moving = movingFolder && e.dataTransfer.types.includes(FOLDER_TYPE) && app.userFolders.find((f) => f.id === movingFolder);
    if (!moving || moving.id === folderId) return null;
    if (folder && moving.parent === folder.parent) {
      const box = li.getBoundingClientRect();
      const part = (e.clientY - box.top) / box.height;
      if (part < .3) return 'before';
      if (part > .7) return 'after';
    }
    return canMove(app.userFolders, moving.id, folderId) ? 'inside' : null;
  };
  // "After" an open folder is after everything inside it: the line goes under the last row of those.
  const lastInside = () => {
    let last = li;
    while (last.nextElementSibling && Number(last.nextElementSibling.style.getPropertyValue('--depth')) > Number(li.style.getPropertyValue('--depth'))) last = last.nextElementSibling;
    return last;
  };
  li.addEventListener('dragover', (e) => {
    const what = kind(e);
    clear();
    if (!what) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (what === 'inside') link.classList.add('drop-over'); else if (what === 'before') li.classList.add('drop-before'); else lastInside().classList.add('drop-after');
  });
  li.addEventListener('dragleave', (e) => { if (!li.contains(e.relatedTarget)) clear(); });
  li.addEventListener('drop', async (e) => {
    const what = kind(e);
    clear();
    if (!what) return;
    e.preventDefault();
    if (app.dragged) {
      const c = app.dragged;
      app.dragged = null;
      fileConversations(selected.has(c.id) ? chosen() : [c], folderId); // a ticked row takes the other ticked ones along
      return;
    }
    const moving = app.userFolders.find((f) => f.id === movingFolder);
    movingFolder = null;
    if (what !== 'inside') {
      const level = levelOf(folder.parent).filter((f) => f.id !== moving.id);
      level.splice(level.findIndex((f) => f.id === folder.id) + (what === 'after' ? 1 : 0), 0, moving);
      await orderFolders(folder.parent, level);
      return;
    }
    try { await api('PATCH', `user-folders/${moving.id}`, { parent: folderId }); } catch (error) { toast(error.message); }
    if (folderId) openFolders.add(folderId);
    keepOpen();
    await loadUserFolders();
  });
}

export async function newFolder(parent) {
  const folder = await editFolder({ parent, folders: app.userFolders });
  if (!folder) return null;
  if (parent) openFolders.add(parent);
  keepOpen();
  toast(t('Folder “{name}” created', { name: folder.name }));
  await loadUserFolders();
  return folder;
}

async function changeFolder(folder) {
  if (await editFolder({ folder, folders: app.userFolders })) await loadUserFolders();
}

async function moveUserFolder(folder) {
  if (!(await moveFolderDialog(folder, app.userFolders))) return;
  await loadUserFolders();
  revealFolder(folder.id);
}

async function removeFolder(folder) {
  const gone = app.state.category === 'filed' && folderPath(app.userFolders, app.state.filed).some((f) => f.id === folder.id);
  if (!(await deleteFolder(folder, app.userFolders))) return;
  toast(t('Folder “{name}” deleted', { name: folder.name }));
  await loadUserFolders();
  if (gone) go(`#/my-folder/${folder.parent ?? 0}`); else refresh();
}

/** Puts conversations in a folder (null: Inbox, i.e. not filed). Undo puts each back where it was. */
async function fileConversations(items, folderId) {
  const moved = items.filter((c) => (c.userFolder ?? null) !== folderId);
  if (!moved.length) return;
  const file = (ids, folder) => api('PUT', 'conversations/folder', { ids, folder });
  try { await file(moved.map((c) => c.id), folderId); } catch (error) { toast(error.message); return; }
  selected.clear();
  const undo = async () => {
    const before = new Map();
    for (const c of moved) before.set(c.userFolder ?? null, [...(before.get(c.userFolder ?? null) ?? []), c.id]);
    try { for (const [folder, ids] of before) await file(ids, folder); } catch (error) { toast(error.message); }
    refresh();
  };
  toast(t('{n} conversations moved to {where}', { n: moved.length, where: folderTitle(app.userFolders, folderId) }), { label: t('Undo'), run: undo });
  if (app.state.category === 'filed' && moved.some((c) => c.id === app.state.open?.id)) go(base());
  refresh();
}

/** The folder picker, for the open conversation or the ticked ones. */
export function chooseFolder(anchor, items) {
  const places = new Set(items.map((c) => c.userFolder ?? 0));
  pickFolder(anchor, {
    folders: app.userFolders,
    current: places.size === 1 ? [...places][0] : undefined,
    onPick: (id) => fileConversations(items, id),
    onCreate: () => newFolder(null),
  });
}
