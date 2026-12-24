// The sidebar: the drawer, counts, groups, tags and the mail server's folders. The agent's own folders are in own-folders.js.

import { h, api, toast } from './util.js';
import { CATEGORIES } from './labels.js';
import { icon, openMenu } from './ui.js';
import { editTag, deleteTag, pickTags } from './tags.js';
import { editGroup, deleteGroup } from './groups.js';
import { setNavCollapsed, appearance } from './settings.js';
import { t, lang } from './i18n.js';
import { notifyPref } from './notify.js';
import { app, SUPPORT, HOME, folderName } from './state.js';
import { go } from './navigation.js';
import { drawList } from './list.js';
import { refresh } from './live.js';

// ---- main screen ----

const wideScreen = () => matchMedia('(min-width: 1180px)').matches;
const phone = () => !matchMedia('(min-width: 900px)').matches;

/** Wide windows: full or icon-only sidebar, as the agent chose. Medium: icons, opening over the list. Phone: a drawer. */
export function updateNav() {
  if (!app.ui) return;
  const { classList } = app.ui.shell;
  if (wideScreen()) { drawerSlide?.cancel(); classList.remove('nav-open'); }
  const slim = wideScreen() ? classList.contains('nav-collapsed') : !phone() && !classList.contains('nav-open');
  classList.toggle('slim', slim);
  app.ui.menu.setAttribute('aria-expanded', String(wideScreen() ? !slim : classList.contains('nav-open')));
}

export function toggleNav() {
  if (wideScreen()) {
    const collapsed = !app.ui.shell.classList.contains('nav-collapsed');
    app.ui.shell.classList.toggle('nav-collapsed', collapsed);
    setNavCollapsed(collapsed);
    updateNav();
  } else if (drawerOpen()) closeDrawer();
  else {
    app.ui.shell.classList.add('nav-open');
    app.ui.shell.classList.remove('nav-closing');
    updateNav();
    slideDrawer(true);
  }
}
export const drawerOpen = () => !!app.ui?.shell.classList.contains('nav-open') && !app.ui.shell.classList.contains('nav-closing');
export function closeDrawer() {
  if (!drawerOpen()) return;
  if (slideDrawer(false)) { app.ui.shell.classList.add('nav-closing'); app.ui.menu.setAttribute('aria-expanded', 'false'); return; }
  app.ui.shell.classList.remove('nav-open');
  updateNav();
}

/**
 * Medium windows: the open sidebar slides out of the icon rail and back into it, and turns round from where it is when
 * the agent changes their mind. On a phone app.css does it. Returns false when nothing slides (reduced motion too).
 */
let drawerSlide = null;
function slideDrawer(open) {
  const { shell } = app.ui;
  if (phone() || matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const sidebar = shell.querySelector('.sidebar');
  const rail = '-12.5rem 0'; // the open width less the rail's: 17.5rem - 5rem
  const from = drawerSlide ? getComputedStyle(sidebar).translate : open ? rail : '0 0';
  drawerSlide?.cancel();
  const slide = sidebar.animate({ translate: [from, open ? '0 0' : rail] },
    { duration: open ? 360 : 260, easing: getComputedStyle(shell).getPropertyValue('--spring').trim() || 'ease-out' });
  drawerSlide = slide;
  slide.oncancel = () => { if (drawerSlide === slide) { drawerSlide = null; shell.classList.remove('nav-closing'); } }; // not when a new slide took over
  slide.onfinish = () => {
    drawerSlide = null;
    if (!open) { shell.classList.remove('nav-open', 'nav-closing'); updateNav(); }
  };
  return true;
}

// ---- groups in the sidebar: every conversation with a client's domain or address ----

// Groups, tags and folders the agent has just put in another order: an answer the server gave before it knew must not put the old one back.
let reordered = 0;
let savingOrder = Promise.resolve();
export function putOrder(path, body) {
  reordered += 1;
  const put = api('PUT', path, body);
  savingOrder = Promise.allSettled([savingOrder, put]);
  return put;
}
/** The items of a sidebar list, asked again when they were put in another order meanwhile. */
export async function sidebarItems(path) {
  for (;;) {
    await savingOrder;
    const asked = reordered;
    const { items } = await api('GET', path);
    if (asked === reordered) return items;
  }
}

export async function loadGroups() {
  try { app.groups = await sidebarItems('groups'); } catch { return; }
  drawGroups();
}

/** The number next to a group, as chosen in Settings: all its conversations, or those in New and Waiting. */
const groupCount = (id) => app.list.groupCounts?.[id]?.[SUPPORT ? appearance('groupCount') : 'all'] || '';

function drawGroups() {
  if (!app.ui) return;
  const focused = app.ui.groupList.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  app.ui.groupList.replaceChildren(...app.groups.map((g) => {
    const link = h('a', { href: `#/group/${g.id}`, class: 'nav-item tag-item group-item', title: [g.name, ...g.members].join('\n'), 'data-focus': `link-${g.id}`, onclick: closeDrawer },
      h('span', { class: `icon icon-group tag-${g.color}`, 'aria-hidden': 'true' }), h('span', { class: 'nav-label' }, g.name), h('span', { class: 'count' }, groupCount(g.id)));
    if (app.state.category === 'group' && app.state.group === g.id) link.setAttribute('aria-current', 'page');
    const more = h('button', { type: 'button', class: 'icon-button small tag-more', 'data-focus': `more-${g.id}`, title: t('Options for {name}', { name: g.name }), 'aria-label': t('Options for group {name}', { name: g.name }),
      onclick: (e) => openMenu(e.currentTarget, t('Group {name}', { name: g.name }), [
        { label: t('Edit group'), icon: 'edit', run: () => changeGroup(g) },
        ...moveItems(g, () => app.groups, (next) => { app.groups = next; drawGroups(); }, 'groups'),
        { label: t('Delete group'), icon: 'trash', danger: true, run: () => removeGroup(g) },
      ]) }, icon('more'));
    return h('li', { 'data-id': g.id }, link, more);
  }));
  reorderable(app.ui.groupList, 'group', () => app.groups, (next) => { app.groups = next; drawGroups(); }, 'groups');
  if (!app.groups.length) app.ui.groupList.append(h('li', { class: 'tag-empty nav-label' }, t('Add a client’s domain to see all their mail together.')));
  if (focused) app.ui.groupList.querySelector(`[data-focus="${focused}"]`)?.focus();
}

export async function newGroup() {
  const group = await editGroup();
  if (!group) return;
  toast(t('Group “{name}” created', { name: group.name }));
  await loadGroups();
  go(`#/group/${group.id}`);
}

async function changeGroup(group) {
  const saved = await editGroup({ group });
  if (!saved) return;
  await loadGroups();
  if (app.state.category === 'group' && app.state.group === saved.id) drawList(); // the heading
  refresh();
}

async function removeGroup(group) {
  if (!(await deleteGroup(group))) return;
  toast(t('Group “{name}” deleted', { name: group.name }));
  await loadGroups();
  if (app.state.category === 'group' && app.state.group === group.id) go(`#/${HOME}`); else refresh();
}

window.addEventListener('eunite-appearance', () => { if (app.ui) drawCounts(); });

// ---- tags in the sidebar ----

export async function loadTags() {
  try { app.tags = await sidebarItems('tags'); } catch { return; }
  drawTags();
}

function drawTags() {
  if (!app.ui) return;
  const focused = app.ui.tagList.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  app.ui.tagList.replaceChildren(...app.tags.map((tg) => {
    const count = app.list.tagCounts?.[tg.id];
    const link = h('a', { href: `#/tag/${tg.id}`, class: 'nav-item tag-item', title: tg.name, 'data-focus': `link-${tg.id}`, onclick: closeDrawer },
      h('span', { class: `icon icon-tag tag-${tg.color}`, 'aria-hidden': 'true' }), h('span', { class: 'nav-label' }, tg.name), h('span', { class: 'count' }, count || ''));
    if (app.state.category === 'tag' && app.state.tag === tg.id) link.setAttribute('aria-current', 'page');
    const more = h('button', { type: 'button', class: 'icon-button small tag-more', 'data-focus': `more-${tg.id}`, title: t('Options for {name}', { name: tg.name }), 'aria-label': t('Options for tag {name}', { name: tg.name }),
      onclick: (e) => openMenu(e.currentTarget, t('Tag {name}', { name: tg.name }), [
        { label: t('Edit tag'), icon: 'edit', run: () => changeTag(tg) },
        ...moveItems(tg, () => app.tags, (next) => { app.tags = next; drawTags(); }, 'tags'),
        { label: t('Delete tag'), icon: 'trash', danger: true, run: () => removeTag(tg) },
      ]) }, icon('more'));
    return h('li', { 'data-id': tg.id }, link, more);
  }));
  reorderable(app.ui.tagList, 'tag', () => app.tags, (next) => { app.tags = next; drawTags(); }, 'tags');
  if (!app.tags.length) app.ui.tagList.append(h('li', { class: 'tag-empty nav-label' }, t('Make tags to group conversations your way.')));
  if (focused) app.ui.tagList.querySelector(`[data-focus="${focused}"]`)?.focus();
}

export async function newTag(name = '') {
  const tag = await editTag({ name, used: app.tags.map((tg) => tg.color) });
  if (tag) { toast(t('Tag “{name}” created', { name: tag.name })); await loadTags(); }
  return tag;
}

async function changeTag(tag) {
  const saved = await editTag({ tag });
  if (saved) { await loadTags(); refresh(); }
}

async function removeTag(tag) {
  if (!(await deleteTag(tag, app.list.tagCounts?.[tag.id] ?? 0))) return;
  toast(t('Tag “{name}” deleted', { name: tag.name }));
  await loadTags();
  if (app.state.category === 'tag' && app.state.tag === tag.id) go(`#/${HOME}`); else refresh();
}

/** Sets a conversation's tags and redraws what shows them. */
export async function setTags(conversationId, ids) {
  try {
    await api('PUT', `conversations/${conversationId}/tags`, { tags: ids });
    await refresh();
  } catch (error) { toast(error.message); throw error; }
}

export function chooseTags(anchor, conversation) {
  pickTags(anchor, {
    tags: app.tags, selected: conversation.tags ?? [],
    onChange: (ids) => setTags(conversation.id, ids),
    onCreate: (name) => newTag(name),
  });
}

export function drawCounts() {
  for (const [key, { count }] of Object.entries(app.ui.links)) if (key !== 'scheduled') count.textContent = app.list.counts?.[key] || (key in CATEGORIES ? app.list.counts?.[key] ?? '' : '');
  // Clients waiting for us: the counts are white on a red circle, whenever there are any.
  if (SUPPORT) for (const key of ['new', 'waiting']) app.ui.links[key].count.classList.toggle('alert', app.list.counts?.[key] > 0);
  else app.ui.links.all.count.textContent = app.list.counts?.unread || ''; // a plain mail client: unread conversations
  for (const tg of app.tags) {
    const count = app.ui.tagList.querySelector(`a[href="#/tag/${tg.id}"] .count`);
    if (count) count.textContent = app.list.tagCounts?.[tg.id] || '';
  }
  for (const g of app.groups) {
    const count = app.ui.groupList.querySelector(`a[href="#/group/${g.id}"] .count`);
    if (count) count.textContent = groupCount(g.id);
  }
  for (const a of app.ui.userFolderList.querySelectorAll('a[data-folder]')) a.querySelector('.count').textContent = app.list.folderCounts?.[a.dataset.folder] || '';
  const waiting = SUPPORT ? (app.list.counts?.new ?? 0) + (app.list.counts?.waiting ?? 0) : app.list.counts?.unread ?? 0;
  document.title = waiting && notifyPref('badge') === 'on' ? `(${waiting}) eUnite Inbox` : 'eUnite Inbox';
}

// ---- folders on the mail server, below the categories ----

const FOLDERS_OPEN = 'eunite-inbox-more-folders';
export async function loadFolders() {
  try { app.folders = (await api('GET', 'folders')).items; app.foldersLoaded = true; } catch { return; }
  drawFolders();
  loadInboxTotal();
}

// The number of mails in the inbox, at the right of its row. Asked again after each fetch, at most every 2 seconds (a call too soon waits, never lost).
let inboxTotal = null;
let inboxAsked = 0;
const showInboxTotal = () => { for (const el of document.querySelectorAll('.inbox-total')) el.textContent = inboxTotal === null ? '' : inboxTotal.toLocaleString(lang()); };
let inboxLater = null;
export async function loadInboxTotal() {
  if (!app.ui || !app.folders.some((f) => f.role === 'inbox')) return;
  const wait = inboxAsked + 2000 - Date.now();
  if (wait > 0) { inboxLater ??= setTimeout(() => { inboxLater = null; loadInboxTotal(); }, wait); return; } // too soon: once more, a little later
  inboxAsked = Date.now();
  try { inboxTotal = (await api('GET', 'folders/counts')).inbox; } catch { return; }
  showInboxTotal();
}

function drawFolders() {
  if (!app.ui) return;
  const order = ['inbox', 'sent', 'drafts', 'junk', 'trash', 'archive'];
  const known = app.folders.filter((f) => f.role).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  const own = app.folders.filter((f) => !f.role).sort((a, b) => a.path.localeCompare(b.path));
  const ICONS = { inbox: 'inbox', sent: 'send', drafts: 'edit', junk: 'spam', trash: 'trash', archive: 'archive' };
  const item = (f) => {
    const link = h('a', { href: `#/folder/${encodeURIComponent(f.path)}`, class: 'nav-item small-item folder-item', title: folderName(f), onclick: closeDrawer },
      icon(ICONS[f.role] ?? 'folder'), h('span', { class: 'nav-label' }, folderName(f)), f.role === 'inbox' && h('span', { class: 'count inbox-total' }));
    if (app.state.category === 'folder' && app.state.folder === f.path) link.setAttribute('aria-current', 'page');
    return h('li', {}, link);
  };
  let open = localStorage.getItem(FOLDERS_OPEN) === 'open';
  const ownList = h('ul', { class: 'own-folders', id: 'own-folders', hidden: !open }, own.map(item));
  const toggle = own.length > 0 && h('button', { type: 'button', class: 'nav-item small-item more-folders', 'aria-expanded': String(open), 'aria-controls': 'own-folders', onclick: () => {
    open = !open;
    ownList.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.querySelector('.nav-label').textContent = open ? t('Fewer folders') : t('More folders ({n})', { n: own.length });
    try { localStorage.setItem(FOLDERS_OPEN, open ? 'open' : 'closed'); } catch { /* not remembered */ }
  } }, icon('folder'), h('span', { class: 'nav-label' }, open ? t('Fewer folders') : t('More folders ({n})', { n: own.length })));
  app.ui.folderList.replaceChildren(...known.map(item), toggle ? h('li', {}, toggle, ownList) : '');
  showInboxTotal();
  if (app.state.category === 'folder' && app.list.loaded) drawList(); // the heading may now have the folder's name
}

// ---- putting groups and tags in the agent's own order (drag in the sidebar, or Move up / Move down in the menu) ----

const ORDER_TYPE = 'application/x-eunite-order';
let moving = null; // { kind, id } while a sidebar row is being dragged

async function saveOrder(path, next, reload) {
  try { await putOrder(`${path}/order`, { ids: next.map((x) => x.id) }); } catch (error) { toast(error.message); await reload(); }
}

/** Move up / Move down for the menu of a group or tag: the same change as dragging, for keyboards. */
function moveItems(item, items, apply, path) {
  const all = items();
  const at = all.findIndex((x) => x.id === item.id);
  const to = (i) => () => { const next = all.slice(); next.splice(i, 0, next.splice(at, 1)[0]); apply(next); return saveOrder(path, next, path === 'groups' ? loadGroups : loadTags); };
  return [
    at > 0 && { label: t('Move up'), icon: 'up', run: to(at - 1) },
    at < all.length - 1 && { label: t('Move down'), icon: 'down', run: to(at + 1) },
  ].filter(Boolean);
}

/** Rows of a sidebar list can be dragged above or below each other. Dropping saves the order on the server. */
function reorderable(listEl, kind, items, apply, path) {
  const clear = () => { for (const li of listEl.querySelectorAll('.drop-before, .drop-after')) li.classList.remove('drop-before', 'drop-after'); };
  for (const li of listEl.querySelectorAll('li[data-id]')) {
    li.draggable = true;
    li.addEventListener('dragstart', (e) => {
      moving = { kind, id: Number(li.dataset.id) };
      e.dataTransfer.setData(ORDER_TYPE, String(moving.id));
      e.dataTransfer.effectAllowed = 'move';
      li.classList.add('is-moving');
    });
    li.addEventListener('dragend', () => { moving = null; li.classList.remove('is-moving'); clear(); });
    li.addEventListener('dragover', (e) => {
      if (!moving || moving.kind !== kind || moving.id === Number(li.dataset.id)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const box = li.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      clear();
      li.classList.add(after ? 'drop-after' : 'drop-before');
    });
    li.addEventListener('dragleave', (e) => { if (!li.contains(e.relatedTarget)) li.classList.remove('drop-before', 'drop-after'); });
    li.addEventListener('drop', (e) => {
      if (!moving || moving.kind !== kind) return;
      e.preventDefault();
      const after = li.classList.contains('drop-after');
      const dragging = moving.id;
      moving = null;
      clear();
      const target = Number(li.dataset.id);
      if (dragging === target) return;
      const rest = items().filter((x) => x.id !== dragging);
      const moved = items().find((x) => x.id === dragging);
      if (!moved) return;
      rest.splice(rest.findIndex((x) => x.id === target) + (after ? 1 : 0), 0, moved);
      apply(rest);
      saveOrder(path, rest, path === 'groups' ? loadGroups : loadTags);
    });
  }
}
