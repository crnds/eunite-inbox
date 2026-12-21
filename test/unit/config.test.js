import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, isAllowed } from '../../src/config.js';
import { AttemptLimiter } from '../../src/auth.js';

const ok = { PUBLIC_URL: 'https://inbox.team.com', ALLOWED_USERS: 'ann@team.com, *@help.team.com', TEAM_DOMAINS: 'team.com' };

test('unsafe settings are refused', () => {
  assert.throws(() => loadConfig({}), /PUBLIC_URL is required[\s\S]*ALLOWED_USERS is required/);
  assert.throws(() => loadConfig({ ...ok, PUBLIC_URL: 'http://inbox.team.com' }), /https/);
  assert.throws(() => loadConfig({ ...ok, IMAP_HOST: 'mail.team.com', IMAP_SECURITY: 'none' }), /unencrypted/);
});

test('allowlist matches whole addresses and whole domains only', () => {
  const c = loadConfig(ok);
  assert.ok(isAllowed(c, 'ann@team.com'));
  assert.ok(isAllowed(c, 'joe@help.team.com'));
  assert.ok(!isAllowed(c, 'joe@team.com'));
  assert.ok(!isAllowed(c, 'joe@evilhelp.team.com'));
});

test('attempt limiter blocks, then recovers after its window', () => {
  let now = 0;
  const l = new AttemptLimiter({ limit: 2, windowMs: 100, now: () => now });
  assert.deepEqual([l.take('a'), l.take('a'), l.take('a'), l.take('b')], [true, true, false, true]);
  now = 101;
  assert.ok(l.take('a'));
});

test('a loopback address checks the Host header; a public one does not', () => {
  assert.equal(loadConfig({ ...ok, PUBLIC_URL: 'http://127.0.0.1:8090' }).hostCheck, true);
  assert.equal(loadConfig({ ...ok, PUBLIC_URL: 'http://localhost' }).hostCheck, true);
  assert.equal(loadConfig(ok).hostCheck, false);
});

test('a free port (PORT=0) is only allowed on a loopback http address', () => {
  assert.equal(loadConfig({ ...ok, PUBLIC_URL: 'http://127.0.0.1', PORT: '0' }).port, 0);
  assert.throws(() => loadConfig({ ...ok, PORT: '0' }), /PORT=0/);
});

test('the team default groups are domains or addresses, never the team itself', () => {
  assert.deepEqual(loadConfig({ ...ok, DEFAULT_GROUPS: '@crg.co.th, greenfoodfactory.com,@CRG.co.th' }).defaultGroups, ['@crg.co.th', '@greenfoodfactory.com']);
  assert.deepEqual(loadConfig(ok).defaultGroups, []);
  assert.throws(() => loadConfig({ ...ok, DEFAULT_GROUPS: 'crg' }), /DEFAULT_GROUPS: "crg"/);
  assert.throws(() => loadConfig({ ...ok, DEFAULT_GROUPS: '@team.com' }), /team's own domain/);
});
