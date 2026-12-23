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

test('the Zimbra address for Schedule send is optional, and https except on this computer', () => {
  assert.equal(loadConfig(ok).zimbraUrl, '');
  assert.equal(loadConfig({ ...ok, ZIMBRA_URL: 'https://mail.team.com/' }).zimbraUrl, 'https://mail.team.com');
  assert.equal(loadConfig({ ...ok, ZIMBRA_URL: 'http://127.0.0.1:8080' }).zimbraUrl, 'http://127.0.0.1:8080');
  assert.throws(() => loadConfig({ ...ok, ZIMBRA_URL: 'http://mail.team.com' }), /ZIMBRA_URL must start with https/);
  assert.throws(() => loadConfig({ ...ok, ZIMBRA_URL: 'https://mail.team.com/zimbra' }), /without a path/);
  assert.throws(() => loadConfig({ ...ok, ZIMBRA_URL: 'mail' }), /ZIMBRA_URL is not a valid/);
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
  const NONE = { awaiting: false, answered: false };
  assert.deepEqual(loadConfig({ ...ok, DEFAULT_GROUPS: '@crg.co.th, greenfoodfactory.com,@CRG.co.th' }).defaultGroups, [
    { name: '@crg.co.th', members: ['@crg.co.th'], filter: NONE, plain: true }, { name: '@greenfoodfactory.com', members: ['@greenfoodfactory.com'], filter: NONE, plain: true }]);
  assert.deepEqual(loadConfig(ok).defaultGroups, []);
  assert.throws(() => loadConfig({ ...ok, DEFAULT_GROUPS: 'crg' }), /DEFAULT_GROUPS: "crg"/);
  assert.throws(() => loadConfig({ ...ok, DEFAULT_GROUPS: '@team.com' }), /team's own domain/);
});

test('team default groups can be named, with several members and a filter (JSON, as desktop/settings.json gives it)', () => {
  const groups = (value) => loadConfig({ ...ok, DEFAULT_GROUPS: JSON.stringify(value) }).defaultGroups;
  assert.deepEqual(groups(['@crg.co.th', { name: ' Payroll  Waiting... ', members: ['Ann@CRG.co.th', 'bob@crg.co.th'], filter: 'waiting' }, { name: 'Payroll Responded', members: ['ann@crg.co.th'], filter: 'Responded' }, { name: 'All', members: '@abc.com' }]), [
    { name: '@crg.co.th', members: ['@crg.co.th'], filter: { awaiting: false, answered: false }, plain: true },
    { name: 'Payroll Waiting...', members: ['ann@crg.co.th', 'bob@crg.co.th'], filter: { awaiting: true, answered: false }, plain: false },
    { name: 'Payroll Responded', members: ['ann@crg.co.th'], filter: { awaiting: false, answered: true }, plain: false },
    { name: 'All', members: ['@abc.com'], filter: { awaiting: false, answered: false }, plain: false },
  ]);
  assert.throws(() => groups([{ name: 'X', members: ['@abc.com'], filter: 'soon' }]), /must be "waiting" or "responded"/);
  assert.throws(() => groups([{ name: 'X', members: [] }]), /"X" has no domain/);
  assert.throws(() => groups([{ members: ['@abc.com'] }]), /needs a name/);
  assert.throws(() => groups([{ name: 'X', members: ['ann@team.com'] }]), /team's own/);
  assert.throws(() => loadConfig({ ...ok, DEFAULT_GROUPS: '[{' }), /not valid JSON/);
});

test('the built-in team settings load', async () => {
  const { readFileSync } = await import('node:fs');
  const values = JSON.parse(readFileSync(new URL('../../desktop/settings.json', import.meta.url), 'utf8'));
  const env = Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('//')).map(([key, value]) => [key, typeof value === 'object' ? JSON.stringify(value) : String(value)]));
  const config = loadConfig({ ...env, PUBLIC_URL: 'http://127.0.0.1', HOST: '127.0.0.1', PORT: '0', DATA_DIR: '/tmp/inbox-test' });
  assert.ok(config.defaultGroups.some((g) => g.name === 'Payroll Waiting...' && g.filter.awaiting));
});
