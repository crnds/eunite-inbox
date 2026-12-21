import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { startMailServer, startApp, deliver, Agent, PASSWORD } from '../tools/greenmail.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
let mail; let proxy; let server; let dataDir;
const sockets = new Set();

before(async () => {
  mail = await startMailServer({ users: [ANN, KIM], offset: 12000 });
  // Sits between the app and the mail server, so the connection can be cut on demand.
  proxy = net.createServer((client) => {
    const upstream = net.connect(mail.imap, '127.0.0.1');
    for (const s of [client, upstream]) { sockets.add(s); s.on('error', () => {}); s.on('close', () => { sockets.delete(s); client.destroy(); upstream.destroy(); }); }
    client.pipe(upstream).pipe(client);
  });
  await new Promise((r) => proxy.listen(18143, '127.0.0.1', r));
  dataDir = mkdtempSync(path.join(os.tmpdir(), 'inbox-test-'));
});
after(async () => { await server?.app.close(); proxy?.close(); sockets.forEach((s) => s.destroy()); mail?.stop(); rmSync(dataDir, { recursive: true, force: true }); });

const start = () => startApp({ imap: 18143, smtp: mail.smtp }, { port: 18091, allowed: ANN, dataDir });

test('reconnects by itself after the mail connection drops', async () => {
  server = await start();
  const ann = new Agent(server.url);
  await ann.signIn(ANN);
  assert.equal((await ann.list('waiting')).total, 0);
  // The page hears that the mail server is gone, and that it is back.
  const stream = await fetch(`${server.url}/api/events`, { headers: { cookie: ann.cookie } });
  const reader = stream.body.getReader();
  sockets.forEach((s) => s.destroy());
  let heard = '';
  while (!/data: online/.test(heard)) { const { value, done } = await reader.read(); if (done) break; heard += Buffer.from(value); }
  assert.match(heard, /event: connection\ndata: offline[\s\S]*event: connection\ndata: online/);
  await reader.cancel();
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'During outage', text: 'x' });
  assert.ok(await ann.until('new', 'During outage'));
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
