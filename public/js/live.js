// Keeping up: fetching, refreshing what changed, noticing new mail, and the connection to the mail server.

import { h, api, toast, shortDate, sentShort, exactDate, sameDay, spinner } from './util.js';
import { t } from './i18n.js';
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
  const { banner } = app.ui;
  banner.box.hidden = !mailDown && !appDown;
  clearTimeout(tick);
  if (banner.box.hidden) return;
  const text = appDown ? t('No connection to eUnite Inbox. Trying again…')
    : navigator.onLine ? t('The mail server is not reachable. New mail may be missing until it is back.')
      : t('No internet connection. New mail may be missing until it is back.');
  if (banner.text.textContent !== text) banner.text.textContent = text; // read out once, not with every second
  banner.next.hidden = banner.retry.hidden = appDown;
  if (appDown) return;
  const seconds = Math.ceil((nextTryAt - Date.now()) / 1000);
  const trying = seconds <= 0 || Date.now() < pressedUntil;
  banner.next.textContent = trying ? t('Connecting…') : t('Next try in {n} s', { n: seconds });
  if (trying !== (banner.retry.getAttribute('aria-busy') === 'true')) {
    if (trying) banner.retry.setAttribute('aria-busy', 'true'); else banner.retry.removeAttribute('aria-busy');
    banner.retry.replaceChildren(...(trying ? [spinner()] : []), t('Retry'));
  }
  tick = setTimeout(drawBanner, trying ? 250 : 1000);
}

let mailDown = false;   // away long enough to say so
let mailDownTimer = 0;
let nextTryAt = 0;      // 0 while an attempt is running
let pressedUntil = 0;   // an attempt can fail at once: the press on Retry is seen all the same
let tick = 0;

export function connectionBanner() {
  const text = h('p', { role: 'status' });
  const next = h('span', { class: 'next-try' });
  const retry = h('button', { type: 'button', onclick: retryNow }, t('Retry'));
  return { box: h('div', { class: 'connection', hidden: true }, text, next, retry), text, next, retry };
}

/** What /api/events says: 'online', 'connecting', or 'offline' and the milliseconds until the next try. */
export function connectionChanged(data) {
  const [state, wait] = data.split(' ');
  const back = state === 'online' && !app.online;
  app.online = state === 'online';
  nextTryAt = state === 'offline' ? Date.now() + Number(wait) : 0;
  if (app.online) { clearTimeout(mailDownTimer); mailDownTimer = 0; mailDown = false; pressedUntil = 0; }
  else if (!mailDown) mailDownTimer ||= setTimeout(() => { mailDown = true; drawBanner(); }, 3000); // most drops are over by then
  drawBanner();
  if (back) refresh();
}

/** Looks at the connection now instead of at the next try. */
const lookNow = () => api('POST', 'reconnect').catch(() => {}); // the events tell how it went
export function retryNow() {
  if (Date.now() < pressedUntil) return;
  pressedUntil = Date.now() + 700;
  mailDown = true;
  drawBanner();
  lookNow();
}

// The computer says that its network came or went: no need to wait for the next try, nor for the old connection to fall silent.
addEventListener('offline', () => { if (app.ui) { drawBanner(); lookNow(); } });
addEventListener('online', () => {
  drawBanner();
  for (const ms of [1000, 5000]) setTimeout(() => { if (app.ui && (ms === 1000 || !app.online)) lookNow(); }, ms); // names are often not found in the first moment
});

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

/** A clock time, not "just now": the server looks every minute, so an age under a minute is all there would ever be to see. */
export function drawLastFetch() {
  if (!app.ui) return;
  const at = app.lastSync;
  app.ui.lastFetch.textContent = !at ? t('Not fetched yet') : t('Last fetch: {when}', { when: sameDay(new Date(at), new Date()) ? shortDate(at) : sentShort(at) });
  const every = app.settings.pollSeconds;
  const rhythm = every === 60 ? t('Checked every minute. New mail usually arrives at once.') : t('Checked every {n} seconds. New mail usually arrives at once.', { n: every });
  app.ui.lastFetch.title = at ? `${exactDate(at)}\n${rhythm}` : rhythm;
}
setInterval(drawLastFetch, 15_000); // after midnight the date joins the time

/** Reads the mail server now. Spins for at least half a second, so the click is seen to do something. */
export async function fetchNow() {
  if (!app.online) { retryNow(); return; } // nothing to fetch from yet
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
