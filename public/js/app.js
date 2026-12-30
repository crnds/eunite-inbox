// The page: sign-in, the main screen and keyboard shortcuts. The parts of the screen are in the files imported below.

import { h, api, spinner } from './util.js';
import { CATEGORIES, ALL_MAIL, SNOOZED, SCHEDULED, sortingRules, unanswered } from './labels.js';
import { isDue } from './scheduled.js';
import { icon, openMenu } from './ui.js';
import { openSettings, navCollapsed } from './settings.js';
import { resizer } from './resize.js';
import { installShortcuts, showShortcuts } from './shortcuts.js';
import { t, lang, setLang, LANGUAGES } from './i18n.js';
import { updateButton } from './update.js';
import { openSearchOptions } from './search-options.js';
import { forgetSignature } from './signature.js';
import { useTextColors, useTextSizes } from './mail-html.js';
import { recentSearches } from './recent-searches.js';
import './scrollbars.js';
import { app, SUPPORT, HOME, selected } from './state.js';
import { go, navigate, newMail } from './navigation.js';
import { phone, updateNav, toggleNav, drawerOpen, closeDrawer, loadGroups, newGroup, loadTags, newTag, loadFolders, loadInboxTotal } from './sidebar.js';
import { loadUserFolders, newFolder } from './own-folders.js';
import { drawList, DROP_TARGETS, acceptDrops, step, focusRow, scoped, searchLists } from './list.js';
import { syncPicks, bulkMove, bulkForward, toggleUnread, move } from './batch.js';
import { loadScheduled } from './reading.js';
import { forgetLists } from './kept-lists.js';
import { closePreview } from './preview.js';
import { appReachable, connectionBanner, connectionChanged, checkArrivals, drawLastFetch, fetchNow, refresh } from './live.js';

const root = document.getElementById('app');

// ---- sign-in ----

/** The sign-in form. `email` fills the address in, e.g. after a remembered password stopped working. */
function showSignIn(message = '', { email: address = '' } = {}) {
  app.events?.close();
  closePreview();
  app.events = null; app.ui = null; app.thread = null; app.settings = null;
  forgetSignature(); // the next sign-in may be another account
  const problem = h('p', { class: 'problem', role: 'alert' }, message);
  const button = h('button', { type: 'submit', class: 'primary' }, t('Sign in'));
  const email = h('input', { id: 'email', type: 'email', name: 'email', autocomplete: 'username', required: true, value: address });
  const password = h('input', { id: 'password', type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  // Sign me in automatically: only in the desktop app, where the system can encrypt the password. Unticked unless the agent ticks it.
  const remember = h('input', { id: 'remember', type: 'checkbox', name: 'remember' });
  const rememberLine = h('label', { class: 'check-line remember', for: 'remember', hidden: true }, remember, t('Sign me in automatically'));
  api('GET', 'remember').then((r) => { rememberLine.hidden = !r.available; }, () => {});
  // ไทย | English: before signing in, so a Thai agent can read this screen too.
  const languages = h('div', { class: 'language-switch', role: 'group', 'aria-label': t('Language') }, LANGUAGES.map(([value, label]) =>
    h('button', { type: 'button', lang: value, 'aria-pressed': String(lang() === value), onclick: () => {
      if (lang() === value) return;
      setLang(value);
      showSignIn(problem.textContent, { email: email.value });
    } }, label)));
  const form = h('form', { onsubmit: async (event) => {
    event.preventDefault();
    button.disabled = true; button.setAttribute('aria-busy', 'true'); button.replaceChildren(spinner(), t('Signing in…')); problem.textContent = '';
    try {
      await api('POST', 'session', { email: email.value, password: password.value, remember: !rememberLine.hidden && remember.checked });
      await start();
    } catch (error) {
      problem.textContent = error.message;
      button.disabled = false; button.removeAttribute('aria-busy'); button.replaceChildren(t('Sign in'));
      password.select();
    }
  } }, languages, h('p', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), 'eUnite Inbox'), h('h1', {}, t('Sign in')), h('p', {}, t('Use your work email and its password.')),
  h('label', { for: 'email' }, t('Email')), email, h('label', { for: 'password' }, t('Password')), password, rememberLine, problem, button);
  root.replaceChildren(h('main', { class: 'sign-in' }, form));
  (address ? password : email).focus();
}

/** Signs in with the password remembered on this PC, if there is one. Resolves true when signed in. */
async function resume() {
  let saved;
  try { saved = await api('GET', 'remember'); } catch { return false; }
  if (!saved.saved && !saved.handoff) return false;
  const address = saved.handoff ?? saved.address; // after an update, the agent who was signed in
  root.replaceChildren(h('main', { class: 'sign-in' }, h('p', { class: 'resuming', role: 'status' }, spinner(), t('Signing in as {email}…', { email: address }))));
  try {
    await api('POST', 'session/resume');
    await start();
    return true;
  } catch (error) {
    showSignIn(error.message, { email: address });
    return true; // the form already says why
  }
}

/** The session ended (idle, or the mail server locked the account out): try the remembered password first. */
let resuming = false;
async function signedOut() {
  if (resuming) return;
  resuming = true;
  app.events?.close();
  closePreview();
  app.events = null; app.ui = null; app.thread = null;
  try { if (!(await resume())) showSignIn(t('You were signed out. Sign in again to continue.')); } finally { resuming = false; }
}

async function signOut() {
  try { await api('DELETE', 'session'); } catch { /* the session may already be gone */ }
  history.replaceState(null, '', location.pathname);
  showSignIn();
}
for (const query of ['(min-width: 1180px)', '(min-width: 900px)']) matchMedia(query).addEventListener('change', updateNav);

function accountMenu(button) {
  openMenu(button, t('Account'), [
    { label: t('Keyboard shortcuts'), icon: 'keyboard', run: showShortcuts },
    { label: t('Sign out'), icon: 'signout', run: signOut },
  ]);
}

async function start() {
  app.settings = await api('GET', 'session');
  forgetLists(); // they may be another account's
  useTextSizes(app.settings.textSizes);
  useTextColors(app.settings.textColors);
  // Hovering a row shows its sorting rule; the full rules are in Settings.
  const rules = sortingRules(app.settings.autoDoneDays, app.settings.historyDays);
  const links = Object.fromEntries((SUPPORT ? Object.entries(CATEGORIES) : []).map(([key, c]) => {
    const count = h('span', { class: 'count' });
    return [key, { count, element: h('a', { href: `#/${key}`, class: 'nav-item category', title: [c.name, rules.rules[key], DROP_TARGETS.includes(key) && rules.byHand].filter(Boolean).join('\n'), onclick: closeDrawer }, icon(key), h('span', { class: 'nav-label' }, c.name), count) }];
  }));
  const allCount = h('span', { class: 'count' });
  links.all = { count: allCount, element: h('a', { href: '#/all', class: 'nav-item all-mail', title: SUPPORT ? `${ALL_MAIL.name}\n${rules.allMail}` : ALL_MAIL.name, onclick: closeDrawer }, icon('all'), h('span', { class: 'nav-label' }, ALL_MAIL.name), SUPPORT ? '' : allCount) };
  if (SUPPORT) links.snoozed = { count: h('span', { class: 'count' }), element: h('a', { href: '#/snoozed', class: 'nav-item small-item', title: `${SNOOZED.name}\n${rules.snoozed}`, onclick: closeDrawer }, icon('snooze'), h('span', { class: 'nav-label' }, SNOOZED.name)) };
  if (app.settings.canSchedule) links.scheduled = { count: h('span', { class: 'count' }), element: null };
  if (links.scheduled) links.scheduled.element = h('a', { href: '#/scheduled', class: 'nav-item small-item', title: `${SCHEDULED.name}\n${t('Mails the mail server sends at the time you chose.')}`, onclick: closeDrawer }, icon('schedule'), h('span', { class: 'nav-label' }, SCHEDULED.name), links.scheduled.count);
  const search = h('input', { type: 'search', name: 'q', placeholder: t('Search all mail'), 'aria-label': t('Search all mail'), minlength: '2', title: t('Words, names, addresses or a date (17 Dec, 17/12/2026, 1/12/2026 - 17/12/2026), or filters: from: to: subject: date:2026-12-01..2026-12-17 has:attachment is:unread tag: in:waiting') });
  const initial = (app.settings.name || app.settings.email).trim().charAt(0).toUpperCase();
  app.ui = {
    links, search,
    menu: h('button', { type: 'button', class: 'icon-button', 'aria-label': t('Show or hide the menu'), 'aria-controls': 'sidebar', onclick: toggleNav }, icon('menu')),
    tagList: h('ul', { class: 'tag-list section-tags' }),
    groupList: h('ul', { class: 'tag-list group-list section-groups' }),
    userFolderList: h('ul', { class: 'tag-list folder-tree section-folders', 'aria-label': t('Folders') }),
    folderList: h('ul', { class: 'folder-list', 'aria-label': t('Folders on the mail server') }),
    banner: connectionBanner(),
    heading: h('h2', {}),
    tools: h('div', { class: 'list-tools', hidden: true }),
    rows: h('ul', { class: 'rows' }),
    more: h('div', { class: 'more' }),
    reading: h('main', { class: 'reading' }),
    lastFetch: h('span', { class: 'last-fetch' }),
    fetch: h('button', { type: 'button', class: 'icon-button fetch', title: t('Fetch new mail'), 'aria-label': t('Fetch new mail'), onclick: fetchNow }, icon('refresh')),
    end: h('div', { class: 'topbar-end' }),          // fetch, Settings and the account: in the top bar,
    drawerEnd: h('div', { class: 'drawer-end' }),    // on a phone at the bottom of the drawer (updateNav), so the search has room
    shell: null,
  };
  app.lastSync = app.settings.lastSync;
  for (const [key, { element }] of Object.entries(links)) {
    if (DROP_TARGETS.includes(key)) acceptDrops(element, key); else element.classList.add('no-drop');
  }
  const compose = h('a', { href: '#', class: 'compose', title: t('Compose mail'), onclick: (e) => { e.preventDefault(); closeDrawer(); newMail(); } }, icon('compose'), h('span', { class: 'compose-label' }, t('Compose mail')));
  const addGroup = h('button', { type: 'button', class: 'icon-button small', title: t('New group'), 'aria-label': t('New group'), onclick: () => newGroup() }, icon('plus'));
  const addTag = h('button', { type: 'button', class: 'icon-button small', title: t('New tag'), 'aria-label': t('New tag'), onclick: () => newTag() }, icon('plus'));
  const addFolder = h('button', { type: 'button', class: 'icon-button small', title: t('New folder'), 'aria-label': t('New folder'), onclick: () => newFolder(null) }, icon('plus'));
  let searchForm;
  app.ui.shell = h('div', { class: `shell${navCollapsed() ? ' nav-collapsed' : ''}` },
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar-start' },
        app.ui.menu,
        h('p', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('span', { class: 'brand-name' }, 'eUnite Inbox')),
        compose),
      searchForm = h('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); const q = scoped(search.value.trim()); if (q.length >= 2) go(`#/search/${encodeURIComponent(q)}`); else if (!q) go(`#/${HOME}`); } }, icon('search'), search,
        h('button', { type: 'button', class: 'icon-button small clear-search', title: t('Clear search'), 'aria-label': t('Clear search'), onclick: () => { search.value = ''; search.focus(); if (app.state.category === 'search') go(`#/${HOME}`); } }, icon('close')),
        h('button', { type: 'button', class: 'icon-button small search-options-button', title: t('Search options'), 'aria-label': t('Search options'), 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
          onclick: (e) => openSearchOptions(e.currentTarget, searchForm, scoped(search.value.trim()), searchLists(), (q) => { search.value = q; if (q) go(`#/search/${encodeURIComponent(q)}`); }) }, icon('filter'))),
      app.ui.end),
    h('nav', { class: 'sidebar', id: 'sidebar', 'aria-label': t('Mail') },
      h('div', { class: 'categories' }, Object.values(links).map((l) => l.element)),
      app.ui.folderList,
      h('div', { class: 'tags-head section-groups' }, h('h2', { class: 'nav-label' }, t('Groups')), addGroup),
      app.ui.groupList,
      h('div', { class: 'tags-head section-folders' }, h('h2', { class: 'nav-label' }, t('Folders')), addFolder),
      app.ui.userFolderList,
      h('div', { class: 'tags-head section-tags' }, h('h2', { class: 'nav-label' }, t('Tags')), addTag),
      app.ui.tagList,
      h('p', { class: 'account-line nav-label', title: app.settings.email }, app.settings.email),
      app.ui.drawerEnd),
    h('div', { class: 'scrim', onclick: closeDrawer }),
    h('section', { class: 'queue', id: 'list', 'aria-label': t('Conversations') }, app.ui.heading, app.ui.tools, app.ui.rows, app.ui.more),
    app.ui.reading, app.ui.banner.box);
  app.ui.end.append(updateButton(), app.ui.lastFetch, app.ui.fetch,
    h('button', { type: 'button', class: 'icon-button', title: t('Settings'), 'aria-label': t('Settings'), onclick: () => { if (phone() && drawerOpen()) { closeDrawer(); app.ui.menu.focus(); } openSettings(app.settings); } }, icon('settings')), // closing Settings gives the focus back to what is still there
    h('button', { type: 'button', class: 'avatar', title: app.settings.email, 'aria-label': t('Account: {email}', { email: app.settings.email }), 'aria-haspopup': 'true', onclick: (e) => accountMenu(e.currentTarget) }, initial));
  const { shell } = app.ui;
  const [sidebar, queue] = [shell.querySelector('.sidebar'), shell.querySelector('.queue')];
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
  const besideMail = () => shell.querySelector(':scope > .beside[open]');
  const room = () => shell.clientWidth - sidebar.getBoundingClientRect().width - (besideMail() ? 48 * rem() : 360); // keep the reading pane readable, and a file beside it
  shell.append(
    resizer({ shell, pane: sidebar, variable: '--nav-chosen', key: 'nav', label: t('Resize the sidebar'), min: 240, max: () => 400 }),
    resizer({ shell, pane: queue, variable: '--list-chosen', key: 'list', label: t('Resize the conversation list'), min: 280, max: () => Math.min(720, room()) }),
    // The preview beside the mail comes and goes: its handle asks for it each time. The whole column counts, with the margin at its right.
    resizer({ shell, pane: { id: 'preview-column', getBoundingClientRect: () => ({ width: shell.clientWidth - (besideMail()?.getBoundingClientRect().left ?? shell.clientWidth) }) }, variable: '--preview-chosen', key: 'preview', label: t('Resize the preview'), min: 24 * rem(), end: true,
      max: () => shell.clientWidth - sidebar.getBoundingClientRect().width - queue.getBoundingClientRect().width - 24 * rem() }));
  recentSearches(search, app.settings.email, (q) => go(`#/search/${encodeURIComponent(q)}`), async (text) => (await api('GET', `contacts?q=${encodeURIComponent(text)}`)).items);
  root.replaceChildren(app.ui.shell);
  updateNav();
  drawLastFetch();

  app.events = new EventSource('/api/events');
  app.events.addEventListener('change', (e) => { const what = e.data || 'all'; refresh(what); if (/all|mail/.test(what)) checkArrivals(); });
  app.events.addEventListener('synced', (e) => { app.lastSync = Number(e.data); drawLastFetch(); loadInboxTotal(); });
  app.events.addEventListener('signed-out', signedOut);
  app.events.addEventListener('open', () => { appReachable(true); connectionChanged('online'); refresh(); }); // catches up after a lost connection; the server says at once when the mail server is away
  app.events.addEventListener('error', () => appReachable(false));
  app.events.addEventListener('connection', (e) => connectionChanged(e.data));
  app.online = true;
  connectionChanged('online');
  loadFolders();
  app.scheduled = { items: [], error: null };
  loadScheduled();
  await Promise.all([loadTags(), loadGroups(), loadUserFolders()]);
  navigate();
  checkArrivals();
}

installShortcuts({
  d: () => step(1), e: () => step(-1),
  ArrowDown: () => focusRow(1), ArrowUp: () => focusRow(-1),
  x: () => {
    const c = app.list.items.find((x) => x.id === app.state.open?.id);
    if (!c) return false;
    if (selected.has(c.id)) selected.delete(c.id); else selected.add(c.id);
    syncPicks();
  },
  g: () => !SUPPORT ? false : (selected.size ? bulkMove('done') : app.thread?.data?.status && app.thread.data.status !== 'done' ? move(app.thread.data, 'done') : false),
  w: () => (app.thread?.data?.status ? toggleUnread({ ...app.thread.data, unread: false }) : false),
  r: () => (app.thread ? app.thread.write('reply') : false),
  a: () => (app.thread ? app.thread.write('all') : false),
  f: () => (selected.size ? bulkForward() : app.thread ? app.thread.write('forward') : false),
  c: () => newMail(),
  v: () => {
    const button = selected.size ? app.ui.tools.querySelector('.tool-folder') : app.thread?.data?.status ? app.thread.folderButton : null;
    if (!button) return false;
    button.click();
  },
  s: () => app.ui.search.focus(),
  q: () => showShortcuts(),
}, () => !!app.ui);

window.addEventListener('hashchange', navigate);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawerOpen()) { closeDrawer(); app.ui.menu.focus(); } });
window.addEventListener('signed-out', () => { if (app.ui) signedOut(); });
setInterval(() => {
  if (!app.ui || !app.list.loaded) return;
  if (app.scheduled.items.some((m) => isDue(m))) { refresh(); return; } // sent by now, or late
  if (!SUPPORT) return;
  if (app.list.counts?.snoozed) refresh(); // a snooze may have ended
  else if (unanswered(app.state.category)) drawList(); // the waits grow
}, 60_000);

api('GET', 'session').then(start, async (error) => {
  if (error.status !== 401) showSignIn(error.message);
  else if (!(await resume())) showSignIn();
});
