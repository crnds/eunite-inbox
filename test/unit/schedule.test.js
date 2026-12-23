import test from 'node:test';
import assert from 'node:assert/strict';
import { Schedule, markerOf } from '../../src/mail/schedule.js';
import { buildMail } from '../../src/mail/send.js';

const draft = { mode: 'new', to: 'kim@client.test', subject: 'x', text: 'Hello', files: [] };
const ann = { address: 'ann@team.test' };

test('a mail is told apart by its boundary, whatever happens to its Message-ID and Date', async () => {
  const [one, two] = [await buildMail(ann, draft), await buildMail(ann, draft)];
  assert.ok(markerOf(one.copy));
  assert.notEqual(markerOf(one.copy), markerOf(two.copy), 'the same text scheduled twice is two mails');
  const changed = one.copy.toString('latin1').replace(/^(Message-ID|Date): .*$/gim, '$1: other');
  assert.equal(markerOf(Buffer.from(changed, 'latin1')), markerOf(one.copy));
});

test('the boundary is read from the mail’s own header only: folded, quoted or not', () => {
  assert.equal(markerOf('Subject: a\r\nContent-Type: multipart/mixed;\r\n boundary="a b=1"; x=y\r\n\r\nbody'), 'a b=1');
  assert.equal(markerOf('content-type: multipart/mixed; boundary=abc\n\nbody'), 'abc');
  assert.equal(markerOf('Content-Type: text/plain\r\n\r\nContent-Type: multipart/mixed; boundary=inside'), null);
});

// The list of scheduled mails, as this app keeps it between two questions to the mail server.
const db = { pruneScheduled() {}, moveScheduledTime() {}, scheduled: () => null };
const mails = (items) => { const zimbra = { items, asked: 0, list: async () => { zimbra.asked += 1; return zimbra.items; }, reschedule: async (id, at) => { zimbra.items = [{ id, at }]; return { id }; } }; return zimbra; };

test('Send now: a mail still leaving when the list was read does not stay in it', async () => {
  const zimbra = mails([{ id: '1', at: Date.now() + 3600_000 }]);
  const schedule = new Schedule({ zimbra, db, accountId: 1 });
  await schedule.move('1', Date.now(), { now: true });
  assert.equal((await schedule.list()).length, 1, 'not gone yet');
  zimbra.items = [];
  assert.deepEqual(await schedule.list(), []);
});

test('the mail server is not asked again for mails that wait, or for one that failed long ago', async () => {
  const zimbra = mails([{ id: '1', at: Date.now() + 3600_000 }, { id: '2', at: Date.now() - 3600_000 }]);
  const schedule = new Schedule({ zimbra, db, accountId: 1 });
  await schedule.list(); await schedule.list();
  assert.equal(zimbra.asked, 1);
});
