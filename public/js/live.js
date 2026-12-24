// Keeping up: fetching, refreshing what changed, noticing new mail, and the connection to the mail server.

import { api, toast, shortSpan } from './util.js';
import { t, dateLocale } from './i18n.js';
import { notifyPref, showNotice } from './notify.js';
import { app, SUPPORT } from './state.js';
import { go } from './navigation.js';
import { loadGroups, loadTags, loadFolders } from './sidebar.js';
import { loadUserFolders } from './own-folders.js';
import { loadList } from './list.js';
import { loadScheduled } from './reading.js';

let knownWaiting = null;    // unread New and Waiting conversations already seen, to notice new ones

// ---- connection to the mail server ----

let appDown = false;
let downTimer = 0;
export function appReachable(up) {
  clearTimeout(downTimer);
  if (up) { appDown = false; drawBanner(); return; }
  downTimer = setTimeout(() => { appDown = true; drawBanner(); }, 4000); // a short blip is not worth a banner
}
export function drawBanner() {
  if (!app.ui) return;
  app.ui.banner.hidden = app.online && !appDown;
  app.ui.banner.textContent = appDown ? t('No connection to eUnite Inbox. Trying again…')
    : t('The mail server is not reachable. Reconnecting… New mail may be missing until then.');
}

// ---- notice new mail while the window is in the background ----

/** Looks at the unread New and Waiting conversations; one that was not there before is new mail. */
export async function checkArrivals() {
  if (!app.ui) return;
  let data;
  try { data = await api('GET', `arrivals${SUPPORT ? '' : '?plain=true'}`); } catch { return; }
  const before = knownWaiting;
  knownWaiting = new Set(data.ids);
  if (!before || data.loadingOlder || notifyPref('enabled') !== 'on') return;
  const newOnly = SUPPORT && notifyPref('about') === 'new';
  const fresh = data.items.filter((c) => !before.has(c.id) && (!newOnly || c.status === 'new'));
  if (!fresh.length) return;
  if (notifyPref('focused') !== 'on' && document.hasFocus() && document.visibilityState === 'visible') return;
  showNotice(fresh, {}, () => go(`#/${SUPPORT ? fresh[0].status : 'all'}/${fresh[0].id}`));
}

// ---- fetching ----

export function drawLastFetch() {
  if (!app.ui) return;
  const ago = app.lastSync ? Date.now() - app.lastSync : null;
  app.ui.lastFetch.textContent = ago === null ? t('Not fetched yet') : t('Last fetch: {when}', { when: ago < 60_000 ? t('just now') : shortSpan(ago) });
  app.ui.lastFetch.title = app.lastSync ? new Date(app.lastSync).toLocaleString(dateLocale()) : '';
}
setInterval(drawLastFetch, 15_000);

/** Reads the mail server now. Spins for at least half a second, so the click is seen to do something. */
export async function fetchNow() {
  const button = app.ui.fetch;
  if (button.getAttribute('aria-busy')) return;
  button.setAttribute('aria-busy', 'true');
  try {
    const [result] = await Promise.all([api('POST', 'sync'), new Promise((r) => setTimeout(r, 500))]);
    app.lastSync = result.lastSync;
    drawLastFetch();
    await refresh();
  } catch (error) { toast(error.message); } finally { button.removeAttribute('aria-busy'); }
}

// One refresh at a time: changes that come in meanwhile are folded into a single next one.
let refreshing = null;
const KINDS = ['mail', 'tags', 'groups', 'folders'];
const changedKinds = new Set(); // what the next one is about
/** `what`: mail, tags, groups, folders (the agent's own), several with commas, or all. The list and the open conversation are always asked again. */
export function refresh(what = 'all') {
  if (!app.ui) return Promise.resolve(); // signed out: signing in loads everything
  for (const kind of what.split(',')) changedKinds.add(kind);
  refreshing ??= (async () => {
    try {
      while (changedKinds.size && app.ui) {
        const kinds = new Set(changedKinds);
        changedKinds.clear();
        const everything = [...kinds].some((kind) => !KINDS.includes(kind)); // all, or one this page does not know
        await refreshOnce((kind) => everything || kinds.has(kind));
      }
    } finally { refreshing = null; }
  })();
  return refreshing;
}

async function refreshOnce(changed) {
  if (!app.ui) return;
  const work = [];
  if (changed('tags')) work.push(loadTags());
  if (changed('groups')) work.push(loadGroups());
  if (changed('folders')) work.push(loadUserFolders());
  if (changed('mail') && app.state.category !== 'scheduled') work.push(loadScheduled());
  if (app.state.category !== 'search' && app.list.loaded) work.push(loadList({ background: true }));
  if (app.state.category === 'folder' || !app.foldersLoaded) work.push(loadFolders());
  await Promise.all(work);
  const view = app.thread;
  if (!view?.data || !app.state.open?.id) return;
  try {
    const data = await api('GET', `conversations/${app.state.open.id}`);
    if (app.thread === view) { view.update(data); view.showScheduled(app.scheduled.items); }
  } catch { /* shown when the agent opens it again */ }
}
