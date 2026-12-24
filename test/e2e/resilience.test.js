import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { startMailServer, startApp, deliver, cuttable, Agent, PASSWORD } from '../tools/greenmail.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
let mail; let proxy; let server; let dataDir;

before(async () => {
  mail = await startMailServer({ users: [ANN, KIM], offset: 12000 });
  proxy = await cuttable(mail, 18143);
  dataDir = mkdtempSync(path.join(os.tmpdir(), 'inbox-test-'));
});
after(async () => { await server?.app.close(); proxy?.stop(); mail?.stop(); rmSync(dataDir, { recursive: true, force: true }); });

const start = () => startApp({ imap: 18143, smtp: mail.smtp }, { port: 18091, allowed: ANN, dataDir });

test('reconnects by itself after the mail connection drops', async () => {
  server = await start();
  const ann = new Agent(server.url);
  await ann.signIn(ANN);
  assert.equal((await ann.list('waiting')).total, 0);
  // The page hears that the mail server is gone, and that it is back.
  const stream = await fetch(`${server.url}/api/events`, { headers: { cookie: ann.cookie } });
  const reader = stream.body.getReader();
  proxy.drop();
  let heard = '';
  while (!/data: online/.test(heard)) { const { value, done } = await reader.read(); if (done) break; heard += Buffer.from(value); }
  assert.match(heard, /event: connection\ndata: offline[\s\S]*event: connection\ndata: online/);
  await reader.cancel();
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'During outage', text: 'x' });
  assert.ok(await ann.until('new', 'During outage'));
});

test('while the mail server is away it is tried every 60 seconds; Retry tries at once', async () => {
  const ann = new Agent(server.url);
  await ann.signIn(ANN);
  const reader = (await fetch(`${server.url}/api/events`, { headers: { cookie: ann.cookie } })).body.getReader();
  let heard = '';
  const hear = async (what) => { while (!what.test(heard)) heard += Buffer.from((await reader.read()).value); const found = what.exec(heard); heard = ''; return found; };
  proxy.cut();
  await hear(/data: connecting/); // the quick first try
  assert.ok(Number((await hear(/data: offline (\d+)/))[1]) > 58_000, 'then one a minute');
  await ann.request('POST', '/api/reconnect', {});
  assert.ok(Number((await hear(/data: offline (\d+)/))[1]) > 58_000, 'still away: the minute starts again');
  await proxy.restore();
  const pressed = Date.now();
  await ann.request('POST', '/api/reconnect', {});
  await hear(/data: online/);
  assert.ok(Date.now() - pressed < 3000);
  await reader.cancel();
});

test('Done survives a restart; the password is not on disk', async () => {
  const ann = new Agent(server.url);
  await ann.signIn(ANN);
  const c = await ann.find('new', 'During outage');
  await ann.request('POST', `/api/conversations/${c.id}/move`, { to: 'done', lastId: c.lastId });
  await server.app.close();
  server = await start();
  await ann.get('/api/health').catch(() => {}); // uses up the connection kept from before the restart
  assert.equal((await ann.get('/api/session')).status, 401, 'a restart signs everyone out');
  await ann.signIn(ANN);
  assert.equal((await ann.until('done', 'During outage')).reason, 'manual');
  const file = path.join(dataDir, 'inbox.db');
  assert.equal(statSync(file).mode & 0o077, 0, 'readable by the service account only');
  assert.ok(!readFileSync(file).includes(PASSWORD));
});
