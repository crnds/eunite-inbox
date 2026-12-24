// A backup made on one PC restored on another: two apps, each with its own database, one mailbox.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMailServer, startApp, deliver, Agent } from '../tools/greenmail.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
let mail; let first; let second;

before(async () => {
  mail = await startMailServer({ users: [ANN, KIM], offset: 20000 });
  for (const [subject, hours] of [['Moved by hand', 30], ['Tagged', 20], ['Snoozed one', 10], ['Left alone', 5]]) {
    await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject, text: 'x', messageId: `<${subject.replace(/\s/g, '-')}@client.test>` }, { hoursAgo: hours });
  }
  first = await startApp(mail, { port: 18097, allowed: ANN });
  second = await startApp(mail, { port: 18098, allowed: ANN });
});
after(async () => { await first?.app.close(); await second?.app.close(); mail?.stop(); });

test('tags, hand moves, snoozes, reply templates and the signature go to another PC', async () => {
  const a = new Agent(first.url);
  await a.signIn(ANN);
  const moved = await a.until('new', 'Moved by hand');
  await a.request('POST', `/api/conversations/${moved.id}/move`, { to: 'done', lastId: moved.lastId });
  const tagged = await a.find('new', 'Tagged');
  const tag = (await a.request('POST', '/api/tags', { name: 'VIP', color: 'purple' })).body;
  await a.request('PUT', `/api/conversations/${tagged.id}/tags`, { tags: [tag.id] });
  const until = Date.now() + 5 * 86400_000;
  const snoozed = await a.find('new', 'Snoozed one');
  await a.request('POST', `/api/conversations/${snoozed.id}/move`, { to: 'snoozed', lastId: snoozed.lastId, until });
  await a.request('POST', '/api/replies', { name: 'Thanks', body: 'Thank you for writing.' });
  await a.request('PUT', '/api/signature', { html: '<p><b>Ann</b></p>' });
  await a.request('POST', '/api/groups', { name: 'Client', members: ['@client.test'] });
  const staff = Array.from({ length: 500 }, (_, i) => `staff${String(i).padStart(3, '0')}@big.test`);
  await a.request('POST', '/api/groups', { name: 'Big client', members: staff });

  const file = await a.get('/api/backup');
  assert.match(file.headers.get('content-disposition'), /^attachment; filename="eunite-inbox-backup-/);
  const backup = file.body;
  assert.equal(backup.version, 1);
  assert.equal(backup.conversations.length, 3);
  assert.doesNotMatch(JSON.stringify(backup), /test-password/);
  backup.conversations.push({ messages: ['<not-here@client.test>'], tags: ['VIP'], manual: null });

  const b = new Agent(second.url);
  await b.signIn(ANN);
  await b.until('new', 'Left alone');
  const restored = await b.request('POST', '/api/backup', backup);
  assert.deepEqual(restored.body, { tags: 1, groups: 2, folders: 0, replies: 1, signature: true, conversations: 3, unmatched: 1 });
  const group = (await b.get('/api/groups')).body.items.find((g) => g.name === 'Client');
  assert.deepEqual(group.members, ['@client.test']);
  assert.deepEqual((await b.get('/api/groups')).body.items.find((g) => g.name === 'Big client').members, staff, 'every member of a long list');
  assert.equal((await b.get(`/api/conversations?group=${group.id}`)).body.total, 4, 'and it finds the mail here');
  assert.equal((await b.find('done', 'Moved by hand')).reason, 'manual');
  const tagHere = (await b.get('/api/tags')).body.items.find((t) => t.name === 'VIP');
  assert.deepEqual((await b.find('new', 'Tagged')).tags, [tagHere.id]);
  assert.equal((await b.find('snoozed', 'Snoozed one')).since, until);
  assert.equal((await b.get('/api/replies')).body.items[0].name, 'Thanks');
  assert.match((await b.get('/api/signature')).body.html, /<b>Ann<\/b>/);

  // Restoring twice adds nothing new, and a newer move here wins over the file.
  const left = await b.find('new', 'Left alone');
  assert.equal(left.reason, 'rule');
  const again = (await b.request('POST', '/api/backup', backup)).body;
  assert.deepEqual([again.tags, again.replies, again.signature], [0, 0, false]);
  assert.equal((await b.get('/api/replies')).body.items.length, 1);
  assert.equal((await b.request('POST', '/api/backup', { version: 2 })).status, 400);
});
