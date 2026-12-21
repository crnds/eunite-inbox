import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseQuery } from '../../src/mail/query.js';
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
  assert.equal(q.after, Date.parse('2026-02-01'), 'after a day means from the next day');
  assert.equal(q.tag, 'vip client');
  assert.equal(q.in, 'waiting');
  assert.deepEqual(q.terms, ['invoice', 'http://x.test', 'kim', 'late fee']);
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
