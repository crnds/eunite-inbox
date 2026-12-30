import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db.js';
import { KeywordScan, fileNames, wordsOf } from '../../src/mail/keyword-scan.js';
import { listGrouped, showConversation } from '../../src/mail/view.js';

const SELF = 'ann@team.test';
const config = { teamDomains: ['team.test'], autoDoneDays: 14 };
const settled = () => new Promise((r) => setTimeout(r, 0));

/** A database and a pretend mail server: `mails` is uid -> { text, subject, files, html }. Its search finds parts of words, as IMAP says. */
function setup({ refuses = false } = {}) {
  const db = openDatabase(':memory:');
  const account = db.account(SELF, 0);
  const mails = new Map();
  const asked = { search: [], read: [], names: 0 };
  let changes = 0;
  const source = (m) => Buffer.from(m.raw ?? `Subject: ${m.subject ?? 'Hello'}\r\nMIME-Version: 1.0\r\nContent-Type: ${m.html ? 'text/html' : 'text/plain'}; charset=utf-8\r\n\r\n${m.html ?? m.text ?? ''}`);
  const client = {
    async search({ uid, body }) {
      asked.search.push(body);
      if (refuses) return false;
      const [from, to] = uid.split(':').map(Number);
      return [...mails].filter(([id, m]) => id >= from && id <= to && (m.html ?? m.text ?? m.raw ?? '').toLowerCase().includes(body)).map(([id]) => id);
    },
    async* fetch(range, query) {
      for (const uid of range.split(',').map(Number)) {
        const m = mails.get(uid);
        if (!m) continue;
        if (query.source) asked.read.push(uid);
        yield { uid, source: query.source && source(m).subarray(0, query.source.maxLength), bodyStructure: { childNodes: (m.files ?? []).map((filename) => ({ type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename } })) } };
      }
    },
    async fetchOne(uid, query) { for await (const item of client.fetch(uid, query)) return item; return false; },
  };
  let broken = 0;
  const scan = new KeywordScan({
    db, accountId: () => account.id, folders: () => ['INBOX'], found: () => { changes += 1; }, warn: () => {},
    inFolder: async (folder, work) => { await settled(); if (broken && !(broken -= 1)) throw new Error('cut'); return work(client); },
  });
  const put = (uid, m = {}, folder = {}) => {
    mails.set(uid, m);
    db.applySync(account.id, SELF, { removed: [], seen: [], folders: [{ path: 'INBOX', uidvalidity: '1', lastUid: uid, reset: false, ...folder }], added: [{
      folder: 'INBOX', uid, messageId: `<${uid}>`, links: [], mine: false, fromName: '', from: m.from ?? 'kim@abc.test', replyTo: [], recipients: [], subject: m.subject ?? `Hello ${uid}`,
      receivedAt: uid, auto: 0, seen: true, hasAttachments: !!m.files, files: m.old ? undefined : m.files ?? [],
    }] });
  };
  const mailbox = { address: SELF, account };
  const list = (id) => listGrouped(config, db, mailbox, id, 100, 1000).items.map((c) => c.firstAt).sort((a, b) => a - b); // = uid
  const group = (keywords, o = {}) => db.createGroup(account.id, o.name ?? keywords.join(), o.members ?? [], undefined, 'gray', keywords, o.match);
  return { db, id: account.id, mails, asked, scan, put, list, group, mailbox, changes: () => changes, breakAt: (n) => { broken = n; } };
}

test('older mail: the mail server names candidates, only whole words count; subject and file names need no search', async () => {
  const s = setup();
  s.put(1, { text: 'please pay today' });
  s.put(2, { text: 'the payroll is late' });
  s.put(3, { subject: 'Pay?' });
  s.put(4, { files: ['pay_may.pdf'] });
  const g = s.group(['pay']);
  assert.deepEqual(s.list(g.id), [3, 4], 'at once');
  assert.equal(s.scan.pending(['pay']), true);
  await s.scan.run();
  assert.deepEqual(s.list(g.id), [1, 3, 4]);
  assert.equal(s.scan.pending(['pay']), false);
  assert.ok(s.changes() > 0);
  assert.deepEqual(s.asked.read.sort(), [1, 2], 'only the candidates are read');
  const conversation = s.db.conversations(s.id).find((c) => c.messages[0].uid === 1);
  assert.deepEqual(showConversation(config, s.db, s.mailbox, conversation.id, 1000).keywords, ['pay'], 'to be marked');
  const other = s.db.conversations(s.id).find((c) => c.messages[0].uid === 2);
  assert.deepEqual(showConversation(config, s.db, s.mailbox, other.id, 1000).keywords, []);
});

test('new mail is read here, once, for all keywords together, without a search', async () => {
  const s = setup();
  s.put(1, { text: 'nothing' });
  const [pay, pto] = [s.group(['pay']), s.group(['PTO'])];
  await s.scan.run();
  s.asked.search.length = 0; s.asked.read.length = 0;
  s.put(2, { html: '<style>.pto{}</style><p>My <b>P</b>TO</p><p>and p&#97;y&nbsp;day</p>' });
  s.put(3, { text: 'nothing' });
  await s.scan.run();
  await s.scan.run();
  assert.deepEqual(s.asked, { search: [], read: [2, 3], names: 0 });
  assert.deepEqual([s.list(pay.id), s.list(pto.id)], [[2], [2]]);
});

test('a long mail: the start of a new one is not enough, more is read; for older mail the server’s word counts', async () => {
  const s = setup();
  const long = `${'word '.repeat(20_000)} pay`;
  s.put(1, { text: long });
  const g = s.group(['pay']);
  await s.scan.run();
  assert.deepEqual(s.list(g.id), [1]);
  s.put(2, { text: long });
  s.put(3, { text: long.replace('pay', 'payroll') });
  await s.scan.run();
  assert.deepEqual(s.list(g.id), [1, 2]);
  assert.deepEqual(s.asked.read, [1, 2, 3, 2, 3]);
  // Cut off inside an attachment: the text was all there, so a part of a word is not taken for the word.
  s.put(4, { raw: `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\npto payrolls\r\n--b\r\nContent-Type: application/pdf; name=a.pdf\r\nContent-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n${'QUFB'.repeat(40_000)}\r\n--b--` });
  await s.scan.run();
  const [part, whole] = [s.group(['payrol']), s.group(['payrolls'])];
  await s.scan.run();
  assert.deepEqual([s.list(part.id), s.list(whole.id)], [[3], [4]], '3 goes on beyond what was read, so there the server is believed');
});

test('Thai mail in the older encodings, and Thai file names in every way they are written', async () => {
  const s = setup();
  const g = s.group(['ใบแจ้งหนี้']);
  // "ขอใบแจ้งหนี้ค่ะ" as TIS-620: each letter one byte, 0xA1 for U+0E01.
  const tis = Buffer.from([...'ขอใบแจ้งหนี้ค่ะ'].map((c) => c.charCodeAt(0) - 0x0e01 + 0xa1));
  const raw = (charset, encoding, body) => ({ raw: `MIME-Version: 1.0\r\nContent-Type: text/plain; charset=${charset}\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${body}` });
  s.put(1, { text: 'x' });
  await s.scan.run();
  s.put(2, raw('tis-620', 'base64', tis.toString('base64')));
  s.put(3, raw('windows-874', 'quoted-printable', [...tis].map((b) => `=${b.toString(16).toUpperCase()}`).join('')));
  s.put(4, raw('iso-8859-11', 'base64', tis.toString('base64')));
  s.put(5, { html: '<p>ขอใบแจ้ง<wbr>หนี้<span>ด้วย</span></p>' });
  s.put(6, { html: `<p>${[...'ใบแจ้งหนี้'].map((c) => `&#${c.charCodeAt(0)};`).join('')}</p>` });
  s.put(7, { html: '<p>ใบแจ้ง</p><p>หนี้</p>' });
  await s.scan.run();
  assert.deepEqual(s.list(g.id), [2, 3, 4, 5, 6]);
});

test('a search that broke off is done again; a refused one falls back to reading the newest mails', async () => {
  const s = setup();
  for (let uid = 1; uid <= 120; uid += 1) s.put(uid, { text: 'pay' });
  const g = s.group(['pay']);
  s.breakAt(3); // the search and one step of reading work
  await s.scan.run();
  assert.equal(s.list(g.id).length, 50, 'what was found is kept');
  assert.equal(s.scan.pending(['pay']), true);
  await s.scan.run();
  assert.equal(s.list(g.id).length, 100, 'the list’s limit');
  assert.equal(s.scan.pending(['pay']), false);

  const r = setup({ refuses: true });
  for (let uid = 1; uid <= 60; uid += 1) r.put(uid, { text: uid % 20 ? 'x' : 'จ่ายเงินเดือน' });
  const thai = r.group(['เงินเดือน']);
  await r.scan.run();
  assert.deepEqual(r.list(thai.id), [20, 40, 60]);
});

test('a rebuilt folder is looked through again; deleted mail and unused keywords leave nothing behind', async () => {
  const s = setup();
  s.put(1, { text: 'pay' });
  s.put(2, { text: 'pay' });
  const g = s.group(['pay', 'pto']);
  const second = s.group(['PAY'], { name: 'two' });
  await s.scan.run();
  const [one] = s.db.conversations(s.id).find((c) => c.messages[0].uid === 1).messages;
  s.db.applySync(s.id, SELF, { folders: [], added: [], removed: [one.id], seen: [] });
  assert.deepEqual(s.list(g.id), [2]);
  s.mails.clear();
  s.put(1, { text: 'x' }, { uidvalidity: '2', reset: true });
  assert.deepEqual(s.list(g.id), []);
  assert.equal(s.scan.pending(['pay']), true);
  s.put(2, { text: 'pay' });
  await s.scan.run();
  assert.deepEqual(s.list(g.id), [2]);
  s.db.updateGroup(s.id, g.id, { keywords: ['pto'] });
  assert.deepEqual([...s.db.keywordScans(s.id, 'INBOX').keys()].sort(), ['pay', 'pto'], 'the other group still has it');
  s.db.deleteGroup(s.id, second.id);
  assert.deepEqual([...s.db.keywordScans(s.id, 'INBOX').keys()], ['pto']);
  assert.deepEqual(s.db.conversations(s.id).flatMap((c) => c.keywords), []);
});

test('attachment names of mail from an older version are read once there is a keyword', async () => {
  const s = setup();
  s.put(1, { files: ['Pay Stub.pdf'], old: true });
  s.put(2, { files: ['x.pdf'], old: true });
  s.mails.delete(2); // gone from the server meanwhile
  await s.scan.run();
  assert.equal(s.db.withoutFileNames(s.id, 'INBOX', 9).length, 2, 'no keyword, nothing asked');
  const g = s.group(['pay stub'], { members: ['@abc.test'] });
  await s.scan.run();
  assert.deepEqual(s.list(g.id), [1]);
  assert.equal(s.db.withoutFileNames(s.id, 'INBOX', 9).length, 0, 'not asked for again');
});

test('file names come from attachments, not from pictures inside the mail', () => {
  const part = (o) => ({ type: 'image/png', ...o });
  assert.deepEqual(fileNames({ childNodes: [{ type: 'text/plain' }, part({ id: '<x>', disposition: 'inline', dispositionParameters: { filename: 'logo.png' } }),
    { childNodes: [part({ disposition: 'attachment', dispositionParameters: { filename: 'a.png' } }), { type: 'application/pdf', parameters: { name: 'b.pdf' } }] }] }), ['a.png', 'b.pdf']);
  assert.equal(wordsOf('<title>x</title><p>one<b>two</b></p><p>&lt;three&gt;</p>').replace(/[\s\u0000]+/g, ' ').trim(), 'onetwo <three>');
});

test('an empty folder is looked through at once, without asking; the first mail in it is still found', async () => {
  const s = setup();
  const g = s.group(['pay']);
  await s.scan.run();
  assert.equal(s.scan.pending(['pay']), true, 'not loaded yet');
  s.db.applySync(s.id, SELF, { removed: [], seen: [], added: [], folders: [{ path: 'INBOX', uidvalidity: '1', lastUid: 0, reset: false }] });
  await s.scan.run();
  assert.equal(s.scan.pending(['pay']), false);
  assert.deepEqual(s.asked, { search: [], read: [], names: 0 });
  s.put(5, { text: 'pay today' });
  await s.scan.run();
  assert.deepEqual(s.list(g.id), [5]);
});
