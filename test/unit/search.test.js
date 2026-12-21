import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseQuery, localOnly } from '../../src/mail/query.js';
import { searchConversations } from '../../src/mail/view.js';
import { openDatabase } from '../../src/db.js';
import { zip } from '../../src/mail/zip.js';

test('search words and filters are read from the search box', () => {
  const q = parseQuery('invoice from:Kim has:attachment is:unread after:2026-01-31 tag:"VIP client" in:waiting subject:"late fee" http://x.test');
  assert.deepEqual(q.words, ['invoice', 'http://x.test']);
  assert.equal(q.from, 'kim');
  assert.equal(q.subject, 'late fee');
  assert.equal(q.attachment, true);
  assert.equal(q.unread, true);
  assert.equal(q.after, new Date(2026, 1, 1).getTime(), 'after a day means from the next day, in local time');
  assert.equal(q.tag, 'vip client');
  assert.equal(q.in, 'waiting');
  assert.deepEqual(q.terms, ['invoice', 'http://x.test', 'kim', 'late fee']);
});

test('dates typed in the search box: one day, a month, or a range; Thai months and Buddhist years too', () => {
  const NOW = new Date(2026, 11, 21, 15, 0).getTime();
  const day = (y, m, d) => new Date(y, m - 1, d).getTime();
  const range = (text) => { const q = parseQuery(text, NOW); return [q.after, q.before, q.words]; };
  const dec17 = [day(2026, 12, 17), day(2026, 12, 18), []];
  for (const text of ['17 Dec', '17 December 2026', 'Dec 17', 'December 17th, 2026', '17/12/2026', '17/12', '17.12.2026', '2026-12-17', '17 ธ.ค.', '17 ธันวาคม 2569', '17ธ.ค.69', '17/12/2569', 'date:2026-12-17']) {
    assert.deepEqual(range(text), dec17, text);
  }
  assert.deepEqual(range('22 Dec'), [day(2025, 12, 22), day(2025, 12, 23), []], 'no year: the last such day, never one still to come');
  assert.deepEqual(range('Dec 2026'), [day(2026, 12, 1), day(2027, 1, 1), []], 'a month');
  assert.deepEqual(range('พ.ย. 2569'), [day(2026, 11, 1), day(2026, 12, 1), []]);
  assert.deepEqual(range('1/12/2026 - 17/12/2026'), [day(2026, 12, 1), day(2026, 12, 18), []], 'a range, both days in');
  assert.deepEqual(range('1 Dec to 17 Dec'), [day(2026, 12, 1), day(2026, 12, 18), []]);
  assert.deepEqual(range('date:2026-12-01..2026-12-17'), [day(2026, 12, 1), day(2026, 12, 18), []]);
  assert.deepEqual(range('date:2026-12-01..'), [day(2026, 12, 1), undefined, []]);
  assert.deepEqual(range('date:..2026-12-17'), [undefined, day(2026, 12, 18), []]);
  assert.deepEqual(range('siamfoods 17 Dec invoice'), [day(2026, 12, 17), day(2026, 12, 18), ['siamfoods', 'invoice']], 'with words');
  for (const text of ['20 ผู้ใช้', 'v1.5', 'room 2026', '31/02/2026', '2026', 'order 12345']) assert.deepEqual(range(text).slice(0, 2), [undefined, undefined], `not a date: ${text}`);
  assert.deepEqual(parseQuery('17 Dec', NOW).terms, [], 'a date is not a word to mark');
});

test('the headers in the app are searched with filters, tags and categories', () => {
  const db = openDatabase(':memory:');
  const self = 'ann@team.test';
  const account = db.account(self, 0);
  const m = (uid, extra) => ({ folder: 'INBOX', uid, messageId: `<${uid}>`, links: [], mine: false, fromName: '', from: 'kim@client.test', replyTo: [],
    recipients: [{ name: 'Ann', address: self }], subject: 'S', receivedAt: Date.UTC(2026, 0, uid), auto: 0, seen: true, hasAttachments: false, ...extra });
  db.applySync(account.id, self, { folders: [], removed: [], seen: [], added: [
    m(1, { subject: 'Invoice for March', fromName: 'Kim Lee' }),
    m(2, { subject: 'Login problem', from: 'lee@other.test', hasAttachments: true, seen: false }),
    m(3, { subject: 'Invoice question', from: 'joe@third.test' }),
  ] });
  const vip = db.createTag(account.id, 'VIP', 'red');
  const mailbox = { address: self, account };
  const config = { teamDomains: ['team.test'], autoDoneDays: 14 };
  const find = (text) => searchConversations(config, db, mailbox, text, 50, Date.UTC(2026, 0, 5)).items.map((c) => c.subject);
  assert.deepEqual(find('invoice'), ['Invoice question', 'Invoice for March']);
  assert.deepEqual(find('from:kim invoice'), ['Invoice for March'], 'by name or address');
  assert.deepEqual(find('lee'), ['Login problem', 'Invoice for March']);
  assert.deepEqual(find('has:attachment'), ['Login problem']);
  assert.deepEqual(find('is:unread'), ['Login problem']);
  assert.deepEqual(find('before:2026-01-02'), ['Invoice for March']);
  assert.deepEqual(find('2 Jan 2026'), ['Login problem'], 'a typed day: mail of that day only');
  assert.deepEqual(find('invoice 1/1/2026 - 3/1/2026'), ['Invoice question', 'Invoice for March'], 'a range with a word');
  const third = db.conversations(account.id).find((c) => c.messages[0].subject === 'Invoice question');
  db.setTags(account.id, third.id, [vip.id]);
  assert.deepEqual(find('tag:vip'), ['Invoice question']);
  assert.deepEqual(find('in:new invoice'), ['Invoice question', 'Invoice for March']);
  assert.deepEqual(find('in:waiting invoice'), []);
  assert.deepEqual(find('in:done'), []);
  const result = searchConversations(config, db, mailbox, 'from:kim', 50);
  assert.equal(result.counts.new, 3, 'the sidebar counts come along');
  assert.deepEqual(result.terms, ['kim']);
});

test('a date finds a conversation by a mail of that day, not by its first and last mail around it', () => {
  const db = openDatabase(':memory:');
  const self = 'ann@team.test';
  const account = db.account(self, 0);
  const m = (uid, day, extra) => ({ folder: 'INBOX', uid, messageId: `<${uid}>`, links: [], mine: false, fromName: '', from: 'kim@client.test', replyTo: [],
    recipients: [{ name: '', address: self }], subject: 'Long talk', receivedAt: new Date(2026, 0, day, 10).getTime(), auto: 0, seen: true, hasAttachments: false, ...extra });
  db.applySync(account.id, self, { folders: [], removed: [], seen: [], added: [m(1, 1), m(2, 9, { links: ['<1>'], subject: 'Re: Long talk' })] });
  const find = (text) => searchConversations({ teamDomains: ['team.test'], autoDoneDays: 14 }, db, { address: self, account }, text, 50, new Date(2026, 0, 20).getTime());
  assert.equal(find('5 Jan 2026').total, 0, 'no mail on the 5th');
  assert.equal(find('9 Jan 2026').total, 1);
  assert.deepEqual(find('3/1/2026 - 9/1/2026').dates, { after: new Date(2026, 0, 3).getTime(), before: new Date(2026, 0, 10).getTime() }, 'the range comes back for the heading');
});

test('search within a group, by its name; filters on the results; the group never reaches the mail server', () => {
  const db = openDatabase(':memory:');
  const self = 'ann@team.test';
  const account = db.account(self, 0);
  const m = (uid, extra) => ({ folder: 'INBOX', uid, messageId: `<${uid}>`, links: [], mine: false, fromName: '', from: 'kim@client.test', replyTo: [],
    recipients: [{ name: '', address: self }], subject: 'Invoice', receivedAt: Date.UTC(2026, 0, uid), auto: 0, seen: true, hasAttachments: false, ...extra });
  db.applySync(account.id, self, { folders: [], removed: [], seen: [], added: [
    m(1, { from: 'a@abc.test' }), m(2, { from: 'b@abc.test', seen: false, hasAttachments: true }), m(3, { from: 'c@other.test' }),
  ] });
  db.createGroup(account.id, 'ABC Company', ['@abc.test']);
  db.createGroup(account.id, 'ABC', ['@other.test']);
  const mailbox = { address: self, account };
  const config = { teamDomains: ['team.test'], autoDoneDays: 14 };
  const find = (text, filters) => searchConversations(config, db, mailbox, text, 50, Date.UTC(2026, 0, 5), filters).items.map((c) => c.id).length;
  assert.equal(find('invoice'), 3);
  assert.equal(find('group:"abc company" invoice'), 2, 'by its name, any case');
  assert.equal(find('group:abc invoice'), 1, 'a name that is a whole group name wins over a part of another');
  assert.equal(find('group:comp'), 2, 'or a part of one');
  assert.equal(find('group:nothing'), 0, 'no such group: nothing');
  assert.equal(parseQuery('group:abc').group, 'abc');
  assert.equal(localOnly(parseQuery('group:abc invoice')), true, 'the mail server knows no groups');
  assert.equal(find('invoice', { unread: true }), 1, 'the Unread filter works on results too');
  assert.equal(find('invoice', { attachments: true }), 1);
});

test('Download all makes a zip that unzips, with UTF-8 names and no two files alike', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'zip-'));
  try {
    const file = path.join(dir, 'all.zip');
    writeFileSync(file, zip([{ name: 'ใบเสนอราคา.txt', content: Buffer.from('hello') }, { name: 'a.csv', content: Buffer.from('1,2') }, { name: 'a.csv', content: Buffer.from('3,4') }, { name: '../evil.txt', content: Buffer.from('x') }]));
    const read = `import json, sys, zipfile\nz = zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps({i.filename: z.read(i).decode() for i in z.infolist()}, ensure_ascii=False))`;
    const files = JSON.parse(execFileSync('python3', ['-I', '-c', read, file]).toString());
    assert.deepEqual(files, { 'ใบเสนอราคา.txt': 'hello', 'a.csv': '1,2', 'a (2).csv': '3,4', '.._evil.txt': 'x' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
