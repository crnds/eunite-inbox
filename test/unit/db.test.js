import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/db.js';

const SELF = 'ann@team.com';
const mail = (uid, messageId, extra = {}) => ({
  folder: 'INBOX', uid, messageId, links: [], mine: false, fromName: '', from: 'kim@client.com', replyTo: [],
  recipients: [{ name: '', address: SELF }], subject: 'S', receivedAt: 1000 + uid, auto: 0, seen: false, hasAttachments: false, ...extra,
});
const setup = () => {
  const db = openDatabase(':memory:');
  const { id } = db.account(SELF, 0);
  const sync = (added, folder = {}, rest = {}) =>
    db.applySync(id, SELF, { folders: [{ path: 'INBOX', uidvalidity: '1', lastUid: 9, reset: false, ...folder }], added, removed: [], seen: [], ...rest });
  return { db, id, sync };
};

test('a rebuilt folder (new UIDVALIDITY) keeps conversations and manual moves', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<a>'), mail(2, '<b>', { subject: 'T' })]);
  const [a] = db.conversations(id);
  db.move(id, a.id, 'done', a.messages[0].id, 5);
  sync([mail(71, '<a>')], { uidvalidity: '2', reset: true });
  const after = db.conversations(id);
  assert.equal(after.length, 1, '<b> no longer exists on the server');
  assert.equal(after[0].id, a.id);
  assert.equal(after[0].manual.state, 'done');
  assert.equal(after[0].messages[0].uid, 71);
});

test('a late mail joins two conversations into one', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<a>'), mail(2, '<c>', { links: ['<b>'] })]);
  assert.equal(db.conversations(id).length, 2);
  sync([mail(3, '<b>', { links: ['<a>'] })]);
  assert.equal(db.conversations(id).length, 1);
});

test('replies to a mail we never saw still group together', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<x>', { links: ['<lost>'] }), mail(2, '<y>', { links: ['<lost>'] })]);
  assert.equal(db.conversations(id).length, 1);
});

test('same subject without Re: stays separate', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<x>'), mail(2, '<y>')]);
  assert.equal(db.conversations(id).length, 2);
});

test('removing the last mail removes the conversation', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<x>')]);
  sync([], {}, { removed: [db.conversations(id)[0].messages[0].id] });
  assert.equal(db.conversations(id).length, 0);
});

test('tags belong to one account, are unique by name, and go with their conversation', () => {
  const { db, id, sync } = setup();
  const other = db.account('bob@team.com', 0).id;
  sync([mail(1, '<a>'), mail(2, '<b>', { subject: 'T' })]);
  const [a, b] = db.conversations(id);
  const urgent = db.createTag(id, 'Urgent', 'red');
  const billing = db.createTag(id, 'Billing', 'blue');
  assert.throws(() => db.createTag(id, 'urgent', 'green'), /already exists/);
  assert.doesNotThrow(() => db.createTag(other, 'Urgent', 'red'), 'another agent may use the same name');
  const bobs = db.tags(other)[0];

  assert.deepEqual(db.setTags(id, a.id, [urgent.id, billing.id, bobs.id, urgent.id]), [urgent.id, billing.id].sort((x, y) => x - y));
  assert.equal(db.setTags(other, a.id, [bobs.id]), null, 'another agent cannot tag this conversation');
  assert.deepEqual(db.tags(id).map((t) => t.name), ['Billing', 'Urgent']);
  assert.deepEqual(db.conversation(id, a.id).tags.length, 2);
  assert.deepEqual(db.conversations(id).find((c) => c.id === b.id).tags, []);

  assert.equal(db.updateTag(id, urgent.id, { name: 'Today' }).name, 'Today');
  assert.equal(db.updateTag(id, urgent.id, { color: 'orange' }).name, 'Today', 'changing only the colour keeps the name');
  assert.equal(db.updateTag(other, urgent.id, { name: 'x' }), null);
  assert.throws(() => db.updateTag(id, urgent.id, { name: 'BILLING' }), /already exists/);

  assert.ok(db.deleteTag(id, billing.id));
  assert.deepEqual(db.conversation(id, a.id).tags, [urgent.id]);
  sync([], {}, { removed: a.messages.map((m) => m.id) });
  assert.equal(db.conversation(id, a.id), null);
  assert.ok(db.tags(id).some((t) => t.id === urgent.id), 'a tag outlives its conversations');
});

test('when a late mail joins two conversations, the result keeps the tags of both', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<a>', { subject: 'One' }), mail(2, '<b>', { subject: 'Two' })]);
  const [a, b] = db.conversations(id);
  const x = db.createTag(id, 'X', 'gray');
  const y = db.createTag(id, 'Y', 'teal');
  db.setTags(id, a.id, [x.id]);
  db.setTags(id, b.id, [y.id]);
  sync([mail(3, '<c>', { subject: 'Re: One', links: ['<a>', '<b>'] })]);
  const all = db.conversations(id);
  assert.equal(all.length, 1);
  assert.deepEqual(all[0].tags, [x.id, y.id]);
});

test('a database from 0.2 is upgraded and its folders are read again for older mail', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inbox-db-'));
  try {
    const old = new DatabaseSync(path.join(dir, 'inbox.db'));
    old.exec(`CREATE TABLE accounts (id INTEGER PRIMARY KEY, address TEXT NOT NULL UNIQUE, since INTEGER NOT NULL);
      CREATE TABLE folders (account_id INTEGER NOT NULL REFERENCES accounts(id), path TEXT NOT NULL,
        uidvalidity TEXT NOT NULL, last_uid INTEGER NOT NULL, PRIMARY KEY (account_id, path));
      CREATE TABLE conversations (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, manual_state TEXT, manual_through INTEGER, manual_at INTEGER);
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, conversation_id INTEGER NOT NULL,
        folder TEXT NOT NULL, uid INTEGER, message_id TEXT NOT NULL, mine INTEGER NOT NULL, from_name TEXT NOT NULL, from_address TEXT NOT NULL,
        reply_to TEXT NOT NULL, recipients TEXT NOT NULL, subject TEXT NOT NULL, subject_key TEXT NOT NULL, received_at INTEGER NOT NULL,
        auto INTEGER NOT NULL, seen INTEGER NOT NULL, has_attachments INTEGER NOT NULL, UNIQUE (account_id, folder, uid));
      INSERT INTO accounts VALUES (1, '${SELF}', 5);
      INSERT INTO folders VALUES (1, 'INBOX', '1', 40);`);
    old.close();
    const db = openDatabase(dir);
    assert.equal(db.folder(1, 'INBOX').olderThan, 41);
    assert.equal(db.loadingOlder(1), true);
    // Keywords came later: nothing looked through yet, and the attachment names not read.
    assert.deepEqual([db.createGroup(1, 'x', [], undefined, 'gray', ['pay']).keywords, db.keywordScans(1, 'INBOX').size], [['pay'], 0]);
    db.applySync(1, SELF, { folders: [], added: [{ ...mail(7, '<old>'), hasAttachments: true }], removed: [], seen: [] });
    assert.deepEqual(db.withoutFileNames(1, 'INBOX', 9), [7]);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('groups from 0.11 get the filter, off: they show every conversation as before', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'inbox-db-'));
  try {
    const old = new DatabaseSync(path.join(dir, 'inbox.db'));
    old.exec(`CREATE TABLE accounts (id INTEGER PRIMARY KEY, address TEXT NOT NULL UNIQUE, since INTEGER NOT NULL);
      CREATE TABLE groups (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id), name TEXT NOT NULL);
      INSERT INTO accounts VALUES (1, '${SELF}', 5);
      INSERT INTO groups (account_id, name) VALUES (1, 'CRG');`);
    old.close();
    const db = openDatabase(dir);
    assert.deepEqual(db.groups(1).map((g) => [g.name, g.filter]), [['CRG', { awaiting: false, answered: false }]]);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('older mail loaded later is marked, and a mail already here is not added twice', () => {
  const { db, id, sync } = setup();
  sync([mail(5, '<new>')]);
  sync([mail(5, '<new>'), mail(2, '<old>', { backfilled: true })], { olderThan: 0 });
  const messages = db.conversations(id).flatMap((c) => c.messages).sort((a, b) => a.uid - b.uid);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map((m) => m.backfilled), [true, false]);
  assert.equal(db.loadingOlder(id), false);
});

test('contacts: people who match, most used first (then most recent), never the agent, never another account', () => {
  const { db, id, sync } = setup();
  sync([
    mail(1, '<a>', { from: 'kim@client.com', fromName: 'Kim Lee' }),
    mail(2, '<b>', { from: 'kim@client.com', fromName: 'Kim Lee' }),
    mail(3, '<c>', { from: 'kimi@other.com', fromName: 'Kimi Sato' }),
    mail(4, '<d>', { from: SELF, mine: true, recipients: [{ name: 'Kimberly Cho', address: 'kcho@third.com' }] }),
  ]);
  const found = db.contacts(id, 'kim', SELF);
  assert.deepEqual(found.map((p) => p.address), ['kim@client.com', 'kcho@third.com', 'kimi@other.com']);
  assert.equal(found[0].name, 'Kim Lee');
  assert.deepEqual(db.contacts(id, 'ann@', SELF), [], 'not the agent themselves');
  const other = db.account('bob@team.com', 0);
  assert.deepEqual(db.contacts(other.id, 'kim', 'bob@team.com'), []);
});

test('reply templates and drafts belong to one account', () => {
  const { db, id } = setup();
  const bob = db.account('bob@team.com', 0).id;
  const reply = db.addReply(id, 'Thanks', 'Thank you for writing.');
  assert.deepEqual(db.replies(id), [reply]);
  assert.deepEqual(db.replies(bob), []);
  assert.equal(db.updateReply(bob, reply.id, 'x', 'y'), null);
  assert.equal(db.updateReply(id, reply.id, 'Thanks!', 'Thank you.').name, 'Thanks!');
  assert.equal(db.deleteReply(bob, reply.id), false);
  assert.equal(db.deleteReply(id, reply.id), true);

  db.saveDraft(id, 'new', { to: 'a@b.c', html: '<p>Hi</p>' }, 1);
  db.saveDraft(id, 'new', { to: 'a@b.c', html: '<p>Hi again</p>' }, 2);
  assert.equal(db.draft(id, 'new').html, '<p>Hi again</p>');
  assert.equal(db.draft(bob, 'new'), null);
  assert.equal(db.deleteDraft(id, 'new'), true);
  assert.equal(db.draft(id, 'new'), null);
});

test('groups: made, renamed, given members, deleted; per account; a name only once', () => {
  const { db, id } = setup();
  const other = db.account('bob@team.com', 0).id;
  const g = db.createGroup(id, 'CRG', ['@crg.co.th', 'john@smith.com', '@crg.co.th']);
  assert.deepEqual(g, { id: g.id, name: 'CRG', color: 'gray', members: ['@crg.co.th', 'john@smith.com'], keywords: [], match: 'both', filter: { awaiting: false, answered: false } });
  assert.throws(() => db.createGroup(id, 'crg', []), /already exists/);
  assert.equal(g.color, 'gray');
  assert.equal(db.updateGroup(id, g.id, { color: 'red' }).color, 'red');
  assert.equal(db.updateGroup(id, g.id, {}).color, 'red', 'kept when not named');
  assert.deepEqual(db.updateGroup(id, g.id, { name: 'CRG Thailand' }).members, ['@crg.co.th', 'john@smith.com'], 'a rename keeps the members');
  assert.deepEqual(db.updateGroup(id, g.id, { members: ['@crg.com'] }), { id: g.id, name: 'CRG Thailand', color: 'red', members: ['@crg.com'], keywords: [], match: 'both', filter: { awaiting: false, answered: false } });
  assert.deepEqual(db.updateGroup(id, g.id, { filter: { awaiting: true } }).filter, { awaiting: true, answered: false }, 'the filter is kept with the group');
  assert.deepEqual(db.updateGroup(id, g.id, { name: 'CRG' }).filter, { awaiting: true, answered: false }, 'a rename keeps the filter');
  assert.equal(db.updateGroup(other, g.id, { filter: { answered: true } }), null, "not Bob's group");
  assert.deepEqual(db.createGroup(id, 'Green', [], { answered: true }).filter, { awaiting: false, answered: true });
  assert.equal(db.updateGroup(other, g.id, { name: 'Taken' }), null, "not Bob's group");
  assert.equal(db.deleteGroup(other, g.id), false);
  assert.deepEqual(db.groups(other), []);
  db.createGroup(other, 'CRG', []); // the same name for someone else is fine
  assert.equal(db.deleteGroup(id, g.id), true);
  assert.deepEqual(db.groups(id).map((x) => x.name), ['Green']);
});

test('the team default groups are given once each, by name: one deleted does not come back, a new one arrives', () => {
  const { db, id } = setup();
  const NONE = { awaiting: false, answered: false };
  const plain = (d) => ({ name: d, members: [d], filter: NONE, plain: true });
  const defaults = ['@crg.co.th', '@greenfoodfactory.com', '@somtamnua.com'].map(plain);
  db.seedGroups(id, defaults);
  assert.deepEqual(db.groups(id).map((g) => [g.name, g.members]), defaults.map((d) => [d.name, d.members]));
  db.deleteGroup(id, db.groups(id)[0].id);
  db.seedGroups(id, defaults);
  assert.equal(db.groups(id).length, 2);
  // Added to the team settings later: given at the next sign-in, with its members and filter, and editable.
  const payroll = { name: 'Payroll Waiting...', members: ['ann@crg.co.th', 'bob@crg.co.th'], filter: { awaiting: true, answered: false }, plain: false };
  db.seedGroups(id, [...defaults, payroll]);
  const given = db.groups(id).find((g) => g.name === 'Payroll Waiting...');
  assert.deepEqual([given.members, given.filter], [['ann@crg.co.th', 'bob@crg.co.th'], { awaiting: true, answered: false }]);
  db.updateGroup(id, given.id, { name: 'Payroll' });
  db.seedGroups(id, [...defaults, payroll]);
  assert.deepEqual(db.groups(id).map((g) => g.name).sort(), ['@greenfoodfactory.com', '@somtamnua.com', 'Payroll'], 'renamed: not given again');
});

test('an agent from before 0.12 keeps the single-domain groups as they left them and gets the new named ones', () => {
  const { db, id } = setup();
  const NONE = { awaiting: false, answered: false };
  db.createGroup(id, '@greenfoodfactory.com', ['@greenfoodfactory.com']); // @crg.co.th was deleted by the agent
  db.seedGroups(id, []); // groups_seeded set and nothing given by name: what 0.11 left behind
  db.seedGroups(id, [
    { name: '@crg.co.th', members: ['@crg.co.th'], filter: NONE, plain: true },
    { name: 'HRBP Responded', members: ['ann@crg.co.th'], filter: { awaiting: false, answered: true }, plain: false },
  ]);
  assert.deepEqual(db.groups(id).map((g) => g.name), ['@greenfoodfactory.com', 'HRBP Responded'], 'the deleted @crg.co.th stays deleted');
});

test('groups go into the backup and come back by name, members added up', () => {
  const { db, id } = setup();
  db.createGroup(id, 'CRG', ['@crg.co.th'], { answered: true }, 'gray', ['Pay stub'], 'either');
  const { groups } = db.backup(id);
  assert.deepEqual(groups, [{ name: 'CRG', color: 'gray', members: ['@crg.co.th'], keywords: ['Pay stub'], match: 'either', filter: { awaiting: false, answered: true } }]);
  const second = setup();
  second.db.createGroup(second.id, 'crg', ['john@smith.com'], undefined, 'gray', ['PAY STUB', 'PTO']);
  const result = second.db.restore(second.id, { tags: [], replies: [], signature: '', conversations: [], groups: [...groups, { name: 'Green', members: ['@green.com'], filter: { awaiting: true, answered: false } }] });
  assert.equal(result.groups, 1);
  assert.deepEqual(second.db.groups(second.id).map((g) => [g.name, g.members, g.keywords, g.match, g.filter]), [
    ['crg', ['@crg.co.th', 'john@smith.com'], ['PAY STUB', 'PTO'], 'both', { awaiting: false, answered: false }], // the group here keeps its own filter
    ['Green', ['@green.com'], [], 'both', { awaiting: true, answered: false }]]);
});

test('folders: a tree the agent manages; one folder per conversation; per account', () => {
  const { db, id } = setup();
  const other = db.account('bob@team.com', 0).id;
  const clients = db.createUserFolder(id, 'Clients');
  const abc = db.createUserFolder(id, 'ABC', clients.id);
  assert.throws(() => db.createUserFolder(id, 'abc', clients.id), /already a folder/);
  assert.ok(db.createUserFolder(id, 'ABC'), 'the same name elsewhere is fine');
  assert.equal(db.createUserFolder(other, 'x', clients.id), null, "not Bob's folder");
  assert.throws(() => db.updateUserFolder(id, clients.id, { parent: abc.id }), /into itself/);
  let deep = abc.id;
  for (let level = 3; level <= 8; level += 1) deep = db.createUserFolder(id, `level ${level}`, deep).id;
  assert.throws(() => db.createUserFolder(id, 'level 9', deep), /8 levels/);
  assert.equal(db.updateUserFolder(id, abc.id, { name: 'ABC Co', parent: null }).parent, null);
  assert.equal(db.updateUserFolder(other, abc.id, { name: 'taken' }), null);
  assert.equal(db.fileConversations(other, [], abc.id), null);
  assert.equal(db.deleteUserFolder(other, abc.id), false);
  const top = () => db.userFolders(id).filter((f) => f.parent === null).map((f) => f.name);
  assert.deepEqual(top(), ['ABC', 'ABC Co', 'Clients'], 'by name until ordered');
  const ids = Object.fromEntries(db.userFolders(id).filter((f) => f.parent === null).map((f) => [f.name, f.id]));
  db.setUserFolderOrder(id, null, [ids.Clients, deep, ids['ABC Co']]); // one of another level is ignored
  assert.deepEqual(top(), ['Clients', 'ABC Co', 'ABC']);
  db.setUserFolderOrder(other, null, [ids.ABC]);
  db.createUserFolder(id, 'Aaa');
  assert.deepEqual(top(), ['Clients', 'ABC Co', 'ABC', 'Aaa'], 'a new one goes last once ordered');
  assert.deepEqual(db.backup(id).folders.filter((f) => f.path.length === 1).map((f) => f.path[0]), top());
  assert.deepEqual(db.userFolders(other), []);
});

test('headers for the list of a folder: only of that account and folder, and only what is loaded', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<a>', { subject: 'Payslip', fromName: 'Kim', hasAttachments: true }), mail(2, '<b>', { folder: 'Sent', mine: true })]);
  const bob = db.account('bob@team.com', 0).id;
  const headers = db.headersByUid(id, 'INBOX', [1, 2, 3]);
  assert.deepEqual([...headers], [[1, { uid: 1, mine: false, hasAttachments: true, from: { name: 'Kim', address: 'kim@client.com' }, to: [{ name: '', address: SELF }], subject: 'Payslip', receivedAt: 1001 }]]);
  assert.equal(db.headersByUid(id, 'INBOX', []).size, 0);
  assert.equal(db.headersByUid(bob, 'INBOX', [1]).size, 0);
  assert.equal(db.conversationsByUid(bob, 'INBOX', [1]).size, 0);
});

test('a list longer than the number of values one query may have', () => {
  const { db, id, sync } = setup();
  sync([mail(1, '<a>')]);
  const uids = Array.from({ length: 50_000 }, (_, i) => i + 1);
  assert.equal(db.headersByUid(id, 'INBOX', uids).size, 1);
  assert.equal(db.conversationsByUid(id, 'INBOX', uids).size, 1);
});
