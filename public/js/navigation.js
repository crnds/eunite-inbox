// Going somewhere: from the address to the list and the mail it names.

import { listKey, isReversed } from './order.js';
import { rememberSearch } from './recent-searches.js';
import { PAGE, app, NO_FILTERS, HOME, selected, readAddress, base, sameOpen } from './state.js';
import { revealFolder } from './own-folders.js';
import { loadList, drawList, drawSelection } from './list.js';
import { showOpen } from './reading.js';
import { refresh } from './live.js';

export const go = (address) => { if (location.hash === address) navigate(); else location.hash = address; };
export async function navigate() {
  if (!app.ui) return;
  const next = readAddress();
  const listChanged = next.category !== app.state.category || next.query !== app.state.query || next.tag !== app.state.tag || next.group !== app.state.group || next.folder !== app.state.folder || next.filed !== app.state.filed || !app.list.loaded;
  const openChanged = !sameOpen(next.open, app.state.open) || !app.ui.reading.hasChildNodes();
  // What is being written would go: ask first, and stay on the same address meanwhile.
  const writing = openChanged && [app.newMailDialog && app.newMailForm, app.thread?.writing].find((form) => form?.asks());
  if (writing) {
    const wanted = location.hash;
    history.replaceState(null, '', app.shownAddress);
    if (await writing.leave()) go(wanted);
    return;
  }
  app.shownAddress = location.hash || location.pathname;
  if (next.category === 'search' && next.query !== app.state.query) rememberSearch(app.settings.email, next.query);
  app.state = { ...next, limit: listChanged ? PAGE : app.state.limit, filters: listChanged ? { ...NO_FILTERS, reverse: isReversed(app.settings.email, listKey(next)) } : app.state.filters };
  app.ui.shell.classList.toggle('is-reading', !!app.state.open);
  app.ui.search.value = app.state.query;
  for (const [key, { element }] of Object.entries(app.ui.links)) {
    if (key === app.state.category) element.setAttribute('aria-current', 'page'); else element.removeAttribute('aria-current');
  }
  for (const a of app.ui.folderList.querySelectorAll('a')) {
    if (app.state.category === 'folder' && a.getAttribute('href') === base()) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const a of app.ui.tagList.querySelectorAll('a')) {
    if (app.state.category === 'tag' && a.getAttribute('href') === `#/tag/${app.state.tag}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const a of app.ui.groupList.querySelectorAll('a')) {
    if (app.state.category === 'group' && a.getAttribute('href') === `#/group/${app.state.group}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const a of app.ui.userFolderList.querySelectorAll('a')) {
    if (app.state.category === 'filed' && a.getAttribute('href') === `#/my-folder/${app.state.filed}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  if (listChanged && next.category === 'filed') revealFolder(next.filed);
  if (listChanged) { selected.clear(); app.lastTicked = null; app.list = { ...app.list, items: [], total: 0, loaded: false }; drawList(); }
  if (openChanged) showOpen();
  drawSelection();
  if (listChanged) await loadList();
}

// ---- ticking conversations for batch actions ----

export const newMail = () => go(`${app.state.category === 'search' ? `#/${HOME}` : base()}/new`);

/** After finishing one conversation, continue with the next one in the same list. */
export function openNext(id) {
  const at = app.list.items.findIndex((c) => c.id === id);
  const next = at >= 0 && ['new', 'waiting', 'responded', 'done', 'other', 'all', 'group', 'snoozed'].includes(app.state.category) && matchMedia('(min-width: 900px)').matches ? app.list.items[at + 1] ?? app.list.items[at - 1] : null;
  go(next ? `${base()}/${next.id}` : base());
  refresh();
}
