import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { appPort } from '../../desktop/port.js';

const folder = (t) => { const dir = mkdtempSync(path.join(os.tmpdir(), 'eunite-port-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const hold = async (t, port) => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const release = () => new Promise((resolve) => server.close(resolve));
  t.after(release);
  return release;
};

test('the port is chosen once and stays the same, outside the range systems hand out', async (t) => {
  const dir = folder(t);
  const port = await appPort(dir);
  assert.ok(port >= 20000 && port < 30000, String(port));
  for (let start = 0; start < 5; start += 1) assert.equal(await appPort(dir), port);
});

test('another program on the port: a second one, also remembered; the first again once it is free', async (t) => {
  const dir = folder(t);
  const first = await appPort(dir);
  const release = await hold(t, first);
  const second = await appPort(dir);
  assert.notEqual(second, first);
  assert.equal(await appPort(dir), second);
  await release();
  assert.equal(await appPort(dir), first);
});

test('a damaged file or a folder that cannot be written never stops the app', async (t) => {
  const dir = folder(t);
  for (const text of ['{', '[]', 'null', '{"ports":"x"}', '{"ports":[80,"21000",99999]}']) {
    writeFileSync(path.join(dir, 'port.json'), text);
    const port = await appPort(dir);
    assert.ok(port >= 20000 && port < 30000, text);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'port.json'), 'utf8')), { ports: [port] });
  }
  assert.ok(await appPort(path.join(dir, 'missing', 'folder')) > 0);
});
