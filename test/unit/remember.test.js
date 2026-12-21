import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rememberStore } from '../../desktop/remember.js';

const DAY = 24 * 60 * 60 * 1000;
// Stands in for safeStorage: reversible, and never the plain password on disk.
const crypt = { available: () => true, encrypt: (text) => Buffer.from([...text].reverse().join('')), decrypt: (buffer) => [...buffer.toString()].reverse().join('') };

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'remember-'));
  const clock = { now: 1_000_000_000_000 };
  const store = rememberStore({ dir, crypt, now: () => clock.now });
  const file = path.join(dir, 'remember.json');
  return { dir, clock, store, file, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('keeps the password encrypted and gives it back', () => {
  const { store, file, done } = setup();
  assert.deepEqual(store.load(), null);
  store.save('ann@team.test', 'secret-1');
  assert.ok(!readFileSync(file, 'utf8').includes('secret-1'), 'the plain password is never written');
  assert.deepEqual(store.load(), { address: 'ann@team.test', password: 'secret-1' });
  assert.deepEqual(store.status(), { saved: true, address: 'ann@team.test', autoRevoke: true, days: 7, handoff: null });
  done();
});

test('forgets the password after 7 days without the app running signed in', () => {
  const { store, clock, file, done } = setup();
  store.save('ann@team.test', 'secret-1');
  clock.now += 7 * DAY;
  assert.ok(store.load(), 'exactly 7 days is still fine');
  clock.now += 1;
  assert.equal(store.load(), null);
  assert.equal(existsSync(file), false, 'the file is removed');
  done();
});

test('use keeps it: touch starts the 7 days again, at most one write an hour', () => {
  const { store, clock, file, done } = setup();
  store.save('ann@team.test', 'secret-1');
  const saved = readFileSync(file, 'utf8');
  clock.now += 30 * 60 * 1000;
  store.touch();
  assert.equal(readFileSync(file, 'utf8'), saved, 'no write within the hour');
  for (let i = 0; i < 10; i += 1) { clock.now += 6 * DAY; store.touch(); }
  assert.ok(store.load(), 'used every 6 days for two months');
  done();
});

test('with auto-forget off it stays until forgotten', () => {
  const { store, clock, done } = setup();
  assert.equal(store.setAutoRevoke(false), false, 'nothing saved: nothing to change');
  store.save('ann@team.test', 'secret-1');
  assert.equal(store.setAutoRevoke(false), true);
  clock.now += 100 * DAY;
  assert.deepEqual(store.load(), { address: 'ann@team.test', password: 'secret-1' });
  assert.equal(store.status().autoRevoke, false);
  store.save('ann@team.test', 'secret-2');
  assert.equal(store.status().autoRevoke, false, 'a new password keeps the choice');
  store.forget();
  assert.equal(store.load(), null);
  done();
});

test('a damaged file or one the system cannot decrypt is forgotten', () => {
  const { dir, file, done } = setup();
  writeFileSync(file, '{not json');
  const broken = rememberStore({ dir, crypt: { ...crypt, decrypt: () => { throw new Error('other user'); } } });
  assert.equal(broken.load(), null);
  assert.equal(existsSync(file), false);
  broken.save('ann@team.test', 'secret-1');
  assert.equal(broken.load(), null);
  assert.equal(existsSync(file), false);
  done();
});

test('not available when the system cannot encrypt', () => {
  const { dir, done } = setup();
  assert.equal(rememberStore({ dir, crypt: { ...crypt, available: () => false } }).available(), false);
  assert.equal(rememberStore({ dir, crypt: { ...crypt, available: () => { throw new Error('no keyring'); } } }).available(), false);
  done();
});

test('the update hand-over: encrypted, used once, void after 15 minutes, apart from Remember me', () => {
  const { dir, store, clock, done } = setup();
  const file = path.join(dir, 'handoff.json');
  store.handoff('ann@team.test', 'secret-1');
  assert.ok(!readFileSync(file, 'utf8').includes('secret-1'), 'the plain password is never written');
  assert.equal(store.status().handoff, 'ann@team.test');
  assert.equal(store.status().saved, false, 'Remember me stays off');
  assert.ok(!JSON.stringify(store.status()).includes('secret-1'));
  assert.deepEqual(store.loadHandoff(), { address: 'ann@team.test', password: 'secret-1' });
  assert.ok(store.loadHandoff(), 'kept until it was used to sign in');
  store.forgetHandoff();
  assert.equal(store.loadHandoff(), null);
  assert.equal(existsSync(file), false);

  store.handoff('ann@team.test', 'secret-1');
  clock.now += 15 * 60 * 1000;
  assert.ok(store.loadHandoff(), 'exactly 15 minutes is still fine');
  clock.now += 1;
  assert.equal(store.status().handoff, null);
  assert.equal(existsSync(file), false, 'a stale one is removed');

  store.save('ann@team.test', 'secret-2');
  store.handoff('ann@team.test', 'secret-1');
  store.forgetHandoff();
  assert.deepEqual(store.load(), { address: 'ann@team.test', password: 'secret-2' }, 'Remember me is left alone');
  done();
});
