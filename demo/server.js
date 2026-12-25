// Stands in for the server inside the browser. Storage, mail and sending are simulated;
// sorting, conversation views and reply recipients are the product's own code.
import { listArrivals, listConversations, listTagged, listGrouped, listFiled, searchConversations, showConversation } from '../src/mail/view.js';
import { parseQuery, localOnly } from '../src/mail/query.js';
import { excerpt } from '../src/mail/excerpt.js';
import { mailFileNames, mailList } from '../src/mail/forward.js';
import { normalizeMember, isTeamMember, MAX_MEMBERS } from '../src/mail/groups.js';
import { isIn, keywordKey, keywordPattern, readKeywords, MAX_KEYWORDS } from '../public/js/keywords.js';
import { replyRecipients } from '../src/mail/recipients.js';
import { TEXT_SIZES } from '../src/mail/text-sizes.js';
import { TEXT_COLORS } from '../src/mail/text-colors.js';
import { source } from '../public/js/util.js';
import { SCHEDULED_FOLDER } from '../public/js/scheduled.js';
import { ANSWERS, ARCHIVE, ARRIVALS, SELF, TEAM, THREADS, person } from './mails.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_BYTES = 25 * 1024 * 1024;
const config = { teamDomains: [TEAM], autoDoneDays: 14 };
const mailbox = { address: SELF, account: { id: 1, since: 0 } };

let conversations; let archive; let nextId; let nextConversation; let arrivals; let answers; let signedIn = true;
let userFolders = []; let nextFolder = 1; let tags; let nextTag; let groups; let nextGroup; let signature = ''; let replies = []; let nextReply = 1; const drafts = new Map(); let scheduled = []; let nextScheduled = 1; let savedDrafts = [];
const COLORS = ['gray', 'red', 'orange', 'green', 'teal', 'blue', 'purple', 'pink'];
// Sample tags, so the sidebar shows what tags look like. Keyed by thread subject.
const SAMPLE_TAGS = [['Billing', 'blue', ['Update our invoice address', 'ขอใบเสนอราคาเพิ่ม 20 ผู้ใช้']], ['Payroll', 'purple', ['Payroll export is missing two employees', 'Payslips show the old logo']]];
// Sample groups, as the team's DEFAULT_GROUPS would give: every conversation with a client's domain.
const SAMPLE_GROUPS = [['@siamfoods.example', ['@siamfoods.example']], ['Northwind', ['@northwind.example', 'lena@fjordlogistik.example']], ['Payroll words', [], ['payroll', 'payslips', 'november export']]];
let pollSeconds = 60;
const streams = new Set();
const changed = () => streams.forEach((s) => s.dispatchEvent(new Event('change')));
setInterval(() => streams.forEach((s) => s.dispatchEvent(new MessageEvent('synced', { data: String(Date.now()) }))), 60_000); // the round the real server makes by itself

function makeMail({ from, to, cc = [], bcc = [], subject, text, at, auto = 0, seen = true, files = [], image = null }) {
  const id = nextId++;
  const mine = from.address === SELF;
  const recipients = [...to, ...cc, ...bcc];
  return {
    id, uid: id, folder: mine ? 'Sent' : 'INBOX', messageId: `<${id}@demo>`, mine, fromName: from.name, from: from.address, replyTo: [],
    get files() { return this.detail.files.map((f) => f.name); }, // for the keywords of groups, as in the database
    recipients, to: recipients.map((p) => p.address), subject, receivedAt: at, auto, seen: seen || mine, hasAttachments: files.length > 0,
    detail: { from, to, cc, bcc, text, files, image },
  };
}

export function reset() {
  nextId = 1; nextConversation = 1; arrivals = 0; answers = 0; signedIn = true;
  const now = Date.now();
  conversations = THREADS.map(({ subject, mails, done }) => {
    const client = person(mails[0][1]);
    const messages = mails.map(([hours, who, text, o = {}], i) => makeMail({
      from: person(who), to: [who === 'ann' ? client : person('ann')], cc: (o.cc ?? []).map(person), subject: i ? `Re: ${subject}` : subject,
      text, at: now - hours * HOUR, auto: o.auto, seen: !o.unread, files: (o.files ?? []).map(([name, content]) => ({ name, blob: new Blob([content], { type: 'text/plain' }) })), image: o.image,
    }));
    return { id: nextConversation++, messages, tags: [], manual: done ? { state: 'done', through: messages.at(-1).id, at: now - done * HOUR } : null };
  });
  nextTag = 1;
  tags = SAMPLE_TAGS.map(([name, color, subjects]) => {
    const tag = { id: nextTag++, name, color };
    for (const c of conversations) if (subjects.includes(c.messages[0].subject)) c.tags.push(tag.id);
    return tag;
  });
  nextGroup = 1;
  groups = SAMPLE_GROUPS.map(([name, members, keywords = []]) => ({ id: nextGroup++, name, color: 'gray', members, keywords, match: 'both', filter: { awaiting: false, answered: false } }));
  archive = [makeMail({ from: person(ARCHIVE.from), to: [person('ann')], subject: ARCHIVE.subject, text: ARCHIVE.text, at: now - ARCHIVE.hours * HOUR })];
}
reset();

/** The conversation with the keywords in its mail text, which the real server finds beforehand (src/mail/keyword-scan.js). */
const looked = (c) => {
  if (c) c.keywords = [...new Set(groups.flatMap((g) => g.keywords).map(keywordKey))].filter((k) => c.messages.some((m) => isIn(keywordPattern([k]), m.detail.text)));
  return c ?? null;
};
const db = { conversations: () => conversations.map(looked), conversation: (_, id) => looked(conversations.find((c) => c.id === id)), tags: () => tags, groups: () => groups };

/** The agent's folders: the same rules as src/db.js, without the depth limit. */
function answerFolders(method, path, body) {
  const byOrder = (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name);
  if (method === 'GET') return { items: [...userFolders].sort(byOrder) };
  if (path === 'user-folders/order') {
    for (const f of userFolders) if (f.parent === body.parent && body.ids.includes(f.id)) f.position = body.ids.indexOf(f.id) + 1;
    changed();
    return { items: [...userFolders].sort(byOrder) };
  }
  const id = Number(path.split('/')[1]);
  const folder = userFolders.find((f) => f.id === id);
  if (path.includes('/') && !folder) throw new Refusal(404, 'This folder no longer exists.');
  const inside = (x) => [x, ...userFolders.filter((f) => f.parent === x).flatMap((f) => inside(f.id))];
  if (method === 'DELETE') {
    const gone = inside(id);
    for (const c of conversations) if (gone.includes(c.userFolder)) c.userFolder = folder.parent;
    userFolders = userFolders.filter((f) => !gone.includes(f.id));
    changed();
    return { ok: true };
  }
  const name = body.name === undefined ? folder.name : String(body.name).replace(/\s+/g, ' ').trim().slice(0, 40);
  const parent = body.parent === undefined ? folder?.parent ?? null : body.parent;
  if (!name) throw new Refusal(400, 'Give the folder a name.');
  if (folder && inside(id).includes(parent)) throw new Refusal(409, 'A folder cannot be moved into itself.');
  if (userFolders.some((f) => f !== folder && f.parent === parent && f.name.toLowerCase() === name.toLowerCase())) throw new Refusal(409, 'There is already a folder with this name here.');
  const color = COLORS.includes(body.color) ? body.color : folder?.color ?? 'gray';
  const saved = folder ? Object.assign(folder, { name, parent, color }) : { id: nextFolder++, name, parent, color };
  if (!folder) userFolders.push(saved);
  changed();
  return saved;
}
const everything = () => [...conversations.flatMap((c) => c.messages.map((m) => ({ m, conversationId: c.id }))), ...archive.map((m) => ({ m, conversationId: null }))];
const findMail = (params) => (params.get('folder') === SCHEDULED_FOLDER ? waitingMail(params.get('uid')) : params.get('folder') === 'Drafts' ? savedDrafts.find((d) => d.m.uid === Number(params.get('uid'))) : everything().find(({ m }) => m.folder === params.get('folder') && m.uid === Number(params.get('uid'))));

// ---- what the demo buttons do ----

export function receiveNew() {
  const a = ARRIVALS[arrivals++ % ARRIVALS.length];
  conversations.push({ id: nextConversation++, manual: null, tags: [], messages: [makeMail({ from: person(a.from), to: [person('ann')], subject: a.subject, text: a.text, at: Date.now(), seen: false })] });
  changed();
  return person(a.from).name;
}

/** A client writes again in the open conversation if it was answered, otherwise in the latest answered one. */
export function receiveAnswer(openId) {
  const open = [...listConversations(config, db, mailbox, 'responded', 100).items, ...listConversations(config, db, mailbox, 'done', 100).items];
  const target = open.find((c) => c.id === openId) ?? open[0];
  if (!target) return null;
  const c = db.conversation(1, target.id);
  const [who] = target.people;
  const subject = c.messages[0].subject;
  c.messages.push(makeMail({ from: who, to: [person('ann')], subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, text: ANSWERS[answers++ % ANSWERS.length], at: Date.now(), seen: false }));
  changed();
  return who.name || who.address;
}

/** Moving every mail back in time looks the same as time passing. Returns how many closed by themselves. */
export function skipDays(days) {
  const closed = () => showAll().filter((c) => c.reason === 'auto-closed').length;
  const showAll = () => listConversations(config, db, mailbox, 'done', 1000).items;
  const before = closed();
  for (const { m } of everything()) m.receivedAt -= days * DAY;
  for (const c of conversations) if (c.manual) c.manual.at -= days * DAY;
  changed();
  return closed() - before;
}

// ---- the API the interface talks to ----

class Refusal extends Error { constructor(status, message) { super(message); this.status = status; } }
const gone = () => new Refusal(404, 'This conversation is no longer in the mailbox.');

function recipients(text, incomplete = false) {
  return (text ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean).map((entry) => {
    const [, name = '', address] = entry.match(/^(.*?)\s*<([^<>]+)>$/) ?? [null, '', entry];
    if (incomplete && !/^[^\s@<>]+@[^\s@<>]+$/.test(address)) return { name: '', address: entry };
    if (!/^[^\s@<>]+@[^\s@<>]+$/.test(address)) throw new Refusal(400, `“${entry}” is not a valid email address.`);
    const known = everything().flatMap(({ m }) => [m.detail.from, ...m.recipients]).find((p) => p.address === address.toLowerCase());
    return { name: name || known?.name || '', address: address.toLowerCase() };
  });
}

const asFile = (m) => `From: ${m.fromName} <${m.from}>\r\nTo: ${m.to.join(', ')}\r\nSubject: ${m.subject}\r\nDate: ${new Date(m.receivedAt).toUTCString()}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${m.detail.text}`;

/** The mail that a filled-in form becomes, and the conversation it answers. */
function written(form, incomplete = false) {
  const [to, cc, bcc] = ['to', 'cc', 'bcc'].map((f) => recipients(form.get(f), incomplete));
  if (!incomplete && !to.length && !cc.length && !bcc.length) throw new Refusal(400, 'Add at least one recipient.');
  const saved = form.get('savedUid') ? draftAt(form.get('savedUid'), { gone: true }) : null;
  const files = [...saved ? JSON.parse(form.get('kept')).map((i) => saved.m.detail.files[i]) : [], ...form.getAll('files').map((f) => ({ name: f.name, blob: f }))];
  const together = mailList(form.get('mails'));
  const names = mailFileNames(together.map((m) => m.subject));
  together.forEach((ref, i) => {
    const m = everything().find((x) => x.m.folder === ref.folder && x.m.uid === ref.uid)?.m;
    if (m) files.push({ name: names[i], blob: new Blob([asFile(m)], { type: 'message/rfc822' }) });
  });
  const mode = saved?.mode ?? form.get('mode');
  const original = saved ? saved.original : mode === 'new' ? null : findMail(form);
  let text = form.get('text');
  const quoted = original && form.get('quote') !== 'false';
  if (saved) {
    if (quoted) text += saved.quote;
  } else if (original && mode === 'forward') {
    text += `\n\n---------- Forwarded message ----------\nFrom: ${original.m.fromName} <${original.m.from}>\nSubject: ${original.m.subject}\n\n${original.m.detail.text}`;
    files.push(...original.m.detail.files);
  } else if (quoted) {
    text += `\n\n${original.m.fromName} wrote:\n${original.m.detail.text.split('\n').map((l) => `> ${l}`).join('\n')}`;
  }
  return { original, mode, saved, quoted, quote: text.slice(form.get('text').length), mail: makeMail({ from: person('ann'), to, cc, bcc, subject: form.get('subject'), text, at: Date.now(), files }) };
}

/** Save draft: the page keeps it; in the app the mail server's Drafts folder does. */
/** `gone`: it was sent or is scheduled; kept because the scheduled mail and Cancel still need it. */
const draftAt = (uid, { gone = false } = {}) => {
  const found = savedDrafts.find((d) => d.m.uid === Number(uid));
  if (!found || (found.gone && !gone)) throw new Refusal(404, 'This draft is no longer in the Drafts folder: it was sent, changed or deleted somewhere else. Copy your text into a new mail to go on.');
  return found;
};
function answerDrafts(method, params, form) {
  if (method === 'GET') {
    const { m, fields, quoted, quote } = draftAt(params.get('uid'));
    return { ...fields, quoteHtml: quoted ? escape(quote).replace(/\n/g, '<br>') : null, files: m.detail.files.map((f, index) => ({ index, name: f.name, type: f.blob.type, size: f.blob.size })) };
  }
  const { mail, original, mode, saved, quoted, quote } = written(form, true);
  savedDrafts = [...savedDrafts.filter((d) => d !== saved), { m: { ...mail, folder: 'Drafts' }, original, mode, quoted, quote, fields: Object.fromEntries(['to', 'cc', 'bcc', 'subject', 'html'].map((f) => [f, form.get(f)])) }];
  drafts.delete(form.get('draftKey'));
  changed();
  return { folder: 'Drafts', uid: mail.uid, warnings: [] };
}

/** A mail of the Scheduled list, as the reading pane asks for it. */
function waitingMail(id) {
  const m = scheduled.find((x) => x.id === id);
  return m && { m: { ...written(m.form).mail, folder: SCHEDULED_FOLDER, uid: Number(id) } };
}

function send(form, scheduledFor = null) {
  const { original, mode, saved, mail } = written(form);
  if (saved) saved.gone = true;
  let c = mode === 'reply' && original?.conversationId ? db.conversation(1, original.conversationId) : null;
  if (!c) conversations.push((c = { id: nextConversation++, manual: null, tags: [], messages: [] }));
  if (scheduledFor) mail.detail.scheduledFor = scheduledFor;
  c.messages.push(mail);
  if (form.get('markDone') === 'true') c.manual = { state: 'done', through: mail.id, at: Date.now() };
  changed();
  return { conversationId: c.id, warnings: [] };
}

/** Schedule send: here the page itself sends it at its time; in the app the mail server does. */
function answerScheduled(method, path, body) {
  const plan = (m) => { clearTimeout(m.timer); m.timer = setTimeout(() => { scheduled = scheduled.filter((x) => x !== m); send(m.form, m.chosen); }, Math.min(m.at - Date.now(), 2 ** 31 - 1)); };
  if (path === 'scheduled') return { available: true, items: scheduled.map(({ id, at, subject, to, conversationId }) => ({ id, at, subject, to, conversationId })).sort((a, b) => a.at - b.at) };
  if (path === 'schedule') {
    const to = ['to', 'cc', 'bcc'].flatMap((f) => recipients(body.get(f)));
    if (!to.length) throw new Refusal(400, 'Add at least one recipient.');
    const m = { id: String(nextScheduled++), at: Number(body.get('at')), chosen: Number(body.get('at')), subject: body.get('subject'), to, form: body, conversationId: body.get('mode') === 'reply' ? findMail(body)?.conversationId ?? null : null };
    const saved = body.get('savedUid') ? draftAt(body.get('savedUid')) : null;
    if (saved) { saved.gone = true; m.conversationId = saved.mode === 'reply' ? saved.original?.conversationId ?? null : null; }
    scheduled.push(m);
    drafts.delete(body.get('draftKey'));
    plan(m);
    changed();
    return { id: m.id, at: m.at, warnings: [] };
  }
  const m = scheduled.find((x) => x.id === path.split('/')[1]);
  if (!m) throw new Refusal(404, 'This mail is no longer scheduled.');
  if (method === 'POST') { m.at = body.now ? Date.now() : body.at; if (!body.now) m.chosen = m.at; plan(m); changed(); return { at: m.at }; }
  clearTimeout(m.timer);
  scheduled = scheduled.filter((x) => x !== m);
  changed();
  if (m.form.get('savedUid')) return { key: null, kept: false, files: 0, saved: answerDrafts('POST', null, m.form) };
  const key = m.form.get('draftKey');
  if (drafts.has(key)) return { key, kept: false, files: 0 };
  drafts.set(key, { ...Object.fromEntries(['to', 'cc', 'bcc', 'subject', 'html'].map((f) => [f, m.form.get(f)])), quote: m.form.get('quoteState'), signature: m.form.get('signed') === 'true', mails: mailList(m.form.get('mails')) });
  return { key, kept: true, files: m.form.getAll('files').length };
}

function answerTags(method, path, body) {
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const clean = (name) => {
    const n = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!n) throw new Refusal(400, 'Give the tag a name.');
    if (n.length > 40) throw new Refusal(400, 'Tag names can be up to 40 characters.');
    return n;
  };
  const taken = (name, except) => tags.some((t) => t.id !== except && t.name.toLowerCase() === name.toLowerCase());
  if (path === 'tags' && method === 'GET') return { items: [...tags].sort(byName), colors: COLORS };
  if (path === 'tags' && method === 'POST') {
    const name = clean(body.name);
    if (taken(name)) throw new Refusal(409, 'You already have a tag with this name.');
    const tag = { id: nextTag++, name, color: COLORS.includes(body.color) ? body.color : 'gray' };
    tags.push(tag);
    changed();
    return tag;
  }
  const tag = tags.find((t) => t.id === Number(path.split('/')[1]));
  if (!tag) throw new Refusal(404, 'This tag no longer exists.');
  if (method === 'PATCH') {
    const name = body.name === undefined ? tag.name : clean(body.name);
    if (taken(name, tag.id)) throw new Refusal(409, 'You already have a tag with this name.');
    Object.assign(tag, { name, color: COLORS.includes(body.color) ? body.color : tag.color });
  } else if (method === 'DELETE') {
    tags = tags.filter((t) => t !== tag);
    for (const c of conversations) c.tags = c.tags.filter((t) => t !== tag.id);
  }
  changed();
  return method === 'DELETE' ? { ok: true } : tag;
}

function answerGroups(method, path, body) {
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const clean = (name) => {
    const n = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!n) throw new Refusal(400, 'Give the group a name.');
    if (n.length > 40) throw new Refusal(400, 'Group names can be up to 40 characters.');
    return n;
  };
  const members = (list = []) => {
    if (list.length > MAX_MEMBERS) throw new Refusal(400, 'A group can have up to 1,000 domains and addresses.');
    return [...new Set(list.map((text) => {
      const m = normalizeMember(text);
      if (!m) throw new Refusal(400, `“${String(text).trim()}” is not a domain like @abc.com or an email address like john@abc.com.`);
      if (isTeamMember(m, config.teamDomains)) throw new Refusal(400, `${m} is your team’s own address, so it would match almost every conversation.`);
      return m;
    }))].sort();
  };
  const keywordsOf = (list = []) => {
    const { keywords } = readKeywords(list.join('\n'));
    if (keywords.length > MAX_KEYWORDS) throw new Refusal(400, 'A group can have up to 50 keywords.');
    return keywords.sort(new Intl.Collator().compare);
  };
  const filterOf = (f, was = { awaiting: false, answered: false }) => (f ? { awaiting: f.awaiting === true, answered: f.answered === true } : was);
  const taken = (name, except) => groups.some((g) => g.id !== except && g.name.toLowerCase() === name.toLowerCase());
  if (path === 'groups' && method === 'GET') return { items: [...groups].sort(byName) };
  if (path === 'groups' && method === 'POST') {
    const name = clean(body.name);
    if (taken(name)) throw new Refusal(409, 'You already have a group with this name.');
    const group = { id: nextGroup++, name, color: COLORS.includes(body.color) ? body.color : 'gray', members: members(body.members), keywords: keywordsOf(body.keywords), match: body.match ?? 'both', filter: filterOf(body.filter) };
    groups.push(group);
    changed();
    return group;
  }
  const group = groups.find((g) => g.id === Number(path.split('/')[1]));
  if (!group) throw new Refusal(404, 'This group no longer exists.');
  if (method === 'PATCH') {
    const name = body.name === undefined ? group.name : clean(body.name);
    if (taken(name, group.id)) throw new Refusal(409, 'You already have a group with this name.');
    Object.assign(group, { name, color: COLORS.includes(body.color) ? body.color : group.color, members: body.members === undefined ? group.members : members(body.members), keywords: body.keywords === undefined ? group.keywords : keywordsOf(body.keywords), match: body.match ?? group.match, filter: filterOf(body.filter, group.filter) });
  } else if (method === 'DELETE') groups = groups.filter((g) => g !== group);
  changed();
  return method === 'DELETE' ? { ok: true } : group;
}

function answer(method, url, body) {
  const path = url.pathname.replace(/^.*?\/api\//, '');
  const params = url.searchParams;
  if (path === 'remember') return { available: false }; // Remember me is for the desktop app only
  if (path === 'update') return { available: false }; // Update Version is for the desktop app only
  if (path === 'session') {
    if (method === 'POST') { signedIn = true; return { email: SELF }; }
    if (method === 'DELETE') { signedIn = false; return { ok: true }; }
    if (!signedIn) throw new Refusal(401, 'Sign in to continue.');
    return { email: SELF, name: person('ann').name, autoDoneDays: config.autoDoneDays, historyDays: 30, maxAttachmentBytes: MAX_BYTES, textSizes: TEXT_SIZES, textColors: TEXT_COLORS, canSchedule: true, lastSync: Date.now(), pollSeconds };
  }
  if (path === 'arrivals') return listArrivals(config, db, mailbox, Date.now(), params.get('plain') === 'true');
  if (path === 'conversations') {
    const limit = Number(params.get('limit')) || 100;
    const filters = { unread: params.get('unread') === 'true', attachments: params.get('attachments') === 'true', reverse: params.get('reverse') === 'true' };
    if (params.has('group')) {
      const found = listGrouped(config, db, mailbox, Number(params.get('group')), limit, Date.now(), filters);
      if (!found) throw new Refusal(404, 'This group no longer exists.');
      return found;
    }
    if (params.has('userFolder')) return listFiled(config, db, mailbox, Number(params.get('userFolder')), limit, Date.now(), filters);
    return params.has('tag') ? listTagged(config, db, mailbox, Number(params.get('tag')), limit, Date.now(), filters)
      : listConversations(config, db, mailbox, params.get('category'), limit, Date.now(), filters);
  }
  const [, id, action] = path.match(/^conversations\/(\d+)(\/move|\/tags)?$/) ?? [];
  if (id) {
    const c = db.conversation(1, Number(id));
    if (!c) throw gone();
    if (action === '/move') {
      c.manual = body.to === 'auto' ? null : { state: body.to, through: body.lastId, at: Date.now(), ...(body.until ? { until: body.until } : {}) };
      changed();
    }
    if (action === '/tags') {
      c.tags = [...new Set(body.tags)].filter((t) => tags.some((x) => x.id === t)).sort((a, b) => a - b);
      changed();
      return { tags: c.tags };
    }
    return showConversation(config, db, mailbox, c.id);
  }
  if (path === 'user-folders' || path.startsWith('user-folders/')) return answerFolders(method, path, body);
  if (path === 'conversations/folder') {
    for (const c of conversations) if (body.ids.includes(c.id)) c.userFolder = body.folder;
    changed();
    return { changed: body.ids.length };
  }
  if (path === 'tags' || path.startsWith('tags/')) return answerTags(method, path, body);
  if (path === 'groups' || path.startsWith('groups/')) return answerGroups(method, path, body);
  if (path === 'mail') {
    const hit = findMail(params);
    if (!hit) throw gone();
    const { m } = hit;
    const { from, to, cc, bcc, files, image } = m.detail;
    if (!m.seen) { m.seen = true; setTimeout(changed); }
    const plain = (list) => list.map((p) => p.address);
    return {
      folder: m.folder, uid: m.uid, from, to, cc, bcc, subject: m.subject, date: m.receivedAt, scheduledFor: m.detail.scheduledFor ?? null, hasBlockedImages: !!image,
      attachments: files.map((f, index) => ({ index, name: f.name, type: f.blob.type, size: f.blob.size, preview: /^image\/(png|jpeg|gif|webp|bmp)/.test(f.blob.type) ? 'image' : /^text\/plain/.test(f.blob.type) ? 'text' : null })),
      reply: replyRecipients({ mine: m.mine, from: m.from, replyTo: [], to: plain(to), cc: plain(cc) }, SELF),
    };
  }
  if (path === 'search/local') return searchConversations(config, db, mailbox, params.get('q'), 200, Date.now(), { unread: params.get('unread') === 'true', attachments: params.get('attachments') === 'true', reverse: params.get('reverse') === 'true' });
  if (path === 'folders') return { items: [{ path: 'Drafts', name: 'Drafts', delimiter: '/', role: 'drafts' }] }; // the only mail server folder of the demo
  if (path === 'folder') {
    const items = savedDrafts.filter((d) => !d.gone).map(({ m }) => ({ folder: m.folder, uid: m.uid, mine: true, seen: true, hasAttachments: m.hasAttachments, from: m.detail.from, to: m.recipients, subject: m.subject, receivedAt: m.receivedAt, conversationId: null }));
    return { folder: 'Drafts', total: items.length, page: 0, pageSize: 50, items: items.sort((a, b) => b.receivedAt - a.receivedAt) };
  }
  if (path === 'drafts') return answerDrafts(method, params, body);
  if (path === 'backup') return { conversations: 0, tags: 0, replies: 0, signature: false, unmatched: 0 }; // nothing is kept in the demo
  if (path === 'mail/move') {
    const gone = new Set(body.ids ?? []);
    conversations = conversations.filter((c) => !gone.has(c.id));
    for (const ref of body.items ?? []) if (ref.folder === 'Drafts') savedDrafts = savedDrafts.filter((d) => d.m.uid !== ref.uid);
    changed();
    return { moved: [] };
  }
  if (path === 'mail/quote') {
    const { m } = findMail(params);
    return { html: `<br>${escape(`${m.fromName} wrote:`)}<blockquote>${escape(m.detail.text).replace(/\n/g, '<br>')}</blockquote>` };
  }
  if (path === 'search') {
    const q = parseQuery(params.get('q'));
    if (localOnly(q)) return { items: [], limited: false, terms: q.terms };
    const has = (values, needle) => !needle || values.join('\n').toLowerCase().includes(needle);
    const items = everything().filter(({ m }) => q.words.every((w) => has([m.subject, m.detail.text, m.fromName, m.from, ...m.recipients.flatMap((p) => [p.name, p.address])], w))
      && (q.from === 'me' ? m.mine : has([m.fromName, m.from], q.from)) && (q.to === 'me' ? m.recipients.some((p) => p.address === SELF) : has(m.recipients.flatMap((p) => [p.name, p.address]), q.to)) && has([m.subject], q.subject)
      && (!q.after || m.receivedAt >= q.after) && (!q.before || m.receivedAt < q.before))
      .map(({ m, conversationId }) => ({ folder: m.folder, uid: m.uid, mine: m.mine, seen: m.seen, hasAttachments: m.detail.files.length > 0, from: m.detail.from, to: m.recipients, subject: m.subject, receivedAt: m.receivedAt, conversationId,
        excerpt: q.words.length ? excerpt(m.detail.text, q.words) : '' }))
      .sort((a, b) => b.receivedAt - a.receivedAt);
    return { items, limited: false, terms: q.terms };
  }
  if (path === 'send') return send(body);
  if (path === 'schedule' || path === 'scheduled' || path.startsWith('scheduled/')) return answerScheduled(method, path, body);
  if (path === 'conversations/mails') {
    return { items: body.ids.flatMap((id) => db.conversation(1, id)?.messages ?? []).map((m) => ({ folder: m.folder, uid: m.uid, subject: m.subject, from: m.detail.from, date: m.receivedAt, size: new Blob([asFile(m)]).size })) };
  }
  if (path === 'conversations/read') {
    for (const id of body.ids) for (const m of db.conversation(1, id)?.messages ?? []) if (!m.mine) m.seen = body.seen;
    changed();
    return { changed: body.ids.length };
  }
  if (path === 'draft') {
    const key = params.get('key') ?? body?.key;
    if (method === 'PUT') drafts.set(key, body.data); else if (method === 'DELETE') drafts.delete(key);
    return method === 'GET' ? { data: drafts.get(key) ?? null } : { ok: true };
  }
  if (path === 'contacts') {
    const q = params.get('q').toLowerCase();
    const people = everything().flatMap(({ m }) => [m.detail.from, ...m.recipients]).filter((p) => p.address !== SELF && `${p.name} ${p.address}`.toLowerCase().includes(q));
    return { items: [...new Map(people.map((p) => [p.address, p])).values()].slice(0, 8) };
  }
  if (path === 'replies' || path.startsWith('replies/')) {
    const id = Number(path.split('/')[1]);
    if (method === 'POST') replies.push({ id: nextReply++, name: body.name.trim(), body: body.body });
    else if (method === 'PUT') Object.assign(replies.find((r) => r.id === id) ?? {}, { name: body.name.trim(), body: body.body });
    else if (method === 'DELETE') replies = replies.filter((r) => r.id !== id);
    return method === 'GET' ? { items: replies } : method === 'DELETE' ? { ok: true } : replies.find((r) => r.id === id) ?? replies.at(-1);
  }
  if (path === 'fetch-every') { pollSeconds = body.seconds; return { seconds: pollSeconds }; }
  if (path === 'sync') return { lastSync: Date.now() };
  if (path === 'mailbox') {
    const [sent, inbox] = [true, false].map((mine) => everything().filter(({ m }) => m.mine === mine).length);
    const folder = (name, n, isSent) => ({ path: name, sent: isSent, exists: n, onServer: n, loaded: n, loadingOlder: false });
    return { folders: [folder('INBOX', inbox, false), folder('Sent', sent, true)], conversations: conversations.length, loadingOlder: false };
  }
  if (path === 'signature') {
    if (method === 'PUT') signature = body.html;
    return { html: signature };
  }
  throw new Refusal(404, 'Not part of the demo.');
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, { method = 'GET', body } = {}) => {
  if (String(input).startsWith('blob:')) return realFetch(input); // the preview of a sample file
  const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  await new Promise((r) => setTimeout(r, method === 'GET' ? 60 : 250));
  try {
    return json(200, answer(method, new URL(input, 'https://demo.example'), typeof body === 'string' ? JSON.parse(body) : body));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return json(error.status, { error: error.message });
  }
};

window.EventSource = class extends EventTarget {
  constructor() { super(); streams.add(this); }
  close() { streams.delete(this); }
};

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
source.showBody = (frame, ref, images) => {
  const { text, image } = findMail(new URLSearchParams(ref)).m.detail;
  const picture = image ? `<p><br><img width="150" height="36" ${images ? `alt="Northwind" src="${image}"` : 'aria-label="Northwind"'}></p>` : '';
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="css/mail-body.css"><div class="plain">${escape(text)}</div>${picture}`;
};
source.attachmentUrl = (ref, index) => URL.createObjectURL(findMail(new URLSearchParams(ref)).m.detail.files[index].blob);
source.previewUrl = source.attachmentUrl;
source.zipUrl = () => null;
