import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../src/config.js';
import { startServer } from '../../src/server.js';

test('closing drops questions that wait for an answer, but lets a request that changes something finish', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'inbox-closing-'));
  // A mail server that says nothing for a moment, then hangs up: the sign-in is under way when the app closes.
  let called; const asked = new Promise((r) => { called = r; });
  const mail = tcpServer((socket) => { socket.on('error', () => {}); called(); setTimeout(() => socket.destroy(), 700); });
  await new Promise((r) => mail.listen(0, '127.0.0.1', r));
  const { port } = mail.address();
  const { app, url } = await startServer(loadConfig({ DATA_DIR: dataDir, PORT: '0', PUBLIC_URL: 'http://127.0.0.1', ALLOWED_USERS: '*@team.test', TEAM_DOMAINS: 'team.test',
    IMAP_PORT: String(port), IMAP_SECURITY: 'none', SMTP_PORT: String(port), SMTP_SECURITY: 'none' }), { logger: false });
  try {
    app.server.on('request', (req, res) => { if (req.url === '/api/health') res.end = () => res; }); // a question nobody ever answers
    const waiting = fetch(`${url}/api/health`).then(() => 'answered', () => 'dropped');
    const signIn = fetch(`${url}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify({ email: 'ann@team.test', password: 'x' }) }).then((r) => r.status, () => 'dropped');
    await asked;
    const started = Date.now();
    await app.close();
    assert.equal(await signIn, 502, 'the request that changes something got its answer');
    assert.equal(await waiting, 'dropped');
    assert.ok(Date.now() - started < 3000, `closing took ${Date.now() - started} ms`);
  } finally { mail.close(); rmSync(dataDir, { recursive: true, force: true }); }
});
