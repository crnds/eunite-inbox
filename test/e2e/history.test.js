// A big mailbox: every mail is shown, the newest first, older mail in batches behind it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMailServer, startApp, deliverMany, Agent } from '../tools/greenmail.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
const OLD = 3000; // six batches: with fewer the last one can be in before a slow computer has asked for the first list

let mail; let server; let ann;

before(async () => {
  mail = await startMailServer({ users: [ANN, KIM], offset: 16000 });
  // The oldest mail starts a conversation that the newest mail continues.
  const items = [[{ from: KIM, to: ANN, subject: 'Contract', text: 'x', messageId: '<contract@client.test>' }, 24 * 400]];
  for (let i = 1; i < OLD; i += 1) items.push([{ from: `c${i}@client.test`, to: ANN, subject: `Question ${i}`, text: 'x' }, 24 * 400 - i * 2.8]);
  items.push([{ from: KIM, to: ANN, subject: 'Re: Contract', text: 'y', inReplyTo: '<contract@client.test>', references: '<contract@client.test>' }, 1]);
  await deliverMany(mail, ANN, 'INBOX', items);
  server = await startApp(mail, { port: 18096, allowed: ANN });
  ann = new Agent(server.url);
});
after(async () => { await server?.app.close(); mail?.stop(); });

test('the newest mail shows at once and the rest of the mailbox follows', async () => {
  assert.equal((await ann.signIn(ANN)).status, 200);
  // The page asks this right after signing in: mail that was already there must be known, or it would be announced as new.
  assert.ok((await ann.get('/api/arrivals')).body.ids.length > 0);
  const first = await ann.list('new');
  assert.equal(first.loadingOlder, true);
  assert.equal(first.items[0].subject, 'Re: Contract');

  // Marked done while older mail is still loading: the older part of the conversation must not reopen it.
  const contract = first.items[0];
  assert.equal((await ann.request('POST', `/api/conversations/${contract.id}/move`, { to: 'done', lastId: contract.lastId })).status, 200);

  let all;
  for (let i = 0; i < 300; i += 1) {
    all = await ann.list('all');
    if (!all.loadingOlder) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(all.loadingOlder, false);
  assert.equal(all.total, OLD, 'every mail, the two Contract mails as one conversation');
  // Settings → Mailbox: the numbers that tell missing mail from mail grouped into conversations.
  const counts = (await ann.get('/api/mailbox')).body;
  const inbox = counts.folders.find((f) => f.path === 'INBOX');
  assert.deepEqual([inbox.exists, inbox.onServer, inbox.loaded, inbox.loadingOlder, inbox.sent], [OLD + 1, OLD + 1, OLD + 1, false, false]);
  assert.equal(counts.conversations, OLD, 'one fewer than the mails: Contract and its reply are one');
  assert.equal(counts.loadingOlder, false);
  assert.equal(all.items[0].subject, 'Contract', 'named after its first mail now that it is in');

  const joined = (await ann.get(`/api/conversations/${contract.id}`)).body;
  assert.equal(joined.count, 2);
  assert.equal(joined.status, 'done');
  assert.equal(joined.reason, 'manual');

  // Unanswered mail from long before the first sign-in is Done, so New and Waiting stay a to-do list.
  assert.deepEqual(all.counts, { new: 0, waiting: 0, responded: 0, done: OLD, other: 0, snoozed: 0, unread: OLD });
  const done = (await ann.get('/api/conversations?category=done&limit=5000')).body.items;
  assert.equal(done.find((c) => c.subject === 'Question 1').reason, 'history');
});
