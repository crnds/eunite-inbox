// Shapes stored conversations for the browser.
import { classify, labelMessages, lastTurn, replyState, NEW, WAITING, RESPONDED, DONE, OTHER, SNOOZED } from './classify.js';
import { parseQuery } from './query.js';
import { outsideAddresses, groupFinder, SEPARATOR } from './groups.js';

export const CATEGORIES = [NEW, WAITING, RESPONDED, DONE, OTHER];
export const ALL = 'all'; // every conversation, newest first, like a plain inbox
export { SNOOZED };
export const VIEWS = [...CATEGORIES, SNOOZED]; // what can be listed and counted

const options = (config, mailbox) => ({
  self: mailbox.address, teamDomains: config.teamDomains, autoDoneDays: config.autoDoneDays, historyBefore: mailbox.account.since ?? 0,
});

function summarize(config, mailbox, conversation, now) {
  const self = mailbox.address;
  const { messages, manual } = conversation;
  const status = classify(messages, { ...options(config, mailbox), now, manual });
  const labelled = labelMessages(messages, options(config, mailbox));
  const last = labelled.at(-1);

  const names = new Map();
  for (const m of messages) for (const p of m.recipients) if (p.name) names.set(p.address, p.name);
  for (const m of messages) if (m.fromName) names.set(m.from, m.fromName);
  const senders = labelled.filter((m) => m.label === 'client').map((m) => m.from);
  const fallback = labelled.flatMap((m) => (m.mine ? m.to : [m.from]));
  const people = [...new Set(senders.length ? senders : fallback)].filter((a) => a !== self);

  return {
    id: conversation.id,
    ...status,
    subject: messages[0].subject,
    people: (people.length ? people : [self]).map((address) => ({ address, name: names.get(address) ?? '' })),
    count: labelled.length,
    unread: messages.some((m) => !m.seen && !m.mine),
    hasAttachments: messages.some((m) => m.hasAttachments),
    lastTurn: lastTurn(labelled), // for a group's filter (replyState)
    clientAt: labelled.findLast((m) => m.label === 'client')?.receivedAt ?? null, // for old unanswered mail in a group (asInGroup)
    lastAt: last.receivedAt,
    firstAt: messages[0].receivedAt,
    lastId: Math.max(...messages.map((m) => m.id)),
    tags: conversation.tags ?? [],
    userFolder: conversation.userFolder ?? null, // the agent's folder; null: directly under Inbox
    forGroups: { // for groups, matched on every read
      addresses: outsideAddresses(messages, options(config, mailbox)),
      subjects: [...new Set(messages.map((m) => m.subject))].join(SEPARATOR),
      files: [...new Set(messages.flatMap((m) => m.files ?? []))].join(SEPARATOR),
      keywords: conversation.keywords ?? [], // found in the mail text (src/mail/keyword-scan.js)
    },
  };
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Whether a group's own filter (Waiting for Respond, Responded: by who wrote last, however old) lets a conversation
 * through. Neither or both ticked shows them all. Only for groups: the categories never look at it.
 */
function filterLets(c, group) {
  const { awaiting, answered } = group.filter ?? {};
  if (!awaiting === !answered) return true;
  const state = replyState(c);
  return awaiting ? state === 'waiting' : state === 'responded';
}

/**
 * In a group, unanswered mail is unanswered however old: mail from before the first sign-in that the client wrote last
 * (Done, reason 'history', in the categories) shows there as Waiting for Respond, waiting since the client's latest mail.
 * Only for groups: the categories and their counts keep the history rule.
 */
const asInGroup = (c) => (c.status === DONE && c.reason === 'history' && c.lastTurn === 'client' ? { ...c, status: WAITING, since: c.clientAt ?? c.since } : c);

/** When a summary's status changes by itself, with no new mail: Responded becomes Done, a snooze ends. */
const changesAt = (c, config) => (c.status === RESPONDED ? c.since + config.autoDoneDays * DAY : c.status === SNOOZED ? c.since : Infinity);

// Sorting a big mailbox on every request was the slow part. Summaries are kept per account and only the
// conversations the database reports as changed (db.takeTouched) are sorted again, plus those whose time came.
const caches = new WeakMap(); // db -> Map(accountId -> { items: Map(id -> summary), due: Map(id -> time), next, at })

function cachedSummaries(config, db, mailbox, now) {
  const accountId = mailbox.account.id;
  if (!db.takeTouched) return db.conversations(accountId).map((c) => summarize(config, mailbox, c, now)); // the demo
  if (!caches.has(db)) caches.set(db, new Map());
  const perAccount = caches.get(db);
  let cache = perAccount.get(accountId);
  const touched = db.takeTouched(accountId);
  const put = (conversation) => {
    if (!conversation?.messages.length) return;
    const summary = summarize(config, mailbox, conversation, now);
    cache.items.set(conversation.id, summary);
    const at = changesAt(summary, config);
    if (at === Infinity) cache.due.delete(conversation.id); else cache.due.set(conversation.id, at);
  };
  if (!cache || touched === 'all' || now < cache.at) { // a clock set back would leave statuses from the future
    cache = { items: new Map(), due: new Map(), next: Infinity, at: now };
    perAccount.set(accountId, cache);
    for (const c of db.conversations(accountId)) put(c);
  } else {
    const refresh = new Set(touched);
    if (now >= cache.next) for (const [id, at] of cache.due) if (at <= now) refresh.add(id);
    for (const id of refresh) {
      cache.items.delete(id);
      cache.due.delete(id);
      put(db.conversation(accountId, id));
    }
  }
  cache.at = Math.max(cache.at, now);
  cache.next = Infinity;
  for (const at of cache.due.values()) if (at < cache.next) cache.next = at;
  return [...cache.items.values()];
}

// Which groups a conversation is in, kept until the groups change. A changed conversation has a new summary.
const finders = new WeakMap(); // db -> Map(accountId -> { key, find, known: WeakMap(summary -> group ids) })
function groupsOfConversation(db, accountId, groups) {
  if (!finders.has(db)) finders.set(db, new Map());
  const perAccount = finders.get(db);
  const key = JSON.stringify(groups.map((g) => [g.id, g.members, g.keywords, g.match]));
  if (perAccount.get(accountId)?.key !== key) perAccount.set(accountId, { key, find: groupFinder(groups), known: new WeakMap() });
  const { find, known } = perAccount.get(accountId);
  return (c) => {
    if (!known.has(c)) known.set(c, find(c.forGroups));
    return known.get(c);
  };
}

/** `plain`: a plain mail client, where a group's Waiting/Responded filter is ignored. */
function summaries(config, db, mailbox, now, plain = false) {
  const all = cachedSummaries(config, db, mailbox, now);
  const counts = Object.fromEntries(VIEWS.map((c) => [c, 0]));
  const tagCounts = {};
  const folderCounts = {}; // by folder id; 0: not filed
  counts.unread = 0; // conversations with unread mail: the number a plain mail client shows
  for (const c of all) {
    counts[c.status] += 1;
    if (c.unread) counts.unread += 1;
    for (const t of c.tags) tagCounts[t] = (tagCounts[t] ?? 0) + 1;
    folderCounts[c.userFolder ?? 0] = (folderCounts[c.userFolder ?? 0] ?? 0) + 1;
  }
  // Groups are read fresh each time, so a changed group needs no re-sorting. `waiting`: New and Waiting for Respond.
  const groups = (db.groups?.(mailbox.account.id) ?? []).map((g) => (plain ? { ...g, filter: { awaiting: false, answered: false } } : g));
  const groupIds = groupsOfConversation(db, mailbox.account.id, groups);
  /** Whether a group shows a conversation: its members and keywords fit (inGroup), and the group's filter lets it through. */
  const groupShows = (c, group) => groupIds(c).includes(group.id) && filterLets(c, group);
  const byId = new Map(groups.map((g) => [g.id, g]));
  const groupCounts = Object.fromEntries(groups.map((g) => [g.id, { all: 0, waiting: 0 }]));
  for (const c of all) {
    for (const id of groupIds(c)) {
      if (!filterLets(c, byId.get(id))) continue;
      groupCounts[id].all += 1;
      if ([NEW, WAITING].includes(asInGroup(c).status)) groupCounts[id].waiting += 1;
    }
  }
  return { all, counts, tagCounts, folderCounts, groupCounts, groups, groupShows };
}

/** Without what is for matching groups here, not for the page. */
const forPage = (items) => items.map(({ forGroups, ...c }) => c);

const newestFirst = (a, b) => b.lastAt - a.lastAt;

/**
 * The list's own filters. Newest first everywhere (New and Waiting by when the wait began), but Snoozed by wake time, the next one on top;
 * `reverse` turns the order around. The page keeps the agent's choice for each list (public/js/order.js).
 * @param {{unread?:boolean, attachments?:boolean, reverse?:boolean}} filters
 */
function shape(items, order, { unread, attachments, reverse } = {}) {
  const kept = items.filter((c) => (!unread || c.unread) && (!attachments || c.hasAttachments)).sort(order);
  return reverse ? kept.reverse() : kept;
}

/** What the page gets with every list: the counts for the sidebar, and the first `limit` conversations. */
const answer = ({ counts, tagCounts, folderCounts, groupCounts }, items, limit) => ({ counts, tagCounts, folderCounts, groupCounts, total: items.length, items: forPage(items.slice(0, limit)) });

export function listConversations(config, db, mailbox, category, limit, now = Date.now(), filters = {}) {
  const found = summaries(config, db, mailbox, now);
  const order = category === SNOOZED ? (a, b) => a.since - b.since : [NEW, WAITING].includes(category) ? (a, b) => b.since - a.since : newestFirst;
  return { category, ...answer(found, shape(found.all.filter((c) => category === ALL || c.status === category), order, filters), limit) };
}

/**
 * What a new mail is noticed by: the ids of every unread conversation in New and Waiting (`plain`: in any category),
 * and the newest few with what a notice shows.
 */
export function listArrivals(config, db, mailbox, now = Date.now(), plain = false) {
  const unread = cachedSummaries(config, db, mailbox, now).filter((c) => c.unread && (plain || [NEW, WAITING].includes(c.status))).sort(newestFirst);
  return { ids: unread.map((c) => c.id), items: unread.slice(0, 20).map(({ id, status, subject, people }) => ({ id, status, subject, people })) };
}

/** Every conversation with this tag, whatever its category, newest first. */
export function listTagged(config, db, mailbox, tagId, limit, now = Date.now(), filters = {}) {
  const found = summaries(config, db, mailbox, now);
  return { tag: tagId, ...answer(found, shape(found.all.filter((c) => c.tags.includes(tagId)), newestFirst, filters), limit) };
}

/** Every conversation in one of the agent's folders (not those inside it), newest first. 0: those not filed. */
export function listFiled(config, db, mailbox, folderId, limit, now = Date.now(), filters = {}) {
  const found = summaries(config, db, mailbox, now);
  return { userFolder: folderId, ...answer(found, shape(found.all.filter((c) => (c.userFolder ?? 0) === folderId), newestFirst, filters), limit) };
}

/** Every conversation of this group, by its members and keywords, whatever its category, newest first. Null if there is no such group. */
export function listGrouped(config, db, mailbox, groupId, limit, now = Date.now(), filters = {}, plain = false) {
  const found = summaries(config, db, mailbox, now, plain);
  const group = found.groups.find((g) => g.id === groupId);
  if (!group) return null;
  return { group: groupId, ...answer(found, shape(found.all.filter((c) => found.groupShows(c, group)).map(asInGroup), newestFirst, filters), limit) };
}

/**
 * Searches the headers already in the app: instant, and it knows tags and categories.
 * The mail text itself is searched on the mail server (Mailbox.search).
 */
export function searchConversations(config, db, mailbox, text, limit, now = Date.now(), filters = {}) {
  const q = parseQuery(text, now);
  const self = mailbox.address;
  const accountId = mailbox.account.id;
  const found = summaries(config, db, mailbox, now);
  const { all, groups, groupShows } = found;
  // group:name — the group of that name (any case); else every group whose name holds it.
  const named = q.group ? (groups.filter((g) => g.name.toLowerCase() === q.group).length ? groups.filter((g) => g.name.toLowerCase() === q.group) : groups.filter((g) => g.name.toLowerCase().includes(q.group))) : null;
  const tagIds = q.tag ? db.tags(accountId).filter((t) => t.name.toLowerCase().includes(q.tag)).map((t) => t.id) : null;
  // The database narrows it down first (each word somewhere in the conversation's headers); the exact checks follow.
  let candidates = null;
  if (db.conversationsMatching) {
    for (const needle of [...q.words, q.from, q.to, q.subject].filter((n) => n && n !== 'me')) {
      const ids = db.conversationsMatching(accountId, needle);
      candidates = candidates ? new Set([...candidates].filter((id) => ids.has(id))) : ids;
    }
  }
  const has = (value, needle) => value.toLowerCase().includes(needle);
  const person = (m, needle) => (needle === 'me' ? m.mine : has(m.from, needle) || has(m.fromName, needle));
  const byHeaders = q.words.length || q.from || q.to || q.subject || q.before || q.after;
  const inRange = (m) => (q.after === undefined || m.receivedAt >= q.after) && (q.before === undefined || m.receivedAt < q.before);
  const fits = (c, ms) => {
    const hay = ms.flatMap((m) => [m.subject, m.from, m.fromName, ...m.recipients.flatMap((p) => [p.address, p.name])]).join('\n').toLowerCase();
    if (!q.words.every((w) => hay.includes(w))) return false;
    if (q.from && !ms.some((m) => person(m, q.from))) return false;
    if (q.to && !ms.some((m) => m.recipients.some((p) => (q.to === 'me' ? p.address === self : has(p.address, q.to) || has(p.name, q.to))))) return false;
    if (q.subject && !ms.some((m) => has(m.subject, q.subject))) return false;
    return !(q.after || q.before) || ms.some(inRange); // a mail of the conversation on those days
  };
  let items = [];
  for (const c of all) {
    if (candidates && !candidates.has(c.id)) continue;
    if (q.attachment && !c.hasAttachments) continue;
    if (q.unread !== undefined && c.unread !== q.unread) continue;
    if (q.after && c.lastAt < q.after) continue;
    if (q.before && c.firstAt >= q.before) continue;
    if (tagIds && !c.tags.some((t) => tagIds.includes(t))) continue;
    if (named && !named.some((g) => groupShows(c, g))) continue;
    if (q.in && q.in !== 'all' && c.status !== q.in) continue;
    items.push(c);
  }
  if (byHeaders) {
    const headers = db.headersOf?.(accountId, items.map((c) => c.id)) ?? new Map(items.map((c) => [c.id, db.conversation(accountId, c.id)?.messages ?? []])); // the demo has no headersOf
    items = items.filter((c) => fits(c, headers.get(c.id)));
  }
  // Within a group, old unanswered mail is Waiting there too (asInGroup); the list's own filters as in the categories.
  const shown = shape(named ? items.map(asInGroup) : items, newestFirst, filters);
  // `matched`: every conversation found, before the list's filters, so the page leaves them out of the mail server's results.
  return { query: text, terms: q.terms, dates: { after: q.after ?? null, before: q.before ?? null }, matched: items.map((c) => c.id), ...answer(found, shown, limit) };
}

export function showConversation(config, db, mailbox, id, now = Date.now()) {
  const conversation = db.conversation(mailbox.account.id, id);
  if (!conversation) return null;
  const labels = new Map(labelMessages(conversation.messages, options(config, mailbox)).map((m) => [m.messageId, m]));
  const { forGroups, ...summary } = summarize(config, mailbox, conversation, now);
  const groups = (db.groups?.(mailbox.account.id) ?? []).filter((g) => g.keywords?.length);
  const inGroups = groups.length ? groupFinder(groups)(forGroups) : [];
  return {
    ...summary,
    keywords: [...new Set(groups.filter((g) => inGroups.includes(g.id)).flatMap((g) => g.keywords))], // of the groups it is in: marked in the reading pane
    messages: [...labels.values()].map((m) => ({
      folder: m.folder, uid: m.uid, label: m.label, mine: m.mine, seen: m.seen,
      from: { name: m.fromName, address: m.from }, to: m.recipients,
      receivedAt: m.receivedAt, hasAttachments: m.hasAttachments,
    })),
  };
}
