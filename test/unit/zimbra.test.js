import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startZimbra } from '../tools/zimbra.js';
import { Zimbra } from '../../src/mail/zimbra.js';

const RAW = Buffer.from('From: ann@team.test\r\nTo: Kim <kim@client.test>\r\nBcc: boss@team.test\r\nSubject: Hello\r\nMessage-ID: <a@team.test>\r\n\r\nHi\r\n');
const HOUR = 3600_000;
let server;
const client = (pass = 'test-password') => new Zimbra({ url: server.url, credentials: () => ({ user: 'ann@team.test', pass }) });
before(async () => { server = await startZimbra(); });
beforeEach(() => { server.drafts.clear(); server.faults.length = 0; server.calls.length = 0; });
after(() => server.stop());

test('a mail is scheduled, listed, moved to another time under the same id, and cancelled into Trash', async () => {
  const z = client();
  const at = Date.now() + HOUR;
  const { id } = await z.schedule(RAW, at);
  assert.equal(z.savesSent, true);
  assert.deepEqual(await z.list(), [{ id, at, subject: 'Hello', to: [{ name: 'Kim', address: 'kim@client.test' }, { name: '', address: 'boss@team.test' }] }]);
  assert.equal((await z.reschedule(id, at + HOUR)).id, id);
  assert.deepEqual((await z.list()).map((m) => m.at), [at + HOUR]);
  const kept = (raw) => raw.toString().replace(/^(?:Message-ID|Date): .*\r\n/gim, ''); // Zimbra writes these two anew
  assert.equal(kept(server.drafts.get(id).raw), kept(RAW), 'the rest of the mail stays as it was, Bcc too');
  await z.cancel(id);
  assert.deepEqual(await z.list(), []);
  assert.ok(server.trash.has(id));
  assert.equal(server.calls.filter((c) => c === 'AuthRequest').length, 1, 'one sign-in is enough');
});

test('a mail that has already gone out is reported as gone', async () => {
  await assert.rejects(client().reschedule('99999', Date.now() + HOUR), { gone: true, statusCode: 404 });
  await assert.rejects(client().cancel('99999'), { gone: true, statusCode: 404 });
});

test('an ended sign-in is renewed once', async () => {
  const z = client();
  await z.list();
  server.faults.push('expired');
  assert.deepEqual(await z.list(), []);
});

test('a lost answer is marked uncertain; a refusal is not', async () => {
  const z = client();
  await z.list();
  server.faults.push('lost');
  await assert.rejects(z.schedule(RAW, Date.now() + HOUR), { uncertain: true });
  assert.equal(server.drafts.size, 1, 'and it was in fact scheduled');
  await assert.rejects(client('wrong').schedule(RAW, Date.now() + HOUR), (e) => !e.uncertain && /password/.test(e.message) && !/wrong/.test(e.message));
});
