// The list of conversations: loading, drawing, search results, filters, and dragging a row onto the sidebar.

import { h, api, shortSpan, longSpan, heat, shortDate, listDate, sentDate, sentShort, peopleNames, personName, subjectOf, marked, spinner } from './util.js';
import { CATEGORIES, SNOOZED, SCHEDULED, unanswered } from './labels.js';
import { wakeText } from './snooze.js';
import { listKey, keepOrder, usual } from './order.js';
import { scheduledRow } from './scheduled.js';
import { icon } from './ui.js';
import { tagChip, tagDot } from './tags.js';
import { folderTitle, folderIcon } from './user-folders.js';
import { placeRows } from './rows.js';
import { t, dateLocale } from './i18n.js';
import { scopeOf, withoutScope, quoteValue } from './search-options.js';
import { PAGE, app, SUPPORT, HOME, selected, base, viewOf, folderRole, folderName, tagById, groupById, groupFilterName, filterQuery, terms } from './state.js';
import { go } from './navigation.js';
import { drawCounts } from './sidebar.js';
import { syncPicks, tick, move } from './batch.js';
import { loadScheduled, scheduledAction, aboutDrafts } from './reading.js';
import { refresh } from './live.js';

let retryLater = 0;
let textSearch = null; // ends the search on the mail server when another list is wanted
/** The words around what the mail server found follow the results, so these do not wait for them. */
async function addExcerpts(query) {
  const { signal } = textSearch;
  const bare = Array.isArray(app.list.server) ? app.list.server.slice(0, 25).filter((m) => m.excerpt === undefined) : [];
  if (!bare.length) return;
  try {
    const { items } = await api('POST', 'search/excerpts', { q: query, items: bare.map(({ folder, uid }) => ({ folder, uid })) }, { signal });
    if (signal.aborted || !app.ui) return;
    for (const m of bare) m.excerpt = items.find((x) => x.uid === m.uid && x.folder === m.folder)?.excerpt ?? '';
    drawList();
  } catch { /* the results are there without them */ }
}

/**
 * Asks for the list on the screen, from its top to `app.state.limit`.
 * `background`: nobody asked for it, so when it fails the list on the screen stays, and it is tried again soon.
 * `opening`: the agent just came to this list. `more`: the end of the list came near (loadMore).
 */
export async function loadList({ background = false, opening = false, more = false } = {}) {
  const ticket = ++app.request;
  if (!more) textSearch?.abort();
  const { category, query, limit, tag, group, folder, filed } = app.state;
  const current = () => ticket === app.request && app.ui;
  try {
    if (category === 'search') {
      // First the headers already in the app (instant), then the mail text on the mail server.
      const local = await api('GET', `search/local?q=${encodeURIComponent(query)}&limit=${limit}${filterQuery()}`);
      if (!current()) return;
      // A filter changed or the list grew, the search did not: the mail server's answer is kept, not asked again.
      const kept = app.list.query === query && (more || (app.list.server && !(app.list.server instanceof Error))) ? { server: app.list.server, serverLimited: app.list.serverLimited } : null;
      app.list = { ...local, server: null, loaded: true, ...kept };
      drawList();
      if (more) return; // the mail server may still be searching: that goes on
      textSearch = new AbortController();
      const { signal } = textSearch;
      if (kept) { addExcerpts(query); return; } // those a filter click cut off
      const wanted = () => !signal.aborted && app.ui;
      try {
        const found = await api('GET', `search?q=${encodeURIComponent(query)}`, undefined, { signal });
        if (!wanted()) return;
        const known = new Set(app.list.matched ?? app.list.items.map((c) => c.id));
        app.list.server = found.items.filter((m) => !m.conversationId || !known.has(m.conversationId));
        app.list.serverLimited = found.limited;
      } catch (error) { if (!wanted()) return; app.list.server = error; }
      drawList();
      addExcerpts(query);
      return;
    }
    if (category === 'scheduled') {
      await loadScheduled(opening || !app.list.loaded); // opening the list asks the mail server itself
      if (!current()) return;
      if (app.scheduled.error) throw app.scheduled.error;
      app.list = { ...app.list, items: [], total: 0, loaded: true, loadingOlder: false };
      drawList();
      return;
    }
    if (category === 'folder') {
      const { items, total } = await api('GET', `folder?path=${encodeURIComponent(folder)}&limit=${limit}`);
      if (!current()) return;
      app.list = { ...app.list, items, total, loaded: true, loadingOlder: false, moreError: null };
      drawList();
      return;
    }
    const from = category === 'filed' ? `userFolder=${filed}` : category === 'tag' ? `tag=${tag}` : category === 'group' ? `group=${group}` : `category=${category}`;
    const data = await api('GET', `conversations?${from}&limit=${limit}${filterQuery()}${SUPPORT ? '' : '&plain=true'}`);
    if (!current()) return;
    app.list = { ...data, total: data.total ?? data.items.length, loaded: true };
    drawList();
  } catch (error) {
    if (!current()) return;
    if (more) { app.list.moreError = error; drawList(); return; }
    if (background && app.list.loaded && error.status !== 404) { // 404: the group or folder shown is gone
      clearTimeout(retryLater);
      retryLater = setTimeout(() => { if (app.ui) refresh('mail'); }, 5000);
      return;
    }
    app.ui.rows.replaceChildren(h('li', { class: 'empty' }, error.message, ' ', h('button', { type: 'button', class: 'link', onclick: () => loadList() }, t('Try again'))));
  } finally {
    if (current() && (category === 'search' || category === 'folder' || category === 'scheduled') && !Object.keys(app.list.counts ?? {}).length) {
      api('GET', `conversations?category=${HOME}&limit=1${SUPPORT ? '' : '&plain=true'}`).then((d) => { if (!app.ui) return; app.list.counts = d.counts; app.list.tagCounts = d.tagCounts; app.list.folderCounts = d.folderCounts; app.list.groupCounts = d.groupCounts; drawCounts(); }, () => {});
    }
  }
}

// ---- more of a list as it is scrolled ----

const STEP_MOST = 500;
let growing = null; // the address of the list whose next part is on its way
let ending = null;  // watches for the end of the list

/** The next part of a list. The longer the list, the larger the part, so a long way down takes few requests. */
async function loadMore() {
  const list = base();
  if (growing === list) return;
  growing = list;
  const loaded = app.list.items.length;
  app.state.limit = loaded + Math.min(STEP_MOST, Math.max(PAGE, Math.round(loaded / 2)));
  if (app.list.moreError) { app.list.moreError = null; drawList(); }
  try { await loadList({ more: true }); } finally { if (growing === list) growing = null; watchEnd(); }
}

/** Whether the list goes on. Not by the numbers alone: a mail that left at this moment is counted but not there. */
const goesOn = () => app.list.total > app.list.items.length && (app.state.limit < app.list.total || growing === base() || !!app.list.moreError);

/** The last row while there is more. It is seldom seen: what follows is asked for two heights of the list before. */
const moreRow = () => (app.list.moreError
  ? h('li', { class: 'more-row problem', role: 'status' }, app.list.moreError.message, ' ', h('button', { type: 'button', class: 'link', onclick: loadMore }, t('Try again')))
  : h('li', { class: 'more-row' }, spinner(), t('Loading more…')));

/** Starts afresh after each draw: an end that is still near when more has come would not be told again. */
function watchEnd() {
  ending?.disconnect();
  const end = app.ui?.rows.querySelector(':scope > .more-row');
  if (!end || app.list.moreError) return; // after an error only the agent, or the next refresh, goes on
  ending = new IntersectionObserver((seen) => { if (seen.some((entry) => entry.isIntersecting)) loadMore(); }, { root: app.ui.rows, rootMargin: '0px 0px 200% 0px' });
  ending.observe(end);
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

/**
 * What a row is drawn from besides its conversation or mail, as a number that changes with it. What a row shows must
 * be here, in the conversation itself or in clockOf(), or the row stays as it was.
 */
let around = { text: '', number: 0 };
function surroundings() {
  const text = JSON.stringify([base(), folderRole(), app.tags, terms(), dateLocale(), new Date().toDateString()]);
  if (text !== around.text) around = { text, number: around.number + 1 };
  return around.number;
}
const clockOf = (c) => { const waited = Date.now() - c.since; return unanswered(c.status) ? `${longSpan(waited)} ${heat(waited)}` : ''; };

let drawLater = false;
export function drawList() {
  if (!app.ui) return;
  drawCounts();
  const { category } = app.state;
  const searching = category === 'search';
  const inFolder = category === 'folder';
  const tag = category === 'tag' ? tagById(app.state.tag) : null;
  const group = category === 'group' ? groupById(app.state.group) : null;
  const folder = inFolder ? app.folders.find((f) => f.path === app.state.folder) : null;
  if (tag) app.ui.heading.replaceChildren(tagDot(tag), tag.name);
  else if (group) app.ui.heading.replaceChildren(icon('group'), group.name, groupFilterName(group) && h('span', { class: 'heading-filter' }, ` · ${groupFilterName(group)}`));
  else if (category === 'filed') app.ui.heading.replaceChildren(folderIcon(app.userFolders.find((f) => f.id === app.state.filed)), folderTitle(app.userFolders, app.state.filed));
  else if (searching) app.ui.heading.replaceChildren(h('span', {}, t('Results for “{query}”', { query: app.state.query })), app.list.query === app.state.query && datesText(app.list.dates) && h('span', { class: 'heading-dates' }, datesText(app.list.dates)));
  else if (folder?.role === 'drafts') { if (!app.ui.heading.querySelector('.about-drafts')) app.ui.heading.replaceChildren(folderName(folder), aboutDrafts()); } // not redrawn: the button keeps the focus
  else app.ui.heading.textContent = category === 'tag' ? t('Tag') : category === 'group' ? t('Group') : inFolder ? (folder ? folderName(folder) : app.state.folder) : viewOf(category).name;
  if (!app.list.loaded) { app.ui.rows.replaceChildren(waitRow(searching)); app.ui.more.replaceChildren(); app.ui.tools.hidden = true; return; }
  const here = new Set(app.list.items.map((c) => c.id));
  for (const id of [...selected]) if (!here.has(id)) selected.delete(id);
  const active = app.ui.rows.contains(document.activeElement) ? document.activeElement : null;
  const focused = active?.getAttribute('href');
  const focusedButton = active?.dataset.focus;
  const filtered = app.state.filters.unread || app.state.filters.attachments;
  const empty = category === 'scheduled' ? SCHEDULED.empty : searching ? t('No conversation matches. Try a different word, a name or an email address.')
    : inFolder ? t('This folder is empty.')
      : filtered ? t('No conversation here matches the filters.')
        : category === 'filed' ? (app.state.filed ? t('No conversation is in this folder yet. Open one and choose Folder, or drag it here.') : t('Every conversation is in a folder.'))
        : category === 'tag' ? t('No conversation has this tag. Open a conversation and choose Tags to add it.')
          : category === 'group' && groupFilterName(group ?? {}) ? t('No conversation in this group matches its filter, “{filter}”, right now. Edit the group to change the filter.', { filter: groupFilterName(group) })
            : group?.keywords?.length ? (app.list.keywordsPending ? t('No conversation found yet.') : t('No conversation fits the keywords of this group. Edit the group to change them.'))
            : category === 'group' ? t('No conversation with these domains or addresses yet. Edit the group to add more.') : viewOf(category).empty;
  const context = surroundings();
  const rowsOf = (items, draw) => items.map((c) => ({ from: `${context} ${clockOf(c)} ${JSON.stringify(c)}`, make: () => draw(c) }));
  const rows = category === 'scheduled' ? app.scheduled.items.map((m) => scheduledRow(m, /^\d+$/.test(m.id) && `${base()}/m/${m.id}`, scheduledAction)) : rowsOf(app.list.items, inFolder ? folderRow : conversationRow);
  if (goesOn()) rows.push(moreRow());
  if (searching) {
    if (app.list.server === null) rows.push(h('li', { class: 'section-head', role: 'status' }, t('Searching the mail text on the mail server…')));
    else if (app.list.server instanceof Error) rows.push(h('li', { class: 'section-head problem' }, `${t('The mail server could not search the mail text.')} ${app.list.server.message}`));
    else {
      const found = serverShown();
      if (found.length) rows.push(h('li', { class: 'section-head' }, t('Also in the mail text')), ...rowsOf(found, resultRow));
      if (app.list.serverLimited) rows.push(h('li', { class: 'section-head search-limit', role: 'note' }, t('The mail server found more: these are its newest 100. Add words, a sender or a date to find older mail.')));
    }
  }
  const nothing = !rows.length || (searching && !app.list.items.length && Array.isArray(app.list.server) && !serverShown().length && !app.list.serverLimited);
  const scope = searching && scopeOf(app.state.query);
  drawLater = !placeRows(app.ui.rows, [...(scope ? [scopeRow(scope)] : []), ...(nothing ? [h('li', { class: 'empty' }, empty)] : rows)], app.ui.rows.querySelector('.is-dragged'));
  if (drawLater) return; // a row being dragged has changed: once the drag ends
  if (focused) [...app.ui.rows.querySelectorAll('a')].find((a) => a.getAttribute('href') === focused)?.focus();
  if (focusedButton) app.ui.rows.querySelector(`[data-focus="${focusedButton}"]`)?.focus();
  watchEnd();
  app.ui.more.replaceChildren(app.list.loadingOlder && !searching && !inFolder ? h('p', { class: 'loading-older', role: 'status' }, t('Loading older mail…'))
    : app.list.keywordsPending && category === 'group' ? h('p', { class: 'loading-older', role: 'status' }, t('Looking for the keywords in older mail…')) : '');
  drawSelection();
  syncPicks();
}

/** A row outlives changes that do not show (a new mail in the same minute), so what it acts on is looked up when it acts. */
const latest = (c) => app.list.items.find((x) => x.id === c.id) ?? c;

/** 14:57 today, 29 Dec, 14:57 before. A narrow One line list hides the clock of older mail (app.css), or no subject would be left. */
function rowTime(time) {
  const [text, date] = [listDate(time), shortDate(time)];
  return h('time', { title: sentDate(time) }, date, text !== date && h('span', { class: 'clock' }, text.slice(date.length)));
}

function conversationRow(c) {
  const waited = Date.now() - c.since;
  // New and Waiting: when the client wrote, and above it how long they have waited since.
  const lead = SUPPORT && unanswered(c.status) && h('span', { class: 'lead' },
    h('time', { class: 'sent', datetime: new Date(c.since).toISOString() }, sentDate(c.since)),
    h('time', { class: 'sent-short', 'aria-hidden': 'true', title: sentDate(c.since) }, sentShort(c.since)),
    h('span', { class: `wait heat-${heat(waited)}` }, h('span', { 'aria-hidden': 'true' }, shortSpan(waited)), h('span', { class: 'sr' }, t('Waiting {time}.', { time: longSpan(waited) }))));
  const chips = c.tags.filter((id) => !(app.state.category === 'tag' && id === app.state.tag)).map(tagById).filter(Boolean).map((tg) => tagChip(tg));
  const where = ['tag', 'group', 'all', 'search'].includes(app.state.category) && c.status !== 'waiting' && SUPPORT && h('span', { class: 'badge' }, viewOf(c.status).short); // New keeps its badge, next to the wait
  const pick = h('input', { type: 'checkbox', class: 'pick', 'aria-label': t('Select {subject}', { subject: subjectOf(c.subject) }), onclick: (e) => tick(e, c) });
  const when = !SUPPORT ? rowTime(c.lastAt) : c.status === 'snoozed' ? h('time', { class: 'wake', title: t('Comes back') }, wakeText(c.since)) : !unanswered(c.status) && rowTime(c.lastAt);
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
    h('span', { class: 'row-top' }, h('span', { class: 'row-who' }, who), unread && h('span', { class: 'sr' }, t('Unread.')), rowTime(m.receivedAt)),
    h('span', { class: 'row-subject' }, subjectOf(m.subject)),
    m.hasAttachments && h('span', { class: 'row-meta' }, h('span', { class: 'icon icon-attach', title: t('Has attachments'), 'aria-label': t('with attachment'), role: 'img' })))));
}

// ---- drag a conversation onto a category in the sidebar ----

export const DRAG_TYPE = 'application/x-eunite-conversation';
export const DROP_TARGETS = ['waiting', 'done', 'other']; // New and Responded come only from the mail itself, as with the move buttons

function startDrag(event, c) {
  app.dragged = c;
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
  app.ui.shell.classList.add('dragging');
}

function endDrag(event) {
  app.dragged = null;
  event.currentTarget.classList.remove('is-dragged');
  app.ui?.shell.classList.remove('dragging');
  for (const el of app.ui?.shell.querySelectorAll('.drop-over') ?? []) el.classList.remove('drop-over');
  if (drawLater) drawList();
}

export function acceptDrops(element, to) {
  const accepts = (e) => app.dragged && app.dragged.status !== to && e.dataTransfer.types.includes(DRAG_TYPE);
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
    const c = app.dragged;
    app.dragged = null;
    move(c, to);
  });
}

/** Unread only, with attachments only, and the order. Applied by the server, so they cover the whole list. */
export function filterButtons() {
  const { filters } = app.state;
  const shown = listKey(app.state);
  const oldestFirst = (usual(shown) === 'oldest') !== filters.reverse;
  const toggle = (key, label, extra = {}) => h('button', { type: 'button', class: 'tool filter', 'aria-pressed': String(!!filters[key]), ...extra,
    onclick: () => { if (key === 'reverse') keepOrder(app.settings.email, shown, oldestFirst ? 'newest' : 'oldest'); app.state.filters = { ...filters, [key]: !filters[key] }; app.state.limit = PAGE; app.ui.rows.scrollTop = 0; loadList(); } }, label);
  return [h('span', { class: 'filters', role: 'group', 'aria-label': t('Show and sort') },
    toggle('unread', t('Unread')), toggle('attachments', icon('attach'), { 'aria-label': t('With attachments'), title: t('With attachments') }),
    toggle('reverse', [icon(oldestFirst ? 'sort-up' : 'sort-down'), oldestFirst ? t('Oldest first') : t('Newest first')], { 'aria-label': oldestFirst ? t('Sort: oldest first. Click to turn around.') : t('Sort: newest first. Click to turn around.'), 'aria-pressed': null }))];
}

// ---- keyboard ----

export function step(delta) {
  const items = app.state.category === 'search' ? [] : app.list.items;
  if (!items.length) return false;
  const at = items.findIndex((c) => c.id === app.state.open?.id);
  const next = items[at < 0 ? (delta > 0 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, at + delta))];
  go(`${base()}/${next.id}`);
  requestAnimationFrame(() => app.ui.rows.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }));
}

export function focusRow(delta) {
  const row = document.activeElement?.closest?.('.rows li');
  if (!row || document.activeElement.tagName !== 'A') return false;
  const next = delta > 0 ? row.nextElementSibling : row.previousElementSibling;
  next?.querySelector('a')?.focus();
}

function resultRow(m) {
  const target = m.conversationId ? String(m.conversationId) : `${m.folder.split('/').map(encodeURIComponent).join('/')}/${m.uid}`;
  return h('li', {}, h('a', { href: `${base()}/${target}`, class: 'row' }, h('span', { class: 'row-text' },
    h('span', { class: 'row-top' }, h('span', { class: 'row-who' }, marked(m.mine ? t('To {names}', { names: peopleNames(m.to) }) : personName(m.from), terms())), rowTime(m.receivedAt)),
    h('span', { class: 'row-subject' }, marked(subjectOf(m.subject), terms())),
    m.excerpt && h('span', { class: 'row-excerpt' }, marked(m.excerpt, terms())))));
}

/**
 * A search typed while a group or a tag is open looks in it, unless it already says where to look.
 * The results then offer to search all mail instead (scopeRow).
 */
export function scoped(text) {
  if (!text || scopeOf(text)) return text;
  const group = app.state.category === 'group' && groupById(app.state.group);
  const tag = app.state.category === 'tag' && tagById(app.state.tag);
  if (group) return `group:${quoteValue(group.name)} ${text}`;
  if (tag) return `tag:${quoteValue(tag.name)} ${text}`;
  return text;
}

/** The choices for the Category, Group and Tag menus of Search options. */
export const searchLists = () => ({
  categories: SUPPORT ? [...Object.entries(CATEGORIES).map(([key, c]) => [key, c.short]), ['snoozed', SNOOZED.short]] : [],
  groups: app.groups.map((g) => g.name), tags: app.tags.map((tg) => tg.name),
});

/** "Searching in the group HRBP only" with a way out to all mail. */
function scopeRow(scope) {
  const where = [scope.group && t('the group “{name}”', { name: scope.group }), scope.tag && t('the tag “{name}”', { name: scope.tag }),
    scope.in && t('“{name}”', { name: viewOf(scope.in)?.name ?? scope.in })].filter(Boolean).join(', ');
  const all = withoutScope(app.state.query).trim();
  return h('li', { class: 'section-head search-scope' }, h('span', {}, t('Searching in {where} only.', { where })),
    all.length >= 2 && h('button', { type: 'button', class: 'link', onclick: () => go(`#/search/${encodeURIComponent(all)}`) }, t('Search all mail')));
}

/** The mail server's results, through the list's own filters (Unread, With attachments, the order). */
function serverShown() {
  if (!Array.isArray(app.list.server)) return [];
  const { unread, attachments, reverse } = app.state.filters;
  const kept = app.list.server.filter((m) => (!unread || (!m.seen && !m.mine)) && (!attachments || m.hasAttachments));
  return reverse ? [...kept].reverse() : kept;
}

export function drawSelection() {
  for (const a of app.ui.rows.querySelectorAll('a')) {
    if (app.state.open && a.getAttribute('href') === location.hash) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  }
}
