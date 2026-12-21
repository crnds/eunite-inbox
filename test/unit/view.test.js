import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db.js';
import { listConversations, listTagged, listGrouped } from '../../src/mail/view.js';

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
  assert.deepEqual(list('waiting', T0 + 4 * DAY).counts, { new: 0, waiting: 2, responded: 1, done: 0, other: 0, snoozed: 0 });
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
