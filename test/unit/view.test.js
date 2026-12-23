import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db.js';
import { listConversations, listTagged, listGrouped, listFiled } from '../../src/mail/view.js';

const DAY = 86_400_000;
const SELF = 'ann@team.test';
const T0 = Date.UTC(2026, 0, 10);
const config = { teamDomains: ['team.test'], autoDoneDays: 14 };
const mail = (uid, extra) => ({ folder: 'INBOX', uid, messageId: `<${uid}>`, links: [], mine: false, fromName: '', from: 'kim@client.test', replyTo: [],
  recipients: [{ name: '', address: SELF }], subject: `S${uid}`, receivedAt: T0 + uid, auto: 0, seen: false, hasAttachments: false, ...extra });

test('the kept summaries follow every change, and statuses that change with time', () => {
  const db = openDatabase(':memory:');
  const account = db.account(SELF, 0);
  const mailbox = { address: SELF, account };
  const sync = (changes) => db.applySync(account.id, SELF, { folders: [], added: [], removed: [], seen: [], ...changes });
  const list = (category, now = T0 + DAY) => listConversations(config, db, mailbox, category, 100, now);
  const subjects = (category, now) => list(category, now).items.map((c) => c.subject).sort();

  sync({ added: [mail(1), mail(2), mail(3)] });
  assert.deepEqual(subjects('new'), ['S1', 'S2', 'S3']);
  // A reply: Responded now, Done by itself after 14 days.
  sync({ added: [mail(4, { folder: 'Sent', mine: true, from: SELF, recipients: [{ name: '', address: 'kim@client.test' }], subject: 'Re: S1', links: ['<1>'], receivedAt: T0 + DAY })] });
  assert.deepEqual(subjects('responded', T0 + 2 * DAY), ['S1']);
  assert.deepEqual(subjects('done', T0 + 16 * DAY), ['S1'], 'the time came: no new mail needed');
  assert.deepEqual(subjects('done', T0 + 2 * DAY), [], 'and back, for a request with an earlier clock');
  // Read elsewhere, moved by hand, tagged, deleted on the server.
  const s2 = list('new').items.find((c) => c.subject === 'S2');
  const row = db.conversation(account.id, s2.id).messages[0];
  sync({ seen: [{ id: row.id, seen: true }] });
  assert.equal(list('new').items.find((c) => c.id === s2.id).unread, false);
  assert.equal(list('all').counts.unread, list('all').items.filter((c) => c.unread).length, 'counts.unread is what a plain mail client shows');
  db.move(account.id, s2.id, 'done', row.id, T0);
  assert.deepEqual(subjects('done'), ['S2']);
  const tag = db.createTag(account.id, 'VIP', 'red');
  db.setTags(account.id, s2.id, [tag.id]);
  assert.deepEqual(listTagged(config, db, mailbox, tag.id, 100, T0 + DAY).items.map((c) => c.id), [s2.id]);
  db.deleteTag(account.id, tag.id);
  assert.deepEqual(list('done').items.find((c) => c.id === s2.id).tags, []);
  sync({ removed: [row.id] });
  assert.deepEqual(subjects('done'), []);
  assert.equal(db.conversation(account.id, s2.id), null, 'an emptied conversation is gone');
  // A snooze ends by itself.
  const s3 = list('new').items.find((c) => c.subject === 'S3');
  db.move(account.id, s3.id, 'snoozed', s3.lastId, T0, T0 + 3 * DAY);
  assert.deepEqual(subjects('snoozed', T0 + 2 * DAY), ['S3']);
  assert.deepEqual(subjects('waiting', T0 + 4 * DAY), ['S3']);
  // The client writes again before anyone answered: from New straight to Waiting.
  sync({ added: [mail(5)] });
  assert.deepEqual(subjects('new', T0 + 4 * DAY), ['S5']);
  sync({ added: [mail(6, { subject: 'Re: S5', links: ['<5>'] })] });
  assert.deepEqual(subjects('new', T0 + 4 * DAY), []);
  assert.deepEqual(subjects('waiting', T0 + 4 * DAY), ['S3', 'S5']);
  assert.deepEqual({ ...list('waiting', T0 + 4 * DAY).counts, unread: 0 }, { unread: 0, new: 0, waiting: 2, responded: 1, done: 0, other: 0, snoozed: 0 });
});

test('a group lists every conversation with one of its addresses, and its counts follow a changed group at once', () => {
  const db = openDatabase(':memory:');
  const account = db.account(SELF, 0);
  const mailbox = { address: SELF, account };
  const from = (uid, address, extra = {}) => mail(uid, { from: address, ...extra });
  db.applySync(account.id, SELF, { folders: [], removed: [], seen: [], added: [
    from(1, 'alice@abc.com'), from(2, 'bob@abc.com'), from(3, 'carol@sales.abc.com'), from(4, 'john@smith.com'), from(5, 'zoe@other.com'),
    mail(6, { folder: 'Sent', mine: true, from: SELF, recipients: [{ name: '', address: 'bob@abc.com' }], subject: 'Re: S2', links: ['<2>'], receivedAt: T0 + DAY }),
  ] });
  const group = db.createGroup(account.id, 'ABC', ['@abc.com']);
  const at = T0 + 2 * DAY;
  const subjects = () => listGrouped(config, db, mailbox, group.id, 100, at).items.map((c) => c.subject).sort();
  assert.deepEqual(subjects(), ['S1', 'S2', 'S3'], 'alice, bob (answered) and a subdomain');
  assert.deepEqual(listConversations(config, db, mailbox, 'new', 100, at).groupCounts, { [group.id]: { all: 3, waiting: 2 } }, 'waiting: New and Waiting only');
  db.updateGroup(account.id, group.id, { members: ['@abc.com', 'john@smith.com'] }); // no touch(): read fresh
  assert.deepEqual(subjects(), ['S1', 'S2', 'S3', 'S4']);
  assert.equal(listGrouped(config, db, mailbox, group.id + 1, 100, at), null, 'no such group');
  assert.equal(listGrouped(config, db, mailbox, group.id, 100, at).items[0].addresses, undefined, 'the addresses stay on the server');
});

test('a group’s own filter: Waiting for Respond and Responded by who wrote last, however old; the categories do not change', () => {
  const db = openDatabase(':memory:');
  const account = db.account(SELF, 0);
  const mailbox = { address: SELF, account };
  const reply = (uid, to, links, receivedAt) => mail(uid, { folder: 'Sent', mine: true, from: SELF, recipients: [{ name: '', address: to }], subject: `Re: ${links}`, links: [links], receivedAt });
  db.applySync(account.id, SELF, { folders: [], removed: [], seen: [], added: [
    mail(1, { from: 'alice@abc.com' }), // waiting for our reply
    mail(2, { from: 'bob@abc.com' }), reply(3, 'bob@abc.com', '<2>', T0 + DAY), // answered 30 days ago: Done by now
    mail(4, { from: 'carol@abc.com' }), // the client wrote last, marked done by hand: needs no reply
  ] });
  const carol = db.conversations(account.id).find((c) => c.messages[0].from === 'carol@abc.com');
  db.move(account.id, carol.id, 'done', Math.max(...carol.messages.map((m) => m.id)), T0);
  const group = db.createGroup(account.id, 'ABC', ['@abc.com']);
  const at = T0 + 31 * DAY;
  const shown = (filter) => {
    db.updateGroup(account.id, group.id, { filter });
    return listGrouped(config, db, mailbox, group.id, 100, at).items.map((c) => c.subject).sort();
  };
  const categories = () => { const { unread, ...rest } = listConversations(config, db, mailbox, 'new', 100, at).counts; return rest; };
  const before = categories();
  assert.deepEqual(before, { new: 1, waiting: 0, responded: 0, done: 2, other: 0, snoozed: 0 }, 'bob is Done after 14 days');

  assert.deepEqual(shown({ awaiting: true }), ['S1']);
  assert.deepEqual(listConversations(config, db, mailbox, 'new', 100, at).groupCounts[group.id], { all: 1, waiting: 1 }, 'the sidebar number follows the filter');
  assert.deepEqual(shown({ answered: true }), ['S2'], 'answered a month ago still counts');
  assert.deepEqual(shown({ awaiting: true, answered: true }), ['S1', 'S2', 'S4'], 'both: everything');
  assert.deepEqual(shown({}), ['S1', 'S2', 'S4'], 'neither: everything');
  assert.deepEqual(listGrouped(config, db, mailbox, group.id, 100, at).items.map((c) => c.subject), ['S2', 'S4', 'S1'], 'newest first: the latest mail on top');
  assert.deepEqual(categories(), before, 'the five categories are not touched');
});

test('in a group, unanswered mail is unanswered however old: history Done shows there as Waiting for Respond', () => {
  const db = openDatabase(':memory:');
  const account = db.account(SELF, T0 + 10 * DAY); // first sign-in minus HISTORY_DAYS: mail before it is history
  const mailbox = { address: SELF, account };
  db.applySync(account.id, SELF, { folders: [], removed: [], seen: [], added: [
    mail(1, { from: 'alice@abc.com' }), mail(2, { from: 'alice@abc.com', links: ['<1>'], subject: 'Re: S1', receivedAt: T0 + DAY }), // old, unanswered
    mail(3, { from: 'bob@abc.com', receivedAt: T0 + 20 * DAY }), // recent, unanswered
  ] });
  const group = db.createGroup(account.id, 'ABC', ['@abc.com']);
  db.updateGroup(account.id, group.id, { filter: { awaiting: true } });
  const at = T0 + 30 * DAY;
  const listed = listConversations(config, db, mailbox, 'new', 100, at);
  assert.deepEqual(listed.counts, { new: 1, waiting: 0, responded: 0, done: 1, other: 0, snoozed: 0, unread: 2 }, 'the categories keep the history rule');
  const alice = listGrouped(config, db, mailbox, group.id, 100, at).items.find((c) => c.subject === 'S1');
  assert.equal(alice.status, 'waiting');
  assert.equal(alice.since, T0 + DAY, 'the wait counts from the client’s latest mail');
  assert.equal(listGrouped(config, db, mailbox, group.id, 100, at, {}, true).items.length, 2, 'a plain mail client ignores the group’s filter');
  assert.deepEqual(listed.groupCounts[group.id], { all: 2, waiting: 2 }, 'and the group’s New + Waiting number counts it');
});

test('New and Waiting are newest first, Snoozed by what wakes up next; reverse turns each around', () => {
  const db = openDatabase(':memory:');
  const account = db.account(SELF, 0);
  const mailbox = { address: SELF, account };
  db.applySync(account.id, SELF, { folders: [], added: [mail(1), mail(2), mail(3)], removed: [], seen: [] });
  const list = (category, reverse) => listConversations(config, db, mailbox, category, 100, T0 + DAY, { reverse }).items;
  const subjects = (category) => [false, true].map((reverse) => list(category, reverse).map((c) => c.subject));
  assert.deepEqual(subjects('new'), [['S3', 'S2', 'S1'], ['S1', 'S2', 'S3']]);
  const all = list('new');
  for (const c of all) db.move(account.id, c.id, 'waiting', c.lastId, T0 + c.lastId);
  assert.deepEqual(subjects('waiting').map((s) => s.length), [3, 3]);
  assert.deepEqual(subjects('waiting')[0], subjects('waiting')[1].toReversed());
  for (const c of all) db.move(account.id, c.id, 'snoozed', c.lastId, T0, T0 + (2 + c.lastId) * DAY);
  assert.deepEqual(subjects('snoozed'), [['S1', 'S2', 'S3'], ['S3', 'S2', 'S1']]);
});

test('a filed conversation is listed in its folder only there, keeps its category, and follows merge, delete and backup', () => {
  const setup = () => {
    const db = openDatabase(':memory:');
    const account = db.account(SELF, 0);
    const mailbox = { address: SELF, account };
    const sync = (added) => db.applySync(account.id, SELF, { folders: [], added, removed: [], seen: [] });
    return { db, account, id: account.id, mailbox, sync };
  };
  const { db, id, mailbox, sync } = setup();
  sync([mail(1), mail(2)]);
  const filed = (folder) => listFiled(config, db, mailbox, folder, 100, T0 + DAY);
  const subjects = (folder) => filed(folder).items.map((c) => c.subject).sort();
  const [one, two] = listConversations(config, db, mailbox, 'new', 100, T0 + DAY).items.toSorted((a, b) => a.since - b.since);
  const clients = db.createUserFolder(id, 'Clients');
  const abc = db.createUserFolder(id, 'ABC', clients.id);
  assert.equal(db.updateUserFolder(id, abc.id, { color: 'red' }).color, 'red');

  assert.equal(db.fileConversations(id, [one.id], clients.id), 1);
  assert.equal(db.fileConversations(id, [one.id], abc.id), 1, 'filing again moves it: one folder only');
  assert.deepEqual([subjects(0), subjects(clients.id), subjects(abc.id)], [['S2'], [], ['S1']]);
  assert.deepEqual(filed(0).folderCounts, { 0: 1, [abc.id]: 1 });
  assert.equal(listConversations(config, db, mailbox, 'new', 100, T0 + DAY).total, 2, 'the categories do not change');

  const backup = db.backup(id);
  assert.deepEqual(backup.folders, [{ path: ['Clients'], color: 'gray' }, { path: ['Clients', 'ABC'], color: 'red' }]);
  const second = setup();
  second.sync([mail(1), mail(2)]);
  const result = second.db.restore(second.id, backup);
  assert.equal(result.folders, 2);
  assert.deepEqual(second.db.userFolders(second.id).map((f) => [f.name, f.color]).sort(), [['ABC', 'red'], ['Clients', 'gray']]);
  const names = new Map(second.db.userFolders(second.id).map((f) => [f.id, f.name]));
  assert.deepEqual(second.db.conversations(second.id).map((c) => names.get(c.userFolder) ?? null), ['ABC', null]);

  // A late mail joins the two into one: it stays where the filed one was.
  sync([mail(3, { subject: 'Re: S2', links: ['<2>', '<1>'] })]);
  assert.deepEqual(db.conversations(id).map((c) => c.userFolder), [abc.id]);

  assert.equal(db.deleteUserFolder(id, abc.id), true);
  assert.deepEqual(db.conversations(id).map((c) => c.userFolder), [clients.id], 'to the folder above');
  db.deleteUserFolder(id, clients.id);
  assert.deepEqual(db.userFolders(id), []);
  assert.deepEqual(db.conversations(id).map((c) => c.userFolder), [null]);
});
