import { h, api, toast, shortSpan, longSpan, heat, shortDate, sentDate, sentShort, peopleNames, personName, subjectOf, mailRef, marked, spinner } from './util.js';
import { CATEGORIES, ALL_MAIL, SNOOZED, SCHEDULED, FOLDER_ROLES, MOVED, sortingRules } from './labels.js';
import { snoozeMenu, pickSendTime, wakeText } from './snooze.js';
import { listKey, isReversed, keepOrder, usual } from './order.js';
import { scheduledRow, isDue, isLate, SCHEDULED_FOLDER } from './scheduled.js';
import { ThreadView } from './thread.js';
import { composer, flushDrafts, forwarded } from './composer.js';
import { icon, leave, openMenu, openDialog } from './ui.js';
import { tagChip, tagDot, editTag, deleteTag, pickTags } from './tags.js';
import { editGroup, deleteGroup } from './groups.js';
import { folderTree, folderTitle, folderPath, canMove, indent, folderIcon, editFolder, moveFolderDialog, deleteFolder, pickFolder } from './user-folders.js';
import { placeRows } from './rows.js';
import { openSettings, navCollapsed, setNavCollapsed, appearance, supportMode } from './settings.js';
import { resizer } from './resize.js';
import { installShortcuts, showShortcuts } from './shortcuts.js';
import { t, serverText, lang, setLang, LANGUAGES, dateLocale } from './i18n.js';
import { updateButton } from './update.js';
import { openSearchOptions, scopeOf, withoutScope, quoteValue } from './search-options.js';
import { forgetSignature, useTextColors, useTextSizes } from './signature.js';
import { recentSearches, rememberSearch } from './recent-searches.js';
import './scrollbars.js';
import { notifyPref, showNotice } from './notify.js';

const root = document.getElementById('app');
const PAGE = 100;
let ui = null;        // elements of the signed-in screen
let settings = null;  // from /api/session
let events = null;
const NO_FILTERS = { unread: false, attachments: false, reverse: false };
const SUPPORT = supportMode(); // customer-support mode: the 5 categories and their tools (Settings turns it off for a plain mail client)
const HOME = SUPPORT ? 'new' : 'all';
let state = { category: HOME, tag: null, group: null, folder: null, filed: null, open: null, query: '', limit: PAGE, filters: NO_FILTERS };
let folders = [];     // the mail server's folders, from /api/folders
let foldersLoaded = false;
let online = true;    // whether the app reaches the mail server
let list = { items: [], counts: {}, tagCounts: {}, groupCounts: {}, total: 0 };
let tags = [];        // the agent's own tags, from /api/tags
let groups = [];      // the agent's groups (a client's domains and addresses), from /api/groups
let userFolders = []; // the agent's own folder tree, from /api/user-folders (`folders` above is the mail server's)
let scheduled = { items: [], error: null }; // mails the mail server sends later, from /api/scheduled
let thread = null;
let request = 0;      // guards against answers arriving out of order
let lastSync = null;  // when the mail server was last read, from the server
let dragged = null;   // the conversation being dragged onto a category
const selected = new Set(); // ids of the conversations ticked for a batch action
let lastTicked = null;      // index of the row ticked last, for Shift+click ranges
let knownWaiting = null;    // unread New and Waiting conversations already seen, to notice new ones
/** The client is waiting for us: their first mail (New), or they wrote again (Waiting). */
const unanswered = (status) => status === 'new' || status === 'waiting';

// ---- addresses: #/scheduled, #/scheduled/12, #/new, #/waiting/12, #/waiting/new (compose), #/all, #/tag/3, #/tag/3/12, #/group/2, #/group/2/12, #/my-folder/0 (not filed), #/my-folder/4/12, #/search/word, #/search/word/INBOX/5 ----

const openFrom = (part) => (part === 'new' ? { compose: true } : part ? { id: Number(part) } : null);
function readAddress() {
  const [first = HOME, ...rest] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (first === 'search' && rest[0]) {
    const open = rest.length === 2 ? { id: Number(rest[1]) } : rest.length > 2 ? { folder: rest.slice(1, -1).join('/'), uid: Number(rest.at(-1)) } : null;
    return { category: 'search', tag: null, group: null, query: rest[0], open };
  }
  if (first === 'tag' && Number(rest[0])) return { category: 'tag', tag: Number(rest[0]), group: null, folder: null, query: '', open: openFrom(rest[1]) };
  if (first === 'group' && Number(rest[0])) return { category: 'group', tag: null, group: Number(rest[0]), folder: null, query: '', open: openFrom(rest[1]) };
  if (first === 'my-folder' && /^\d+$/.test(rest[0])) return { category: 'filed', tag: null, group: null, folder: null, filed: Number(rest[0]), query: '', open: openFrom(rest[1]) };
  // #/folder/<path>, #/folder/<path>/12 (a conversation), #/folder/<path>/m/5 (one mail by uid)
  if (first === 'folder' && rest[0]) return { category: 'folder', tag: null, group: null, folder: rest[0], query: '', open: rest[1] === 'm' ? { folder: rest[0], uid: Number(rest[2]) } : openFrom(rest[1]) };
  // #/scheduled/m/257: the waiting mail itself; #/scheduled/12: a conversation
  if (first === 'scheduled' && settings?.canSchedule) return { category: 'scheduled', tag: null, group: null, folder: null, query: '', open: rest[0] === 'm' ? { folder: SCHEDULED_FOLDER, uid: Number(rest[1]) } : openFrom(rest[0]) };
  const category = SUPPORT ? (first in CATEGORIES || first === 'all' || first === 'snoozed' ? first : 'new') : 'all';
  return { category, tag: null, group: null, folder: null, query: '', open: openFrom(rest[0]) };
}
const base = () => (state.category === 'search' ? `#/search/${encodeURIComponent(state.query)}` : state.category === 'tag' ? `#/tag/${state.tag}` : state.category === 'group' ? `#/group/${state.group}` : state.category === 'filed' ? `#/my-folder/${state.filed}`
  : state.category === 'folder' ? `#/folder/${encodeURIComponent(state.folder)}` : `#/${state.category}`);
const viewOf = (key) => CATEGORIES[key] ?? (key === 'snoozed' ? SNOOZED : key === 'scheduled' ? SCHEDULED : ALL_MAIL);
const folderRole = () => folders.find((f) => f.path === state.folder)?.role ?? null;
const folderName = (f) => FOLDER_ROLES[f.role] ?? f.path.split(f.delimiter || '/').join(' / ');
const go = (address) => { if (location.hash === address) navigate(); else location.hash = address; };
const sameOpen = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tagById = (id) => tags.find((tg) => tg.id === id);
const groupById = (id) => groups.find((g) => g.id === id);
/** The group's own filter as the heading shows it, or '' when it shows every conversation. */
const groupFilterName = (group) => {
  if (!SUPPORT) return '';
  const { awaiting, answered } = group.filter ?? {};
  return awaiting === answered ? '' : awaiting ? t('Waiting for Respond') : t('Responded');
};

// ---- sign-in ----

/** The sign-in form. `email` fills the address in, e.g. after a remembered password stopped working. */
function showSignIn(message = '', { email: address = '' } = {}) {
  events?.close();
  events = null; ui = null; thread = null; settings = null;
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
  events?.close();
  events = null; ui = null; thread = null;
  try { if (!(await resume())) showSignIn(t('You were signed out. Sign in again to continue.')); } finally { resuming = false; }
}

async function signOut() {
  try { await api('DELETE', 'session'); } catch { /* the session may already be gone */ }
  history.replaceState(null, '', location.pathname);
  showSignIn();
}

// ---- main screen ----

const wideScreen = () => matchMedia('(min-width: 1180px)').matches;
const phone = () => !matchMedia('(min-width: 900px)').matches;

/** Wide windows: full or icon-only sidebar, as the agent chose. Medium: icons, opening over the list. Phone: a drawer. */
function updateNav() {
  if (!ui) return;
  const { classList } = ui.shell;
  if (wideScreen()) { drawerSlide?.cancel(); classList.remove('nav-open'); }
  const slim = wideScreen() ? classList.contains('nav-collapsed') : !phone() && !classList.contains('nav-open');
  classList.toggle('slim', slim);
  ui.menu.setAttribute('aria-expanded', String(wideScreen() ? !slim : classList.contains('nav-open')));
}

function toggleNav() {
  if (wideScreen()) {
    const collapsed = !ui.shell.classList.contains('nav-collapsed');
    ui.shell.classList.toggle('nav-collapsed', collapsed);
    setNavCollapsed(collapsed);
    updateNav();
  } else if (drawerOpen()) closeDrawer();
  else {
    ui.shell.classList.add('nav-open');
    ui.shell.classList.remove('nav-closing');
    updateNav();
    slideDrawer(true);
  }
}
const drawerOpen = () => !!ui?.shell.classList.contains('nav-open') && !ui.shell.classList.contains('nav-closing');
function closeDrawer() {
  if (!drawerOpen()) return;
  if (slideDrawer(false)) { ui.shell.classList.add('nav-closing'); ui.menu.setAttribute('aria-expanded', 'false'); return; }
  ui.shell.classList.remove('nav-open');
  updateNav();
}

/**
 * Medium windows: the open sidebar slides out of the icon rail and back into it, and turns round from where it is when
 * the agent changes their mind. On a phone app.css does it. Returns false when nothing slides (reduced motion too).
 */
let drawerSlide = null;
function slideDrawer(open) {
  const { shell } = ui;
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
for (const query of ['(min-width: 1180px)', '(min-width: 900px)']) matchMedia(query).addEventListener('change', updateNav);

function accountMenu(button) {
  openMenu(button, t('Account'), [
    { label: t('Keyboard shortcuts'), icon: 'keyboard', run: showShortcuts },
    { label: t('Sign out'), icon: 'signout', run: signOut },
  ]);
}

async function start() {
  settings = await api('GET', 'session');
  useTextSizes(settings.textSizes);
  useTextColors(settings.textColors);
  // Hovering a row shows its sorting rule; the full rules are in Settings.
  const rules = sortingRules(settings.autoDoneDays, settings.historyDays);
  const links = Object.fromEntries((SUPPORT ? Object.entries(CATEGORIES) : []).map(([key, c]) => {
    const count = h('span', { class: 'count' });
    return [key, { count, element: h('a', { href: `#/${key}`, class: 'nav-item category', title: [c.name, rules.rules[key], DROP_TARGETS.includes(key) && rules.byHand].filter(Boolean).join('\n'), onclick: closeDrawer }, icon(key), h('span', { class: 'nav-label' }, c.name), count) }];
  }));
  const allCount = h('span', { class: 'count' });
  links.all = { count: allCount, element: h('a', { href: '#/all', class: 'nav-item all-mail', title: SUPPORT ? `${ALL_MAIL.name}\n${rules.allMail}` : ALL_MAIL.name, onclick: closeDrawer }, icon('all'), h('span', { class: 'nav-label' }, ALL_MAIL.name), SUPPORT ? '' : allCount) };
  if (SUPPORT) links.snoozed = { count: h('span', { class: 'count' }), element: h('a', { href: '#/snoozed', class: 'nav-item small-item', title: `${SNOOZED.name}\n${rules.snoozed}`, onclick: closeDrawer }, icon('snooze'), h('span', { class: 'nav-label' }, SNOOZED.name)) };
  if (settings.canSchedule) links.scheduled = { count: h('span', { class: 'count' }), element: null };
  if (links.scheduled) links.scheduled.element = h('a', { href: '#/scheduled', class: 'nav-item small-item', title: `${SCHEDULED.name}\n${t('Mails the mail server sends at the time you chose.')}`, onclick: closeDrawer }, icon('schedule'), h('span', { class: 'nav-label' }, SCHEDULED.name), links.scheduled.count);
  const search = h('input', { type: 'search', name: 'q', placeholder: t('Search all mail'), 'aria-label': t('Search all mail'), minlength: '2', title: t('Words, names, addresses or a date (17 Dec, 17/12/2026, 1/12/2026 - 17/12/2026), or filters: from: to: subject: date:2026-12-01..2026-12-17 has:attachment is:unread tag: in:waiting') });
  const initial = (settings.name || settings.email).trim().charAt(0).toUpperCase();
  ui = {
    links, search,
    menu: h('button', { type: 'button', class: 'icon-button', 'aria-label': t('Show or hide the menu'), 'aria-controls': 'sidebar', onclick: toggleNav }, icon('menu')),
    tagList: h('ul', { class: 'tag-list section-tags' }),
    groupList: h('ul', { class: 'tag-list group-list section-groups' }),
    userFolderList: h('ul', { class: 'tag-list folder-tree section-folders', 'aria-label': t('Folders') }),
    folderList: h('ul', { class: 'folder-list', 'aria-label': t('Folders on the mail server') }),
    banner: h('p', { class: 'connection', role: 'status', hidden: true }),
    heading: h('h2', {}),
    tools: h('div', { class: 'list-tools', hidden: true }),
    rows: h('ul', { class: 'rows' }),
    more: h('div', { class: 'more' }),
    reading: h('main', { class: 'reading' }),
    lastFetch: h('span', { class: 'last-fetch' }),
    fetch: h('button', { type: 'button', class: 'icon-button fetch', title: t('Fetch new mail'), 'aria-label': t('Fetch new mail'), onclick: fetchNow }, icon('refresh')),
    shell: null,
  };
  lastSync = settings.lastSync;
  for (const [key, { element }] of Object.entries(links)) {
    if (DROP_TARGETS.includes(key)) acceptDrops(element, key); else element.classList.add('no-drop');
  }
  const compose = h('a', { href: '#', class: 'compose', title: t('Compose mail'), onclick: (e) => { e.preventDefault(); closeDrawer(); newMail(); } }, icon('compose'), h('span', { class: 'compose-label' }, t('Compose mail')));
  const addGroup = h('button', { type: 'button', class: 'icon-button small', title: t('New group'), 'aria-label': t('New group'), onclick: () => newGroup() }, icon('plus'));
  const addTag = h('button', { type: 'button', class: 'icon-button small', title: t('New tag'), 'aria-label': t('New tag'), onclick: () => newTag() }, icon('plus'));
  const addFolder = h('button', { type: 'button', class: 'icon-button small', title: t('New folder'), 'aria-label': t('New folder'), onclick: () => newFolder(null) }, icon('plus'));
  let searchForm;
  ui.shell = h('div', { class: `shell${navCollapsed() ? ' nav-collapsed' : ''}` },
    h('header', { class: 'topbar' },
      ui.menu,
      h('p', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('span', { class: 'brand-name' }, 'eUnite Inbox')),
      compose,
      searchForm = h('form', { class: 'search', role: 'search', onsubmit: (e) => { e.preventDefault(); const q = scoped(search.value.trim()); if (q.length >= 2) go(`#/search/${encodeURIComponent(q)}`); else if (!q) go(`#/${HOME}`); } }, icon('search'), search,
        h('button', { type: 'button', class: 'icon-button small clear-search', title: t('Clear search'), 'aria-label': t('Clear search'), onclick: () => { search.value = ''; search.focus(); if (state.category === 'search') go(`#/${HOME}`); } }, icon('close')),
        h('button', { type: 'button', class: 'icon-button small search-options-button', title: t('Search options'), 'aria-label': t('Search options'), 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
          onclick: (e) => openSearchOptions(e.currentTarget, searchForm, scoped(search.value.trim()), searchLists(), (q) => { search.value = q; if (q) go(`#/search/${encodeURIComponent(q)}`); }) }, icon('filter'))),
      h('div', { class: 'topbar-end' },
        updateButton(), ui.lastFetch, ui.fetch,
        h('button', { type: 'button', class: 'icon-button', title: t('Settings'), 'aria-label': t('Settings'), onclick: () => openSettings(settings) }, icon('settings')),
        h('button', { type: 'button', class: 'avatar', title: settings.email, 'aria-label': t('Account: {email}', { email: settings.email }), 'aria-haspopup': 'true', onclick: (e) => accountMenu(e.currentTarget) }, initial))),
    h('nav', { class: 'sidebar', id: 'sidebar', 'aria-label': t('Mail') },
      h('div', { class: 'categories' }, Object.values(links).map((l) => l.element)),
      ui.folderList,
      h('div', { class: 'tags-head section-groups' }, h('h2', { class: 'nav-label' }, t('Groups')), addGroup),
      ui.groupList,
      h('div', { class: 'tags-head section-folders' }, h('h2', { class: 'nav-label' }, t('Folders')), addFolder),
      ui.userFolderList,
      h('div', { class: 'tags-head section-tags' }, h('h2', { class: 'nav-label' }, t('Tags')), addTag),
      ui.tagList,
      h('p', { class: 'account-line nav-label', title: settings.email }, settings.email)),
    h('div', { class: 'scrim', onclick: closeDrawer }),
    h('section', { class: 'queue', id: 'list', 'aria-label': t('Conversations') }, ui.heading, ui.tools, ui.rows, ui.more),
    ui.reading, ui.banner);
  const { shell } = ui;
  const [sidebar, queue] = [shell.querySelector('.sidebar'), shell.querySelector('.queue')];
  const room = () => shell.clientWidth - sidebar.getBoundingClientRect().width - 360; // keep the reading pane readable
  shell.append(
    resizer({ shell, pane: sidebar, variable: '--nav-chosen', key: 'nav', label: t('Resize the sidebar'), min: 240, max: () => 400 }),
    resizer({ shell, pane: queue, variable: '--list-chosen', key: 'list', label: t('Resize the conversation list'), min: 280, max: () => Math.min(720, room()) }));
  recentSearches(search, settings.email, (q) => go(`#/search/${encodeURIComponent(q)}`), async (text) => (await api('GET', `contacts?q=${encodeURIComponent(text)}`)).items);
  root.replaceChildren(ui.shell);
  updateNav();
  drawLastFetch();

  events = new EventSource('/api/events');
  events.addEventListener('change', (e) => { const what = e.data || 'all'; refresh(what); if (/all|mail/.test(what)) checkArrivals(); });
  events.addEventListener('synced', (e) => { lastSync = Number(e.data); drawLastFetch(); loadInboxTotal(); });
  events.addEventListener('signed-out', signedOut);
  events.addEventListener('open', () => { appReachable(true); refresh(); }); // catches up after a lost connection
  events.addEventListener('error', () => appReachable(false));
  events.addEventListener('connection', (e) => { online = e.data === 'online'; drawBanner(); if (online) refresh(); });
  online = settings.online !== false;
  drawBanner();
  loadFolders();
  scheduled = { items: [], error: null };
  loadScheduled();
  await Promise.all([loadTags(), loadGroups(), loadUserFolders()]);
  navigate();
  checkArrivals();
}

// ---- groups in the sidebar: every conversation with a client's domain or address ----

// Groups, tags and folders the agent has just put in another order: an answer the server gave before it knew must not put the old one back.
let reordered = 0;
let savingOrder = Promise.resolve();
function putOrder(path, body) {
  reordered += 1;
  const put = api('PUT', path, body);
  savingOrder = Promise.allSettled([savingOrder, put]);
  return put;
}
/** The items of a sidebar list, asked again when they were put in another order meanwhile. */
async function sidebarItems(path) {
  for (;;) {
    await savingOrder;
    const asked = reordered;
    const { items } = await api('GET', path);
    if (asked === reordered) return items;
  }
}

async function loadGroups() {
  try { groups = await sidebarItems('groups'); } catch { return; }
  drawGroups();
}

/** The number next to a group, as chosen in Settings: all its conversations, or those in New and Waiting. */
const groupCount = (id) => list.groupCounts?.[id]?.[SUPPORT ? appearance('groupCount') : 'all'] || '';

function drawGroups() {
  if (!ui) return;
  const focused = ui.groupList.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  ui.groupList.replaceChildren(...groups.map((g) => {
    const link = h('a', { href: `#/group/${g.id}`, class: 'nav-item tag-item group-item', title: [g.name, ...g.members].join('\n'), 'data-focus': `link-${g.id}`, onclick: closeDrawer },
      h('span', { class: `icon icon-group tag-${g.color}`, 'aria-hidden': 'true' }), h('span', { class: 'nav-label' }, g.name), h('span', { class: 'count' }, groupCount(g.id)));
    if (state.category === 'group' && state.group === g.id) link.setAttribute('aria-current', 'page');
    const more = h('button', { type: 'button', class: 'icon-button small tag-more', 'data-focus': `more-${g.id}`, title: t('Options for {name}', { name: g.name }), 'aria-label': t('Options for group {name}', { name: g.name }),
      onclick: (e) => openMenu(e.currentTarget, t('Group {name}', { name: g.name }), [
        { label: t('Edit group'), icon: 'edit', run: () => changeGroup(g) },
        ...moveItems(g, () => groups, (next) => { groups = next; drawGroups(); }, 'groups'),
        { label: t('Delete group'), icon: 'trash', danger: true, run: () => removeGroup(g) },
      ]) }, icon('more'));
    return h('li', { 'data-id': g.id }, link, more);
  }));
  reorderable(ui.groupList, 'group', () => groups, (next) => { groups = next; drawGroups(); }, 'groups');
  if (!groups.length) ui.groupList.append(h('li', { class: 'tag-empty nav-label' }, t('Add a client’s domain to see all their mail together.')));
  if (focused) ui.groupList.querySelector(`[data-focus="${focused}"]`)?.focus();
}

async function newGroup() {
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
  if (state.category === 'group' && state.group === saved.id) drawList(); // the heading
  refresh();
}

async function removeGroup(group) {
  if (!(await deleteGroup(group))) return;
  toast(t('Group “{name}” deleted', { name: group.name }));
  await loadGroups();
  if (state.category === 'group' && state.group === group.id) go(`#/${HOME}`); else refresh();
}

window.addEventListener('eunite-appearance', () => { if (ui) drawCounts(); });

// ---- tags in the sidebar ----

async function loadTags() {
  try { tags = await sidebarItems('tags'); } catch { return; }
  drawTags();
}

function drawTags() {
  if (!ui) return;
  const focused = ui.tagList.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  ui.tagList.replaceChildren(...tags.map((tg) => {
    const count = list.tagCounts?.[tg.id];
    const link = h('a', { href: `#/tag/${tg.id}`, class: 'nav-item tag-item', title: tg.name, 'data-focus': `link-${tg.id}`, onclick: closeDrawer },
      h('span', { class: `icon icon-tag tag-${tg.color}`, 'aria-hidden': 'true' }), h('span', { class: 'nav-label' }, tg.name), h('span', { class: 'count' }, count || ''));
    if (state.category === 'tag' && state.tag === tg.id) link.setAttribute('aria-current', 'page');
    const more = h('button', { type: 'button', class: 'icon-button small tag-more', 'data-focus': `more-${tg.id}`, title: t('Options for {name}', { name: tg.name }), 'aria-label': t('Options for tag {name}', { name: tg.name }),
      onclick: (e) => openMenu(e.currentTarget, t('Tag {name}', { name: tg.name }), [
        { label: t('Edit tag'), icon: 'edit', run: () => changeTag(tg) },
        ...moveItems(tg, () => tags, (next) => { tags = next; drawTags(); }, 'tags'),
        { label: t('Delete tag'), icon: 'trash', danger: true, run: () => removeTag(tg) },
      ]) }, icon('more'));
    return h('li', { 'data-id': tg.id }, link, more);
  }));
  reorderable(ui.tagList, 'tag', () => tags, (next) => { tags = next; drawTags(); }, 'tags');
  if (!tags.length) ui.tagList.append(h('li', { class: 'tag-empty nav-label' }, t('Make tags to group conversations your way.')));
  if (focused) ui.tagList.querySelector(`[data-focus="${focused}"]`)?.focus();
}

async function newTag(name = '') {
  const tag = await editTag({ name, used: tags.map((tg) => tg.color) });
  if (tag) { toast(t('Tag “{name}” created', { name: tag.name })); await loadTags(); }
  return tag;
}

async function changeTag(tag) {
  const saved = await editTag({ tag });
  if (saved) { await loadTags(); refresh(); }
}

async function removeTag(tag) {
  if (!(await deleteTag(tag, list.tagCounts?.[tag.id] ?? 0))) return;
  toast(t('Tag “{name}” deleted', { name: tag.name }));
  await loadTags();
  if (state.category === 'tag' && state.tag === tag.id) go(`#/${HOME}`); else refresh();
}

/** Sets a conversation's tags and redraws what shows them. */
async function setTags(conversationId, ids) {
  try {
    await api('PUT', `conversations/${conversationId}/tags`, { tags: ids });
    await refresh();
  } catch (error) { toast(error.message); throw error; }
}

function chooseTags(anchor, conversation) {
  pickTags(anchor, {
    tags, selected: conversation.tags ?? [],
    onChange: (ids) => setTags(conversation.id, ids),
    onCreate: (name) => newTag(name),
  });
}

let shownAddress = '#/'; // what is on the screen, also while the address already says something else
async function navigate() {
  if (!ui) return;
  const next = readAddress();
  const listChanged = next.category !== state.category || next.query !== state.query || next.tag !== state.tag || next.group !== state.group || next.folder !== state.folder || next.filed !== state.filed || !list.loaded;
  const openChanged = !sameOpen(next.open, state.open) || !ui.reading.hasChildNodes();
  // What is being written would go: ask first, and stay on the same address meanwhile.
  const writing = openChanged && [newMailDialog && newMailForm, thread?.writing].find((form) => form?.asks());
  if (writing) {
    const wanted = location.hash;
    history.replaceState(null, '', shownAddress);
    if (await writing.leave()) go(wanted);
    return;
  }
  shownAddress = location.hash || location.pathname;
  if (next.category === 'search' && next.query !== state.query) rememberSearch(settings.email, next.query);
  state = { ...next, limit: listChanged ? PAGE : state.limit, filters: listChanged ? { ...NO_FILTERS, reverse: isReversed(settings.email, listKey(next)) } : state.filters };
  ui.shell.classList.toggle('is-reading', !!state.open);
  ui.search.value = state.query;
  for (const [key, { element }] of Object.entries(ui.links)) {
    if (key === state.category) element.setAttribute('aria-current', 'page'); else element.removeAttribute('aria-current');
  }
  for (const a of ui.folderList.querySelectorAll('a')) {
    if (state.category === 'folder' && a.getAttribute('href') === base()) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const a of ui.tagList.querySelectorAll('a')) {
    if (state.category === 'tag' && a.getAttribute('href') === `#/tag/${state.tag}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const a of ui.groupList.querySelectorAll('a')) {
    if (state.category === 'group' && a.getAttribute('href') === `#/group/${state.group}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const a of ui.userFolderList.querySelectorAll('a')) {
    if (state.category === 'filed' && a.getAttribute('href') === `#/my-folder/${state.filed}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  if (listChanged && next.category === 'filed') revealFolder(next.filed);
  if (listChanged) { selected.clear(); lastTicked = null; list = { ...list, items: [], total: 0, loaded: false }; drawList(); }
  if (openChanged) showOpen();
  drawSelection();
  if (listChanged) await loadList();
}

const filterQuery = () => Object.entries(state.filters).filter(([, on]) => on).map(([key]) => `&${key}=true`).join('');
const FOLDER_PAGE = 50;

let retryLater = 0;
let textSearch = null; // ends the search on the mail server when another list is wanted
/** `background`: nobody asked for it, so when it fails the list on the screen stays, and it is tried again soon. */
async function loadList({ background = false } = {}) {
  const ticket = ++request;
  textSearch?.abort();
  const { category, query, limit, tag, group, folder, filed } = state;
  const current = () => ticket === request && ui;
  try {
    if (category === 'search') {
      // First the headers already in the app (instant), then the mail text on the mail server.
      // A filter changed, the search did not: the mail server's answer is kept, not asked again.
      const kept = list.query === query && list.server && !(list.server instanceof Error) ? { server: list.server, serverLimited: list.serverLimited } : null;
      const local = await api('GET', `search/local?q=${encodeURIComponent(query)}${filterQuery()}`);
      if (!current()) return;
      list = { ...local, server: null, loaded: true, ...kept };
      drawList();
      if (kept) return;
      textSearch = new AbortController();
      const { signal } = textSearch;
      try {
        const found = await api('GET', `search?q=${encodeURIComponent(query)}`, undefined, { signal });
        if (!current()) return;
        const known = new Set(list.matched ?? list.items.map((c) => c.id));
        list.server = found.items.filter((m) => !m.conversationId || !known.has(m.conversationId));
        list.serverLimited = found.limited;
      } catch (error) { if (!current()) return; list.server = error; }
      drawList();
      // The words around what was found follow, so the results do not wait for them.
      const bare = Array.isArray(list.server) ? list.server.filter((m) => m.excerpt === undefined).slice(0, 25) : [];
      if (!bare.length) return;
      try {
        const { items } = await api('POST', 'search/excerpts', { q: query, items: bare.map(({ folder: path, uid }) => ({ folder: path, uid })) }, { signal });
        if (!current() || !items.length) return;
        for (const m of bare) m.excerpt = items.find((x) => x.uid === m.uid && x.folder === m.folder)?.excerpt;
        drawList();
      } catch { /* the results are there without them */ }
      return;
    }
    if (category === 'scheduled') {
      await loadScheduled(!list.loaded); // opening the list asks the mail server itself
      if (!current()) return;
      if (scheduled.error) throw scheduled.error;
      list = { ...list, items: [], total: 0, loaded: true, loadingOlder: false };
      drawList();
      return;
    }
    if (category === 'folder') {
      const pages = Math.max(1, Math.ceil(limit / FOLDER_PAGE));
      const items = [];
      let total = 0;
      for (let page = 0; page < pages; page += 1) {
        const data = await api('GET', `folder?path=${encodeURIComponent(folder)}&page=${page}`);
        items.push(...data.items);
        total = data.total;
        if ((page + 1) * FOLDER_PAGE >= total) break;
      }
      if (!current()) return;
      list = { ...list, items, total, loaded: true, loadingOlder: false };
      drawList();
      return;
    }
    const from = category === 'filed' ? `userFolder=${filed}` : category === 'tag' ? `tag=${tag}` : category === 'group' ? `group=${group}` : `category=${category}`;
    const data = await api('GET', `conversations?${from}&limit=${limit}${filterQuery()}${SUPPORT ? '' : '&plain=true'}`);
    if (!current()) return;
    list = { ...data, total: data.total ?? data.items.length, loaded: true };
    drawList();
  } catch (error) {
    if (!current()) return;
    if (background && list.loaded && error.status !== 404) { // 404: the group or folder shown is gone
      clearTimeout(retryLater);
      retryLater = setTimeout(() => { if (ui) refresh('mail'); }, 5000);
      return;
    }
    ui.rows.replaceChildren(h('li', { class: 'empty' }, error.message, ' ', h('button', { type: 'button', class: 'link', onclick: () => loadList() }, t('Try again'))));
  } finally {
    if (current() && (category === 'search' || category === 'folder' || category === 'scheduled') && !Object.keys(list.counts ?? {}).length) {
      api('GET', `conversations?category=${HOME}&limit=1${SUPPORT ? '' : '&plain=true'}`).then((d) => { if (!ui) return; list.counts = d.counts; list.tagCounts = d.tagCounts; list.folderCounts = d.folderCounts; list.groupCounts = d.groupCounts; drawCounts(); }, () => {});
    }
  }
}

function drawCounts() {
  for (const [key, { count }] of Object.entries(ui.links)) if (key !== 'scheduled') count.textContent = list.counts?.[key] || (key in CATEGORIES ? list.counts?.[key] ?? '' : '');
  // Clients waiting for us: the counts are white on a red circle, whenever there are any.
  if (SUPPORT) for (const key of ['new', 'waiting']) ui.links[key].count.classList.toggle('alert', list.counts?.[key] > 0);
  else ui.links.all.count.textContent = list.counts?.unread || ''; // a plain mail client: unread conversations
  for (const tg of tags) {
    const count = ui.tagList.querySelector(`a[href="#/tag/${tg.id}"] .count`);
    if (count) count.textContent = list.tagCounts?.[tg.id] || '';
  }
  for (const g of groups) {
    const count = ui.groupList.querySelector(`a[href="#/group/${g.id}"] .count`);
    if (count) count.textContent = groupCount(g.id);
  }
  for (const a of ui.userFolderList.querySelectorAll('a[data-folder]')) a.querySelector('.count').textContent = list.folderCounts?.[a.dataset.folder] || '';
  const waiting = SUPPORT ? (list.counts?.new ?? 0) + (list.counts?.waiting ?? 0) : list.counts?.unread ?? 0;
  document.title = waiting && notifyPref('badge') === 'on' ? `(${waiting}) eUnite Inbox` : 'eUnite Inbox';
}

// The first list after the first sign-in waits for the mail server (a minute or more for a big inbox).
// The second line shows only when the wait is longer than 2 s (CSS), so quick loads stay calm.
const waitRow = (searching) => h('li', { class: 'empty waiting-row', role: 'status' }, spinner(), searching ? t('Searching…') : t('Loading…'),
  searching ? '' : h('span', { class: 'slow' }, t('Getting your mail from the mail server. The first time can take a minute or two.')));

/** The days a search covers, from its `dates` ({after, before}: local midnights, before not included), in words. */
function datesText(dates) {
  if (!dates || (!dates.after && !dates.before)) return '';
  const day = (time) => new Date(time).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  const first = dates.after && day(dates.after);
  const last = dates.before && day(dates.before - 1);
  if (first && last) return first === last ? first : `${first} – ${last}`;
  return first ? t('from {date}', { date: first }) : t('until {date}', { date: last });
}

let drawLater = false;
function drawList() {
  if (!ui) return;
  drawCounts();
  const { category } = state;
  const searching = category === 'search';
  const inFolder = category === 'folder';
  const tag = category === 'tag' ? tagById(state.tag) : null;
  const group = category === 'group' ? groupById(state.group) : null;
  const folder = inFolder ? folders.find((f) => f.path === state.folder) : null;
  if (tag) ui.heading.replaceChildren(tagDot(tag), tag.name);
  else if (group) ui.heading.replaceChildren(icon('group'), group.name, groupFilterName(group) && h('span', { class: 'heading-filter' }, ` · ${groupFilterName(group)}`));
  else if (category === 'filed') ui.heading.replaceChildren(folderIcon(userFolders.find((f) => f.id === state.filed)), folderTitle(userFolders, state.filed));
  else if (searching) ui.heading.replaceChildren(h('span', {}, t('Results for “{query}”', { query: state.query })), list.query === state.query && datesText(list.dates) && h('span', { class: 'heading-dates' }, datesText(list.dates)));
  else if (folder?.role === 'drafts') { if (!ui.heading.querySelector('.about-drafts')) ui.heading.replaceChildren(folderName(folder), aboutDrafts()); } // not redrawn: the button keeps the focus
  else ui.heading.textContent = category === 'tag' ? t('Tag') : category === 'group' ? t('Group') : inFolder ? (folder ? folderName(folder) : state.folder) : viewOf(category).name;
  if (!list.loaded) { ui.rows.replaceChildren(waitRow(searching)); ui.more.replaceChildren(); ui.tools.hidden = true; return; }
  for (const id of [...selected]) if (!list.items.some((c) => c.id === id)) selected.delete(id);
  const active = ui.rows.contains(document.activeElement) ? document.activeElement : null;
  const focused = active?.getAttribute('href');
  const focusedButton = active?.dataset.focus;
  const filtered = state.filters.unread || state.filters.attachments;
  const empty = category === 'scheduled' ? SCHEDULED.empty : searching ? t('No conversation matches. Try a different word, a name or an email address.')
    : inFolder ? t('This folder is empty.')
      : filtered ? t('No conversation here matches the filters.')
        : category === 'filed' ? (state.filed ? t('No conversation is in this folder yet. Open one and choose Folder, or drag it here.') : t('Every conversation is in a folder.'))
        : category === 'tag' ? t('No conversation has this tag. Open a conversation and choose Tags to add it.')
          : category === 'group' && groupFilterName(group ?? {}) ? t('No conversation in this group matches its filter, “{filter}”, right now. Edit the group to change the filter.', { filter: groupFilterName(group) })
            : category === 'group' ? t('No conversation with these domains or addresses yet. Edit the group to add more.') : viewOf(category).empty;
  const rows = category === 'scheduled' ? scheduled.items.map((m) => scheduledRow(m, /^\d+$/.test(m.id) && `${base()}/m/${m.id}`, scheduledAction)) : list.items.map(inFolder ? folderRow : conversationRow);
  if (searching) {
    if (list.server === null) rows.push(h('li', { class: 'section-head', role: 'status' }, t('Searching the mail text on the mail server…')));
    else if (list.server instanceof Error) rows.push(h('li', { class: 'section-head problem' }, `${t('The mail server could not search the mail text.')} ${list.server.message}`));
    else {
      const found = serverShown();
      if (found.length) rows.push(h('li', { class: 'section-head' }, t('Also in the mail text')), ...found.map(resultRow));
      if (list.serverLimited) rows.push(h('li', { class: 'section-head search-limit', role: 'note' }, t('The mail server found more: these are its newest 100. Add words, a sender or a date to find older mail.')));
    }
  }
  const nothing = !rows.length || (searching && !list.items.length && Array.isArray(list.server) && !serverShown().length && !list.serverLimited);
  const scope = searching && scopeOf(state.query);
  drawLater = !placeRows(ui.rows, [...(scope ? [scopeRow(scope)] : []), ...(nothing ? [h('li', { class: 'empty' }, empty)] : rows)], ui.rows.querySelector('.is-dragged'));
  if (drawLater) return; // a row being dragged has changed: once the drag ends
  if (focused) [...ui.rows.querySelectorAll('a')].find((a) => a.getAttribute('href') === focused)?.focus();
  if (focusedButton) ui.rows.querySelector(`[data-focus="${focusedButton}"]`)?.focus();
  const more = inFolder ? () => { state.limit = list.items.length + FOLDER_PAGE; loadList(); } : () => { state.limit += PAGE; loadList(); };
  ui.more.replaceChildren(list.total > list.items.length
    ? h('button', { type: 'button', onclick: more }, t('Show more ({n} left)', { n: list.total - list.items.length })) : '',
  list.loadingOlder && !searching && !inFolder ? h('p', { class: 'loading-older', role: 'status' }, t('Loading older mail…')) : '');
  drawSelection();
  syncPicks();
}

const terms = () => (state.category === 'search' ? list.terms ?? [] : []);

/** A row outlives changes that do not show (a new mail in the same minute), so what it acts on is looked up when it acts. */
const latest = (c) => list.items.find((x) => x.id === c.id) ?? c;

function conversationRow(c) {
  const waited = Date.now() - c.since;
  // New and Waiting: when the client wrote, and above it how long they have waited since.
  const lead = SUPPORT && unanswered(c.status) && h('span', { class: 'lead' },
    h('time', { class: 'sent', datetime: new Date(c.since).toISOString() }, sentDate(c.since)),
    h('time', { class: 'sent-short', 'aria-hidden': 'true', title: sentDate(c.since) }, sentShort(c.since)),
    h('span', { class: `wait heat-${heat(waited)}` }, h('span', { 'aria-hidden': 'true' }, shortSpan(waited)), h('span', { class: 'sr' }, t('Waiting {time}.', { time: longSpan(waited) }))));
  const chips = c.tags.filter((id) => !(state.category === 'tag' && id === state.tag)).map(tagById).filter(Boolean).map((tg) => tagChip(tg));
  const where = ['tag', 'group', 'all', 'search'].includes(state.category) && c.status !== 'waiting' && SUPPORT && h('span', { class: 'badge' }, viewOf(c.status).short); // New keeps its badge, next to the wait
  const pick = h('input', { type: 'checkbox', class: 'pick', 'aria-label': t('Select {subject}', { subject: subjectOf(c.subject) }), onclick: (e) => tick(e, c) });
  const when = !SUPPORT ? h('time', {}, shortDate(c.lastAt)) : c.status === 'snoozed' ? h('time', { class: 'wake', title: t('Comes back') }, wakeText(c.since)) : !unanswered(c.status) && h('time', {}, shortDate(c.lastAt));
  return h('li', { 'data-id': c.id }, pick, h('a', { href: `${base()}/${c.id}`, class: `row${c.unread ? ' unread' : ''}`, draggable: 'true', ondragstart: (e) => startDrag(e, latest(c)), ondragend: endDrag },
    h('span', { class: 'row-text' },
      h('span', { class: 'row-top' }, h('span', { class: 'row-who' }, marked(peopleNames(c.people), terms())), h('span', { class: 'row-count' }, c.count > 1 && [h('span', { 'aria-hidden': 'true' }, String(c.count)), h('span', { class: 'sr' }, t('{n} mails', { n: c.count }))]), c.unread && h('span', { class: 'sr' }, t('Unread.')), when),
      h('span', { class: 'row-subject' }, marked(subjectOf(c.subject), terms())),
      h('span', { class: 'row-meta' }, where, h('span', { class: 'row-mails' }, t('{n} mails', { n: c.count })), c.hasAttachments && h('span', { class: 'icon icon-attach', title: t('Has attachments'), 'aria-label': t('with attachment'), role: 'img' }), chips)),
    lead));
}

/** A mail in a folder as it is on the mail server. */
function folderRow(m) {
  const role = folderRole();
  const target = m.conversationId ? String(m.conversationId) : `m/${m.uid}`;
  const unread = !m.seen && !m.mine;
  const who = m.mine || role === 'sent' || role === 'drafts' ? t('To {names}', { names: peopleNames(m.to) || t('(no recipient)') }) : personName(m.from);
  return h('li', {}, h('a', { href: `${base()}/${target}`, class: `row folder-row${unread ? ' unread' : ''}` }, h('span', { class: 'row-text' },
    h('span', { class: 'row-top' }, h('span', { class: 'row-who' }, who), unread && h('span', { class: 'sr' }, t('Unread.')), h('time', {}, shortDate(m.receivedAt))),
    h('span', { class: 'row-subject' }, subjectOf(m.subject)),
    m.hasAttachments && h('span', { class: 'row-meta' }, h('span', { class: 'icon icon-attach', title: t('Has attachments'), 'aria-label': t('with attachment'), role: 'img' })))));
}

// ---- schedule send: mails the mail server sends later ----

/** `fresh` asks the mail server itself, not the answer the app kept for half a minute. */
async function loadScheduled(fresh = false) {
  if (!settings?.canSchedule) return;
  try { scheduled = { items: (await api('GET', `scheduled${fresh ? '?fresh=true' : ''}`)).items, error: null }; } catch (error) { scheduled = { ...scheduled, error }; }
  if (!ui) return;
  const { count } = ui.links.scheduled;
  count.textContent = scheduled.items.length || '';
  count.classList.toggle('alert', scheduled.items.some((m) => isLate(m))); // a mail that did not go out must be seen
  thread?.showScheduled(scheduled.items);
  closeGone();
}

/** The waiting mail that is being read has gone out or was cancelled: its conversation takes its place, or nothing. */
function closeGone() {
  const { open } = state;
  if (scheduled.error || open?.folder !== SCHEDULED_FOLDER || scheduled.items.some((m) => m.id === String(open.uid))) return;
  if (thread?.answers) { go(`${base()}/${thread.answers}`); return; }
  // Not through go(): that would close a Compose mail window that Cancel has just opened.
  history.replaceState(null, '', base());
  shownAddress = base();
  state.open = null;
  thread = null;
  ui.shell.classList.remove('is-reading');
  ui.reading.replaceChildren(placeholder(t('Choose a conversation to read it.')));
  drawSelection();
}

function scheduledNow({ id, at, warnings, conversationId = null }) {
  const undo = { label: t('Undo'), run: () => scheduledAction('cancel', { id, conversationId }) };
  toast(warnings.length ? `${t('Scheduled for {time}', { time: wakeText(at) })}. ${warnings.map(serverText).join(' ')}` : t('Scheduled for {time}', { time: wakeText(at) }), undo);
  refresh();
}

/** Change time, Send now and Cancel, from the Scheduled list and from the conversation. */
async function scheduledAction(kind, m, anchor) {
  const path = `scheduled/${encodeURIComponent(m.id)}`;
  const run = async (work) => { try { await work(); } catch (error) { toast(error.message); } refresh(); };
  if (kind === 'time') {
    pickSendTime((at) => run(async () => {
      await api('POST', `${path}/time`, { at });
      toast(t('Scheduled for {time}', { time: wakeText(at) }));
    }), m.at);
  } else if (kind === 'now') run(async () => { await api('POST', `${path}/time`, { now: true }); toast(t('Sending…')); });
  else run(async () => {
    const { key, kept, files, saved } = await api('DELETE', path);
    if (saved) { toast(t('Cancelled. The mail is back in Drafts.'), { label: t('Open'), run: () => go(draftAddress(saved)) }); return; }
    toast(kept ? files ? t('Cancelled. Your text is back; attach the files again.') : t('Cancelled. Your text is back.')
      : key ? t('Cancelled. You have another draft there already, so this mail is only in Trash.') : t('Cancelled. The mail is in Trash.'));
    if (kept) resumeDraft(key, m.conversationId);
  });
}

let toResume = null; // the draft to open once its conversation is on the screen
/** Opens what was written, where it was written. */
function resumeDraft(key, conversationId) {
  if (key === 'new') { go(`${base()}/new`); return; }
  if (key.startsWith('mails:')) { showNewMail({ to: [], draft: key }); return; } // the mails to forward are in the draft
  if (key.startsWith('new:')) { showNewMail({ to: key.slice(4).split(',') }); return; }
  if (!conversationId) return; // a forward: its draft is there when the agent forwards that mail again
  if (thread?.data?.id === conversationId) { thread.resumeReply(key); return; }
  toResume = { key, conversationId };
  go(`${base()}/${conversationId}`);
}

// ---- folders on the mail server, below the categories ----

const FOLDERS_OPEN = 'eunite-inbox-more-folders';
async function loadFolders() {
  try { folders = (await api('GET', 'folders')).items; foldersLoaded = true; } catch { return; }
  drawFolders();
  loadInboxTotal();
}

// The number of mails in the inbox, at the right of its row. Asked again after each fetch, at most every 2 seconds (a call too soon waits, never lost).
let inboxTotal = null;
let inboxAsked = 0;
const showInboxTotal = () => { for (const el of document.querySelectorAll('.inbox-total')) el.textContent = inboxTotal === null ? '' : inboxTotal.toLocaleString(lang()); };
let inboxLater = null;
async function loadInboxTotal() {
  if (!ui || !folders.some((f) => f.role === 'inbox')) return;
  const wait = inboxAsked + 2000 - Date.now();
  if (wait > 0) { inboxLater ??= setTimeout(() => { inboxLater = null; loadInboxTotal(); }, wait); return; } // too soon: once more, a little later
  inboxAsked = Date.now();
  try { inboxTotal = (await api('GET', 'folders/counts')).inbox; } catch { return; }
  showInboxTotal();
}

function drawFolders() {
  if (!ui) return;
  const order = ['inbox', 'sent', 'drafts', 'junk', 'trash', 'archive'];
  const known = folders.filter((f) => f.role).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  const own = folders.filter((f) => !f.role).sort((a, b) => a.path.localeCompare(b.path));
  const ICONS = { inbox: 'inbox', sent: 'send', drafts: 'edit', junk: 'spam', trash: 'trash', archive: 'archive' };
  const item = (f) => {
    const link = h('a', { href: `#/folder/${encodeURIComponent(f.path)}`, class: 'nav-item small-item folder-item', title: folderName(f), onclick: closeDrawer },
      icon(ICONS[f.role] ?? 'folder'), h('span', { class: 'nav-label' }, folderName(f)), f.role === 'inbox' && h('span', { class: 'count inbox-total' }));
    if (state.category === 'folder' && state.folder === f.path) link.setAttribute('aria-current', 'page');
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
  ui.folderList.replaceChildren(...known.map(item), toggle ? h('li', {}, toggle, ownList) : '');
  showInboxTotal();
  if (state.category === 'folder' && list.loaded) drawList(); // the heading may now have the folder's name
}

// ---- connection to the mail server ----

let appDown = false;
let downTimer = 0;
function appReachable(up) {
  clearTimeout(downTimer);
  if (up) { appDown = false; drawBanner(); return; }
  downTimer = setTimeout(() => { appDown = true; drawBanner(); }, 4000); // a short blip is not worth a banner
}
function drawBanner() {
  if (!ui) return;
  ui.banner.hidden = online && !appDown;
  ui.banner.textContent = appDown ? t('No connection to eUnite Inbox. Trying again…')
    : t('The mail server is not reachable. Reconnecting… New mail may be missing until then.');
}

// ---- drag a conversation onto a category in the sidebar ----

const DRAG_TYPE = 'application/x-eunite-conversation';
const DROP_TARGETS = ['waiting', 'done', 'other']; // New and Responded come only from the mail itself, as with the move buttons

function startDrag(event, c) {
  dragged = c;
  const { dataTransfer } = event;
  dataTransfer.clearData(); // no link: dropped anywhere else, nothing happens
  dataTransfer.setData(DRAG_TYPE, String(c.id));
  dataTransfer.setData('text/plain', subjectOf(c.subject));
  dataTransfer.effectAllowed = 'move';
  const ghost = h('div', { class: 'drag-ghost' }, subjectOf(c.subject));
  document.body.append(ghost);
  dataTransfer.setDragImage(ghost, 16, 16);
  setTimeout(() => ghost.remove());
  event.currentTarget.classList.add('is-dragged');
  ui.shell.classList.add('dragging');
}

function endDrag(event) {
  dragged = null;
  event.currentTarget.classList.remove('is-dragged');
  ui?.shell.classList.remove('dragging');
  for (const el of ui?.shell.querySelectorAll('.drop-over') ?? []) el.classList.remove('drop-over');
  if (drawLater) drawList();
}

// ---- the agent's folders in the sidebar: Unfiled, then the tree; one folder per conversation ----

const OPEN_FOLDERS = 'eunite-inbox-open-folders';
const FOLDER_TYPE = 'application/x-eunite-folder';
let movingFolder = null; // the id of the folder row being dragged
const openFolders = (() => { try { return new Set(JSON.parse(localStorage.getItem(OPEN_FOLDERS)) ?? []); } catch { return new Set(); } })();
const keepOpen = () => { try { localStorage.setItem(OPEN_FOLDERS, JSON.stringify([...openFolders])); } catch { /* not remembered */ } };

/** Expands the folders above this one, so the one being read shows in the tree. */
function revealFolder(id) {
  const above = folderPath(userFolders, id).slice(0, -1).filter((f) => !openFolders.has(f.id));
  if (!above.length) return;
  for (const f of above) openFolders.add(f.id);
  keepOpen();
  drawUserFolders();
}

async function loadUserFolders() {
  try { userFolders = await sidebarItems('user-folders'); } catch { return; }
  drawUserFolders();
  if (state.category === 'filed' && list.loaded) drawList(); // the heading is the folder's path
}

function drawUserFolders() {
  if (!ui) return;
  const listEl = ui.userFolderList;
  const focused = listEl.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  const row = (folder, depth, children) => {
    const id = folder?.id ?? 0;
    const name = folder?.name ?? t('Unfiled');
    const link = h('a', { href: `#/my-folder/${id}`, class: 'nav-item tag-item folder-row-item', title: folder ? folderTitle(userFolders, id) : t('Conversations in no folder'), 'data-focus': `link-${id}`, 'data-folder': String(id), onclick: closeDrawer, draggable: 'false' },
      folderIcon(folder), h('span', { class: 'nav-label' }, name), h('span', { class: 'count' }, list.folderCounts?.[id] || ''));
    if (state.category === 'filed' && state.filed === id) link.setAttribute('aria-current', 'page');
    const open = openFolders.has(id);
    const toggle = children && h('button', { type: 'button', class: 'folder-toggle', 'data-focus': `toggle-${id}`, 'aria-expanded': String(open), 'aria-label': t('Folders inside {name}', { name }),
      onclick: () => { if (open) openFolders.delete(id); else openFolders.add(id); keepOpen(); drawUserFolders(); } }, icon('chevron'));
    const more = folder && h('button', { type: 'button', class: 'icon-button small tag-more', 'data-focus': `more-${id}`, title: t('Options for {name}', { name }), 'aria-label': t('Options for folder {name}', { name }),
      onclick: (e) => openMenu(e.currentTarget, t('Folder {name}', { name }), [
        folderPath(userFolders, id).length < 8 && { label: t('New folder inside'), icon: 'plus', run: () => newFolder(id) },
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
  listEl.replaceChildren(row(null, 0, false), ...folderTree(userFolders, openFolders).map((x) => row(x.folder, x.depth - 1, x.children))); // top folders stand level with Unfiled, not inside it
  if (focused) listEl.querySelector(`[data-focus="${focused}"]`)?.focus();
}

const levelOf = (parent) => userFolders.filter((f) => f.parent === parent);

/** Puts a level's folders in this order, on screen at once and on the server. */
async function orderFolders(parent, level) {
  let at = 0;
  userFolders = userFolders.map((f) => (f.parent === parent ? level[at++] : f));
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
    for (const x of ui.userFolderList.querySelectorAll('.drop-before, .drop-after')) x.classList.remove('drop-before', 'drop-after');
  };
  const kind = (e) => {
    if (dragged && e.dataTransfer.types.includes(DRAG_TYPE)) return 'inside';
    const moving = movingFolder && e.dataTransfer.types.includes(FOLDER_TYPE) && userFolders.find((f) => f.id === movingFolder);
    if (!moving || moving.id === folderId) return null;
    if (folder && moving.parent === folder.parent) {
      const box = li.getBoundingClientRect();
      const part = (e.clientY - box.top) / box.height;
      if (part < .3) return 'before';
      if (part > .7) return 'after';
    }
    return canMove(userFolders, moving.id, folderId) ? 'inside' : null;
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
    if (dragged) {
      const c = dragged;
      dragged = null;
      fileConversations(selected.has(c.id) ? chosen() : [c], folderId); // a ticked row takes the other ticked ones along
      return;
    }
    const moving = userFolders.find((f) => f.id === movingFolder);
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

async function newFolder(parent) {
  const folder = await editFolder({ parent, folders: userFolders });
  if (!folder) return null;
  if (parent) openFolders.add(parent);
  keepOpen();
  toast(t('Folder “{name}” created', { name: folder.name }));
  await loadUserFolders();
  return folder;
}

async function changeFolder(folder) {
  if (await editFolder({ folder, folders: userFolders })) await loadUserFolders();
}

async function moveUserFolder(folder) {
  if (!(await moveFolderDialog(folder, userFolders))) return;
  await loadUserFolders();
  revealFolder(folder.id);
}

async function removeFolder(folder) {
  const gone = state.category === 'filed' && folderPath(userFolders, state.filed).some((f) => f.id === folder.id);
  if (!(await deleteFolder(folder, userFolders))) return;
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
  toast(t('{n} conversations moved to {where}', { n: moved.length, where: folderTitle(userFolders, folderId) }), { label: t('Undo'), run: undo });
  if (state.category === 'filed' && moved.some((c) => c.id === state.open?.id)) go(base());
  refresh();
}

/** The folder picker, for the open conversation or the ticked ones. */
function chooseFolder(anchor, items) {
  const places = new Set(items.map((c) => c.userFolder ?? 0));
  pickFolder(anchor, {
    folders: userFolders,
    current: places.size === 1 ? [...places][0] : undefined,
    onPick: (id) => fileConversations(items, id),
    onCreate: () => newFolder(null),
  });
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

function acceptDrops(element, to) {
  const accepts = (e) => dragged && dragged.status !== to && e.dataTransfer.types.includes(DRAG_TYPE);
  element.addEventListener('dragover', (e) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    element.classList.add('drop-over');
  });
  element.addEventListener('dragleave', () => element.classList.remove('drop-over'));
  element.addEventListener('drop', (e) => {
    if (!accepts(e)) return;
    e.preventDefault();
    element.classList.remove('drop-over');
    const c = dragged;
    dragged = null;
    move(c, to);
  });
}

// ---- ticking conversations for batch actions ----

const newMail = () => go(`${state.category === 'search' ? `#/${HOME}` : base()}/new`);
const chosen = () => list.items.filter((c) => selected.has(c.id));

function syncPicks() {
  [...ui.rows.children].forEach((li) => {
    const box = li.querySelector('.pick');
    if (!box) return;
    const on = selected.has(Number(li.dataset.id));
    li.classList.toggle('is-picked', on);
    box.checked = on;
  });
  drawTools();
}

function tick(event, c) {
  const at = list.items.findIndex((x) => x.id === c.id);
  const on = event.target.checked;
  if (event.shiftKey && lastTicked !== null) {
    const [from, to] = [lastTicked, at].sort((a, b) => a - b);
    for (const x of list.items.slice(from, to + 1)) { if (on) selected.add(x.id); else selected.delete(x.id); }
  } else if (on) selected.add(c.id); else selected.delete(c.id);
  lastTicked = at;
  syncPicks();
}

function drawTools() {
  const filtered = state.filters.unread || state.filters.attachments;
  const shown = state.category !== 'folder' && state.category !== 'scheduled' && list.loaded && (list.items.length > 0 || filtered || (state.category === 'search' && Array.isArray(list.server) && list.server.length > 0));
  ui.tools.hidden = !shown;
  if (!shown) return;
  const n = selected.size;
  const all = h('input', { type: 'checkbox', 'aria-label': t('Select all conversations in the list'), checked: n > 0 && n === list.items.length,
    onchange: (e) => { selected.clear(); lastTicked = null; if (e.target.checked) for (const c of list.items) selected.add(c.id); syncPicks(); } });
  all.indeterminate = n > 0 && n < list.items.length;
  const moveTargets = [['waiting', t('Move to Waiting')], ['other', t('Move to Other')]].filter(([to]) => to !== state.category);
  ui.tools.replaceChildren(all, ...(n ? [
    h('span', { class: 'picked-count' }, t('{n} selected', { n })),
    SUPPORT && state.category !== 'done' && h('button', { type: 'button', class: 'tool', onclick: () => bulkMove('done') }, t('Mark done')),
    SUPPORT && h('button', { type: 'button', class: 'tool', 'aria-haspopup': 'true', onclick: (e) => openMenu(e.currentTarget, t('Move to'), moveTargets.map(([to, label]) => ({ label, run: () => bulkMove(to) }))) }, t('Move to…')),
    h('button', { type: 'button', class: 'tool', 'aria-haspopup': 'dialog', onclick: (e) => bulkTags(e.currentTarget) }, t('Tags')),
    h('button', { type: 'button', class: 'tool tool-folder', 'aria-haspopup': 'dialog', onclick: (e) => chooseFolder(e.currentTarget, chosen()) }, t('Folder')),
    h('button', { type: 'button', class: 'tool', 'aria-haspopup': 'dialog', title: t('Forward the selected conversations in one mail'), onclick: bulkForward }, t('Forward')),
    h('button', { type: 'button', class: 'tool tool-more', 'aria-haspopup': 'true', 'aria-label': t('More actions'), title: t('More actions'), onclick: (e) => openMenu(e.currentTarget, t('More actions'), [
      { label: t('Mark as read'), run: () => bulkRead(true) }, { label: t('Mark as unread'), run: () => bulkRead(false) },
      SUPPORT && { label: t('Snooze…'), icon: 'snooze', run: () => snoozeMenu(ui.tools.querySelector('.tool-more'), (until) => bulkMove('snoozed', until)) },
      { label: t('Report spam'), icon: 'spam', run: () => bulkMail('junk') },
      { label: t('Delete'), icon: 'trash', danger: true, run: () => bulkMail('trash') },
      { label: t('Clear selection'), run: () => { selected.clear(); syncPicks(); } },
    ].filter(Boolean)) }, icon('more')),
  ] : filterButtons()));
}

/** Unread only, with attachments only, and the order. Applied by the server, so they cover the whole list. */
function filterButtons() {
  const { filters } = state;
  const shown = listKey(state);
  const oldestFirst = (usual(shown) === 'oldest') !== filters.reverse;
  const toggle = (key, label, extra = {}) => h('button', { type: 'button', class: 'tool filter', 'aria-pressed': String(!!filters[key]), ...extra,
    onclick: () => { if (key === 'reverse') keepOrder(settings.email, shown, oldestFirst ? 'newest' : 'oldest'); state.filters = { ...filters, [key]: !filters[key] }; state.limit = PAGE; loadList(); } }, label);
  return [h('span', { class: 'filters', role: 'group', 'aria-label': t('Show and sort') },
    toggle('unread', t('Unread')), toggle('attachments', icon('attach'), { 'aria-label': t('With attachments'), title: t('With attachments') }),
    toggle('reverse', [icon(oldestFirst ? 'sort-up' : 'sort-down'), oldestFirst ? t('Oldest first') : t('Newest first')], { 'aria-label': oldestFirst ? t('Sort: oldest first. Click to turn around.') : t('Sort: newest first. Click to turn around.'), 'aria-pressed': null }))];
}

const undoTo = (c) => (c.reason === 'manual' && c.status !== 'responded' && !(c.status === 'snoozed' && c.since <= Date.now()) ? c.status : 'auto');
const undoUntil = (c) => (c.status === 'snoozed' ? c.since : undefined); // a snooze comes back with its wake time
const MOVED_MANY = { done: '{n} conversations marked done', waiting: '{n} conversations moved to Waiting', other: '{n} conversations moved to Other', snoozed: '{n} conversations snoozed' };

async function bulkMove(to, until) {
  const items = chosen().filter((c) => c.status !== to || to === 'snoozed');
  if (!items.length) return;
  const results = await Promise.allSettled(items.map((c) => api('POST', `conversations/${c.id}/move`, { to, lastId: c.lastId, until })));
  const moved = items.filter((_, i) => results[i].status === 'fulfilled');
  const failed = items.length - moved.length;
  selected.clear();
  const undo = async () => {
    await Promise.allSettled(moved.map((c) => api('POST', `conversations/${c.id}/move`, { to: undoTo(c), lastId: c.lastId, until: undoUntil(c) })));
    refresh('mail');
  };
  toast(`${t(MOVED_MANY[to], { n: moved.length })}${failed ? `. ${t('{n} could not be moved.', { n: failed })}` : ''}`, moved.length ? { label: t('Undo'), run: undo } : undefined);
  if (state.open?.id && moved.some((c) => c.id === state.open.id) && state.category !== 'all') go(base());
  refresh('mail');
}

// ---- delete and spam: the mails move to Trash or Junk on the mail server ----

const MAIL_MOVED = { trash: 'Moved to Trash', junk: 'Reported as spam', inbox: 'Moved to the inbox', delete: 'Deleted for good' }; // translated when shown

/** @param target {ids} for whole conversations or {items} for mails. Resolves true when moved. */
async function moveMail(target, to) {
  try {
    const { moved } = await api('POST', 'mail/move', { ...target, to });
    // Undo moves each mail back where it came from; it needs the new uids, which most servers give.
    const back = moved.length && moved.every((m) => m.uid) ? async () => {
      const groups = new Map();
      for (const m of moved) groups.set(m.from, [...(groups.get(m.from) ?? []), { folder: m.folder, uid: m.uid }]);
      try { for (const [from, items] of groups) await api('POST', 'mail/move', { items, to: from }); } catch (error) { toast(error.message); }
      refresh();
    } : null;
    toast(t(MAIL_MOVED[to] ?? 'Moved'), back ? { label: t('Undo'), run: back } : undefined);
    loadFolders(); // Trash or Junk may have just been made
    return true;
  } catch (error) { toast(error.message); return false; }
}

const confirmForever = () => new Promise((resolve) => {
  let yes = false;
  openDialog({ title: t('Delete this mail for good?'), body: h('p', {}, t('It is removed from the mail server and cannot be brought back.')), submit: t('Delete for good'), danger: true,
    onSubmit: () => { yes = true; }, onClose: () => resolve(yes) });
});

/** From the ⋯ menu of an open conversation or mail. */
async function mailAction(kind, data) {
  const to = { delete: 'trash', spam: 'junk', notspam: 'inbox', restore: 'inbox', forever: 'delete' }[kind];
  if (to === 'delete' && !(await confirmForever())) return;
  const whole = !!data.status;
  if (!(await moveMail(whole ? { ids: [data.id] } : { items: data.messages.map((m) => ({ folder: m.folder, uid: m.uid })) }, to))) return;
  if (whole && state.category !== 'folder') openNext(data.id); else { go(base()); refresh(); }
}

async function bulkMail(to) {
  const ids = chosen().map((c) => c.id);
  selected.clear();
  if (await moveMail({ ids }, to) && state.open?.id && ids.includes(state.open.id)) go(base());
  refresh();
}

/** One new mail with every mail of the ticked conversations attached, each as it came (.eml). */
async function bulkForward() {
  const items = chosen();
  if (!items.length) return;
  const ids = items.map((c) => c.id);
  let mails;
  try { ({ items: mails } = await api('POST', 'conversations/mails', { ids })); } catch (error) { toast(error.message); return; }
  showNewMail({
    to: [], mails, title: t('Forward {n} mails', { n: mails.length }), draft: `mails:${[...ids].sort((a, b) => a - b).join(',')}`,
    subject: `${forwarded(items[0].subject)}${items.length > 1 ? ` (+${items.length - 1} more)` : ''}`, // goes to clients, so English
    onGone: () => { selected.clear(); syncPicks(); },
  });
}

async function bulkRead(seen) {
  const ids = chosen().map((c) => c.id);
  try {
    await api('POST', 'conversations/read', { ids, seen });
    toast(seen ? t('{n} conversations marked read', { n: ids.length }) : t('{n} conversations marked unread', { n: ids.length }));
  } catch (error) { toast(error.message); }
  selected.clear();
  refresh();
}

function bulkTags(anchor) {
  const items = chosen();
  const onAll = tags.filter((tg) => items.every((c) => c.tags.includes(tg.id))).map((tg) => tg.id);
  let current = new Set(onAll);
  pickTags(anchor, {
    tags, selected: onAll,
    onCreate: (name) => newTag(name),
    async onChange(ids) {
      const next = new Set(ids);
      const added = [...next].filter((id) => !current.has(id));
      const removed = [...current].filter((id) => !next.has(id));
      try {
        await Promise.all(chosen().map((c) => {
          const set = new Set(c.tags);
          for (const id of added) set.add(id);
          for (const id of removed) set.delete(id);
          return api('PUT', `conversations/${c.id}/tags`, { tags: [...set] });
        }));
        current = next;
        await loadList();
      } catch (error) { toast(error.message); throw error; }
    },
  });
}

/** From the open conversation: unread again (back to the list), or read. */
async function toggleUnread(c) {
  const seen = !!c.unread;
  try {
    await api('POST', 'conversations/read', { ids: [c.id], seen });
    toast(seen ? t('Marked read') : t('Marked unread'));
    if (!seen) go(base());
    refresh('mail');
  } catch (error) { toast(error.message); }
}

// ---- notice new mail while the window is in the background ----

/** Looks at the unread New and Waiting conversations; one that was not there before is new mail. */
async function checkArrivals() {
  if (!ui) return;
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

// ---- keyboard ----

function step(delta) {
  const items = state.category === 'search' ? [] : list.items;
  if (!items.length) return false;
  const at = items.findIndex((c) => c.id === state.open?.id);
  const next = items[at < 0 ? (delta > 0 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, at + delta))];
  go(`${base()}/${next.id}`);
  requestAnimationFrame(() => ui.rows.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }));
}

function focusRow(delta) {
  const row = document.activeElement?.closest?.('.rows li');
  if (!row || document.activeElement.tagName !== 'A') return false;
  const next = delta > 0 ? row.nextElementSibling : row.previousElementSibling;
  next?.querySelector('a')?.focus();
}

installShortcuts({
  d: () => step(1), e: () => step(-1),
  ArrowDown: () => focusRow(1), ArrowUp: () => focusRow(-1),
  x: () => {
    const c = list.items.find((x) => x.id === state.open?.id);
    if (!c) return false;
    if (selected.has(c.id)) selected.delete(c.id); else selected.add(c.id);
    syncPicks();
  },
  g: () => !SUPPORT ? false : (selected.size ? bulkMove('done') : thread?.data?.status && thread.data.status !== 'done' ? move(thread.data, 'done') : false),
  w: () => (thread?.data?.status ? toggleUnread({ ...thread.data, unread: false }) : false),
  r: () => (thread ? thread.write('reply') : false),
  a: () => (thread ? thread.write('all') : false),
  f: () => (selected.size ? bulkForward() : thread ? thread.write('forward') : false),
  c: () => newMail(),
  v: () => {
    const button = selected.size ? ui.tools.querySelector('.tool-folder') : thread?.data?.status ? thread.folderButton : null;
    if (!button) return false;
    button.click();
  },
  s: () => ui.search.focus(),
  q: () => showShortcuts(),
}, () => !!ui);

// ---- fetching ----

function drawLastFetch() {
  if (!ui) return;
  const ago = lastSync ? Date.now() - lastSync : null;
  ui.lastFetch.textContent = ago === null ? t('Not fetched yet') : t('Last fetch: {when}', { when: ago < 60_000 ? t('just now') : shortSpan(ago) });
  ui.lastFetch.title = lastSync ? new Date(lastSync).toLocaleString(dateLocale()) : '';
}
setInterval(drawLastFetch, 15_000);

/** Reads the mail server now. Spins for at least half a second, so the click is seen to do something. */
async function fetchNow() {
  const button = ui.fetch;
  if (button.getAttribute('aria-busy')) return;
  button.setAttribute('aria-busy', 'true');
  try {
    const [result] = await Promise.all([api('POST', 'sync'), new Promise((r) => setTimeout(r, 500))]);
    lastSync = result.lastSync;
    drawLastFetch();
    await refresh();
  } catch (error) { toast(error.message); } finally { button.removeAttribute('aria-busy'); }
}

function resultRow(m) {
  const target = m.conversationId ? String(m.conversationId) : `${m.folder.split('/').map(encodeURIComponent).join('/')}/${m.uid}`;
  return h('li', {}, h('a', { href: `${base()}/${target}`, class: 'row' }, h('span', { class: 'row-text' },
    h('span', { class: 'row-top' }, h('span', { class: 'row-who' }, marked(m.mine ? t('To {names}', { names: peopleNames(m.to) }) : personName(m.from), terms())), h('time', {}, shortDate(m.receivedAt))),
    h('span', { class: 'row-subject' }, marked(subjectOf(m.subject), terms())),
    m.excerpt && h('span', { class: 'row-excerpt' }, marked(m.excerpt, terms())))));
}

/**
 * A search typed while a group or a tag is open looks in it, unless it already says where to look.
 * The results then offer to search all mail instead (scopeRow).
 */
function scoped(text) {
  if (!text || scopeOf(text)) return text;
  const group = state.category === 'group' && groupById(state.group);
  const tag = state.category === 'tag' && tagById(state.tag);
  if (group) return `group:${quoteValue(group.name)} ${text}`;
  if (tag) return `tag:${quoteValue(tag.name)} ${text}`;
  return text;
}

/** The choices for the Category, Group and Tag menus of Search options. */
const searchLists = () => ({
  categories: SUPPORT ? [...Object.entries(CATEGORIES).map(([key, c]) => [key, c.short]), ['snoozed', SNOOZED.short]] : [],
  groups: groups.map((g) => g.name), tags: tags.map((tg) => tg.name),
});

/** "Searching in the group HRBP only" with a way out to all mail. */
function scopeRow(scope) {
  const where = [scope.group && t('the group “{name}”', { name: scope.group }), scope.tag && t('the tag “{name}”', { name: scope.tag }),
    scope.in && t('“{name}”', { name: viewOf(scope.in)?.name ?? scope.in })].filter(Boolean).join(', ');
  const all = withoutScope(state.query).trim();
  return h('li', { class: 'section-head search-scope' }, h('span', {}, t('Searching in {where} only.', { where })),
    all.length >= 2 && h('button', { type: 'button', class: 'link', onclick: () => go(`#/search/${encodeURIComponent(all)}`) }, t('Search all mail')));
}

/** The mail server's results, through the list's own filters (Unread, With attachments, the order). */
function serverShown() {
  if (!Array.isArray(list.server)) return [];
  const { unread, attachments, reverse } = state.filters;
  const kept = list.server.filter((m) => (!unread || (!m.seen && !m.mine)) && (!attachments || m.hasAttachments));
  return reverse ? [...kept].reverse() : kept;
}

function drawSelection() {
  for (const a of ui.rows.querySelectorAll('a')) {
    if (state.open && a.getAttribute('href') === location.hash) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  }
}

// ---- reading pane ----

const placeholder = (text) => h('p', { class: 'placeholder' }, text);

async function showOpen() {
  thread = null;
  const { open } = state;
  if (!open) { closeNewMail(); ui.reading.replaceChildren(placeholder(t('Choose a conversation to read it.'))); return; }
  if (open.compose) { ui.reading.replaceChildren(placeholder(t('Choose a conversation to read it.'))); showNewMail(); return; }
  closeNewMail();
  const view = new ThreadView({ settings: { ...settings, support: SUPPORT }, onScheduled: scheduledNow, onScheduledAction: scheduledAction, onSaved: draftSaved, onContinue: continueDraft, onMove: move, onBack: () => go(base()), onSent: sent, tagById, onPickTags: chooseTags, onSetTags: setTags, onUnread: toggleUnread, onAction: mailAction, onMailto: showNewMail, userFolder: (id) => userFolders.find((f) => f.id === id), onPickFolder: (anchor, c) => chooseFolder(anchor, [c]), role: open.id ? null : open.folder === SCHEDULED_FOLDER ? 'scheduled' : folders.find((f) => f.path === open.folder)?.role ?? null });
  thread = view;
  // A conversation is here in a few milliseconds: only a wait long enough to notice says so, instead of a flash each time.
  const slow = setTimeout(() => { if (thread === view && ui) ui.reading.replaceChildren(placeholder(t('Loading…'))); }, 150);
  try {
    const data = open.id ? await api('GET', `conversations/${open.id}`) : await loadSingle(open);
    if (thread !== view) return;
    view.update(data);
    view.showScheduled(scheduled.items);
    ui.reading.replaceChildren(view.element);
    ui.reading.scrollTop = 0;
    view.title.focus({ preventScroll: true });
    if (toResume && toResume.conversationId === open.id) view.resumeReply(toResume.key);
    toResume = null;
  } catch (error) {
    if (thread === view && ui) ui.reading.replaceChildren(h('div', { class: 'placeholder' }, h('p', {}, error.message), h('button', { type: 'button', onclick: () => go(base()) }, t('Back to list'))));
  } finally { clearTimeout(slow); }
}

async function loadSingle(ref) {
  const mail = await api('GET', `mail?${mailRef(ref)}`);
  const mine = mail.from.address === settings.email;
  return { subject: mail.subject, people: [mail.from], messages: [{ ...ref, label: mine ? 'reply' : 'client', mine, seen: true, from: mail.from, to: mail.to, receivedAt: mail.date ?? Date.now() }] };
}

/** Compose mail is a window of its own (a modal dialog), never the reading pane. Closing it asks whether to save what was written. */
let newMailDialog = null;
let newMailForm = null;
function closeNewMail() {
  if (!newMailDialog) return;
  const dialog = newMailDialog;
  newMailDialog = null;
  dialog.close();
}
/** `prefill` (from an address clicked in a mail, or mails to forward together, with a `title`) has its own draft and opens over what is being read. */
function showNewMail(prefill = null) {
  if (newMailDialog) return; // already open: a refresh must not wipe what was typed
  let leaving = false;
  const finish = (hash) => { leaving = true; newMailDialog = null; dialog.close(); if (hash) go(hash); };
  const form = composer({
    mode: 'new', draft: 'new', maxBytes: settings.maxAttachmentBytes, canFinish: false, canSchedule: settings.canSchedule,
    onScheduled: (result, here) => { if (here) finish(prefill ? null : base()); prefill?.onGone?.(); scheduledNow(result); },
    onSaved: (result, here) => { if (here) finish(prefill ? null : base()); prefill?.onGone?.(); draftSaved(result); },
    ...prefill && { ...prefill, draft: (prefill.draft ?? `new:${prefill.to.join(',').toLowerCase()}`).slice(0, 500), label: prefill.title },
    onCancel: () => { finish(prefill ? null : base()); prefill?.onDiscard?.(); },
    onSent: (result) => {
      report(t('Sent'), result.warnings);
      prefill?.onGone?.();
      if (prefill) { finish(null); refresh(); } else finish(result.conversationId ? `#/responded/${result.conversationId}` : base());
    },
  });
  const titleId = 'compose-title';
  const dialog = h('dialog', { class: 'dialog compose-dialog', 'aria-labelledby': titleId },
    h('div', { class: 'dialog-form' },
      h('header', { class: 'compose-head' }, h('h2', { id: titleId }, prefill?.title ?? t('Compose mail')),
        h('button', { type: 'button', class: 'icon-button small', title: t('Close'), 'aria-label': t('Close'), onclick: () => close() }, icon('close'))),
      form.element));
  const close = async () => { if (await form.leave() === 'gone') dialog.close(); };
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || dialog.querySelector('.popover:not([data-leaving])')) return; // an open menu closes first
    e.preventDefault();
    close();
  });
  dialog.addEventListener('cancel', (e) => { if (e.target === dialog) { e.preventDefault(); close(); } }); // closed by the system in another way
  dialog.addEventListener('close', async () => {
    leave(dialog);
    if (newMailDialog === dialog) newMailDialog = null;
    if (leaving) return;
    leaving = true;
    await flushDrafts(); // still being sent: kept until it is out
    if (state.open?.compose) go(base());
  });
  newMailDialog = dialog;
  newMailForm = form;
  document.body.append(dialog);
  dialog.showModal();
  form.focus();
}

const draftAddress = ({ folder, uid }) => `#/folder/${encodeURIComponent(folder)}${uid ? `/m/${uid}` : ''}`;

/** After Save draft: it is in the Drafts folder now, a click away. */
function draftSaved(result) {
  toast([t('Saved in Drafts'), ...result.warnings.map(serverText)].join('. '), { label: t('Open'), run: () => go(draftAddress(result)) });
  loadFolders(); // Drafts may have just been made
  refresh();
}

/** The [i] beside the Drafts heading: what keeps a draft from going out twice. The parts about Schedule send only where there is one. */
function aboutDrafts() {
  const rules = () => [
    [t('Sent, changed or deleted somewhere else'), t('If a draft was already sent, changed or deleted in the webmail, in Outlook or on a phone, the app does not send it again and tells you why.')],
    settings.canSchedule && [t('Scheduled mails'), t('The mail server keeps mails that wait for their time in this folder too. They do not open as drafts here. Change their time or cancel them under Scheduled.')],
    settings.canSchedule && [t('Cancelled mails'), t('If you schedule a saved draft and then cancel it, the whole mail comes back to Drafts, with its files.')],
  ].filter(Boolean);
  const label = t('How drafts are kept from being sent twice');
  return h('button', { type: 'button', class: 'icon-button small about-drafts', title: label, 'aria-label': label, 'aria-haspopup': 'dialog',
    onclick: () => openDialog({ title: label, cancel: t('Close'), body: h('ul', { class: 'facts' }, rules().map(([what, text]) => h('li', {}, h('strong', {}, what), h('span', {}, text)))) }) }, icon('info'));
}

/** Goes on writing a draft from the Drafts folder, in the Compose mail window over the folder. */
async function continueDraft({ folder, uid }, button) {
  const here = location.hash;
  const away = () => { if (location.hash === here) go(base()); }; // that draft is gone: sent, scheduled, or saved again as a new one
  button.disabled = true;
  try {
    const { to, cc, bcc, subject, ...draft } = await api('GET', `drafts?${mailRef({ folder, uid })}`);
    if (location.hash !== here) return;
    showNewMail({ to: [to], cc: [cc], bcc: [bcc], subject, title: t('Draft'), draft: `saved:${mailRef({ folder, uid })}`, saved: { folder, uid, ...draft }, onGone: away,
      onDiscard: async () => { if (await moveMail({ items: [{ folder, uid }] }, 'trash')) { away(); refresh(); } } });
  } catch (error) { toast(error.message); } finally { button.disabled = false; }
}

const report = (text, warnings) => toast(warnings.length ? warnings.map(serverText).join(' ') : text);

function sent(result, finished) {
  report(finished ? t('Sent and marked done') : t('Sent'), result.warnings);
  if (finished) openNext(result.conversationId); else refresh();
}

/** After finishing one conversation, continue with the next one in the same list. */
function openNext(id) {
  const at = list.items.findIndex((c) => c.id === id);
  const next = at >= 0 && ['new', 'waiting', 'responded', 'done', 'other', 'all', 'group', 'snoozed'].includes(state.category) && matchMedia('(min-width: 900px)').matches ? list.items[at + 1] ?? list.items[at - 1] : null;
  go(next ? `${base()}/${next.id}` : base());
  refresh();
}

/** From the buttons in the open conversation, or by dragging any row onto a category. */
async function move(conversation, to, until) {
  const { id, lastId, status } = conversation;
  const wasOpen = state.open?.id === id;
  try {
    await api('POST', `conversations/${id}/move`, { to, lastId, until });
    const undo = async () => {
      try {
        await api('POST', `conversations/${id}/move`, { to: undoTo(conversation), lastId, until: undoUntil(conversation) });
        if (wasOpen) go(`#/${status}/${id}`); else refresh('mail');
      } catch (error) { toast(error.message); }
    };
    toast(to === 'snoozed' ? t('Snoozed until {time}', { time: wakeText(until) }) : MOVED[to], { label: t('Undo'), run: undo });
    if (wasOpen) openNext(id); else refresh('mail');
  } catch (error) { toast(error.message); }
}

// One refresh at a time: changes that come in meanwhile are folded into a single next one.
let refreshing = null;
const KINDS = ['mail', 'tags', 'groups', 'folders'];
const changedKinds = new Set(); // what the next one is about
/** `what`: mail, tags, groups, folders (the agent's own), several with commas, or all. The list and the open conversation are always asked again. */
function refresh(what = 'all') {
  for (const kind of what.split(',')) changedKinds.add(kind);
  refreshing ??= (async () => {
    try {
      while (changedKinds.size && ui) {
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
  if (!ui) return;
  const work = [];
  if (changed('tags')) work.push(loadTags());
  if (changed('groups')) work.push(loadGroups());
  if (changed('folders')) work.push(loadUserFolders());
  if (changed('mail') && state.category !== 'scheduled') work.push(loadScheduled());
  if (state.category !== 'search' && list.loaded) work.push(loadList({ background: true }));
  if (state.category === 'folder' || !foldersLoaded) work.push(loadFolders());
  await Promise.all(work);
  const view = thread;
  if (!view?.data || !state.open?.id) return;
  try {
    const data = await api('GET', `conversations/${state.open.id}`);
    if (thread === view) { view.update(data); view.showScheduled(scheduled.items); }
  } catch { /* shown when the agent opens it again */ }
}

window.addEventListener('hashchange', navigate);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawerOpen()) { closeDrawer(); ui.menu.focus(); } });
window.addEventListener('signed-out', () => { if (ui) signedOut(); });
setInterval(() => {
  if (!ui || !list.loaded) return;
  if (scheduled.items.some((m) => isDue(m))) { refresh(); return; } // sent by now, or late
  if (!SUPPORT) return;
  if (list.counts?.snoozed) refresh(); // a snooze may have ended
  else if (unanswered(state.category)) drawList(); // the waits grow
}, 60_000);

api('GET', 'session').then(start, async (error) => {
  if (error.status !== 401) showSignIn(error.message);
  else if (!(await resume())) showSignIn();
});
