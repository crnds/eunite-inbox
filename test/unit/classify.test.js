import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, labelMessages, lastTurn, replyState } from '../../src/mail/classify.js';
import { detectAuto, parseHeaders } from '../../src/mail/auto.js';

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 17);
const SELF = 'ann@team.com';
const CLIENT = 'kim@client.com';
const COLLEAGUE = 'bob@team.com';

let seq = 0;
const mail = (from, to, daysAgo, extra = {}) => {
  const id = ++seq;
  return { id, messageId: `<${id}>`, mine: from === SELF, from, replyTo: [], to: [to].flat(), receivedAt: NOW - daysAgo * DAY, auto: 0, ...extra };
};
const run = (messages, manual = null) => classify(messages, { self: SELF, teamDomains: ['team.com'], now: NOW, manual });
const status = (messages, manual) => run(messages, manual).status;
const mark = (state, messages, daysAgo = 0) => ({ state, through: Math.max(...messages.map((m) => m.id)), at: NOW - daysAgo * DAY });

test('client mail is new, a reply makes it responded, a new client mail waits again', () => {
  const a = [mail(CLIENT, SELF, 3)];
  assert.equal(status(a), 'new');
  a.push(mail(SELF, CLIENT, 2));
  assert.equal(status(a), 'responded');
  a.push(mail(CLIENT, SELF, 1));
  assert.equal(status(a), 'waiting');
});

test('new holds only the first client mail with no reply; a second client mail goes straight to waiting', () => {
  const a = [mail(CLIENT, SELF, 3)];
  assert.deepEqual(run(a), { status: 'new', since: NOW - 3 * DAY, reason: 'rule' });
  a.push(mail(CLIENT, SELF, 1));
  assert.deepEqual(run(a), { status: 'waiting', since: NOW - 3 * DAY, reason: 'rule' }, 'the wait still counts from the first mail');
  assert.equal(status([mail(CLIENT, SELF, 3), mail(CLIENT, SELF, 3, { auto: 2 })]), 'new', 'an automatic reply is not a second turn');
  assert.equal(status([mail(SELF, CLIENT, 3), mail(CLIENT, SELF, 1)]), 'waiting', 'we wrote first: not new');
  assert.equal(status([mail('news@shop.com', SELF, 3, { auto: 1 }), mail(CLIENT, SELF, 1)]), 'new', 'newsletters before it are not turns');
  const moved = [mail(CLIENT, SELF, 3)];
  assert.equal(status(moved, mark('waiting', moved)), 'waiting', 'moved to Waiting by hand stays there');
});

test('waiting time counts from the first unanswered mail', () => {
  const r = run([mail(CLIENT, SELF, 9), mail(SELF, CLIENT, 8), mail(CLIENT, SELF, 5), mail(CLIENT, SELF, 1)]);
  assert.equal(r.since, NOW - 5 * DAY);
});

test('responded becomes done only after 14 days', () => {
  const first = mail(CLIENT, SELF, 20);
  assert.equal(status([first, mail(SELF, CLIENT, 14)]), 'responded');
  const r = run([first, mail(SELF, CLIENT, 14.01)]);
  assert.equal(r.status, 'done');
  assert.equal(r.reason, 'auto-closed');
});

test('new and waiting never close by themselves', () => {
  assert.equal(status([mail(CLIENT, SELF, 400)]), 'new');
  assert.equal(status([mail(CLIENT, SELF, 400), mail(CLIENT, SELF, 399)]), 'waiting');
});

test('mail from before the app started is done, unless someone writes again', () => {
  const sorted = (messages, manual) => classify(messages, { self: SELF, teamDomains: ['team.com'], now: NOW, manual, historyBefore: NOW - 30 * DAY });
  const old = [mail(CLIENT, SELF, 400)];
  assert.deepEqual(sorted(old), { status: 'done', since: NOW - 400 * DAY, reason: 'history' });
  assert.equal(sorted([mail('news@shop.com', SELF, 400, { auto: 1 })]).status, 'other', 'automated mail stays in Other');
  assert.equal(sorted([...old, mail(CLIENT, SELF, 2)]).status, 'waiting');
  assert.equal(sorted([mail(CLIENT, SELF, 2)]).status, 'new');
  assert.equal(sorted(old, mark('waiting', old)).status, 'waiting', 'reopened by hand');
});

test('auto-closed conversation reopens on client mail', () => {
  assert.equal(status([mail(CLIENT, SELF, 40), mail(SELF, CLIENT, 39), mail(CLIENT, SELF, 0)]), 'waiting');
});

test('done by hand holds, then reopens on a newer client mail', () => {
  const a = [mail(CLIENT, SELF, 3)];
  const manual = mark('done', a);
  assert.equal(status(a, manual), 'done');
  a.push(mail(CLIENT, SELF, 0));
  assert.equal(status(a, manual), 'waiting');
});

test('older mail loaded from the mailbox after the click does not reopen', () => {
  const a = [mail(CLIENT, SELF, 3)];
  const manual = mark('done', a);
  a.unshift(mail(CLIENT, SELF, 40, { backfilled: true }));
  assert.equal(status(a, manual), 'done');
});

test('mail that arrived but was not yet visible when Done was clicked still reopens', () => {
  const a = [mail(CLIENT, SELF, 3)];
  const manual = mark('done', a, 1);
  a.push(mail(CLIENT, SELF, 2)); // received before the click, discovered after it
  assert.equal(status(a, manual), 'waiting');
});

test('moving an auto-closed conversation back to waiting holds', () => {
  const a = [mail(CLIENT, SELF, 40), mail(SELF, CLIENT, 39)];
  assert.equal(status(a, mark('waiting', a)), 'waiting');
});

test('forwarding to a colleague is not a reply', () => {
  assert.equal(status([mail(CLIENT, SELF, 3), mail(SELF, COLLEAGUE, 2)]), 'new');
  assert.equal(status([mail(CLIENT, SELF, 3), mail(SELF, COLLEAGUE, 2), mail(COLLEAGUE, SELF, 1)]), 'new');
});

test('forwarding to an outside supplier is not a reply to the client', () => {
  assert.equal(status([mail(CLIENT, SELF, 3), mail(SELF, 'x@supplier.com', 2)]), 'new');
});

test("a colleague's reply-all to the client counts", () => {
  assert.equal(status([mail(CLIENT, [SELF, COLLEAGUE], 3), mail(COLLEAGUE, [CLIENT, SELF], 2)]), 'responded');
});

test('reply to the Reply-To address counts', () => {
  assert.equal(status([mail(CLIENT, SELF, 3, { replyTo: ['desk@client.com'] }), mail(SELF, 'desk@client.com', 2)]), 'responded');
});

test('out-of-office and bounces do not change the status', () => {
  const a = [mail(CLIENT, SELF, 3), mail(SELF, CLIENT, 2), mail(CLIENT, SELF, 1, { auto: 2 })];
  assert.equal(status(a), 'responded');
  assert.equal(status(a, mark('done', a.slice(0, 2))), 'done');
});

test('automated mail goes to other; a person writing in it makes it new', () => {
  const a = [mail('news@shop.com', SELF, 2, { auto: 1 })];
  assert.equal(status(a), 'other');
  assert.equal(status(a, mark('waiting', a)), 'waiting');
  a.push(mail(CLIENT, SELF, 1));
  assert.equal(status(a), 'new');
});

test('bulk headers are ignored once the team has written in the conversation', () => {
  assert.equal(status([mail(SELF, CLIENT, 3), mail(CLIENT, SELF, 1, { auto: 1 })]), 'waiting');
});

test('conversation started by the agent is responded', () => assert.equal(status([mail(SELF, CLIENT, 1)]), 'responded'));

test('internal mail from a colleague follows the same turns', () => {
  const a = [mail(COLLEAGUE, SELF, 3)];
  assert.equal(status(a), 'new');
  a.push(mail(SELF, COLLEAGUE, 2));
  assert.equal(status(a), 'responded');
});

test('colleague hands over a client, agent writes to the client', () => {
  assert.equal(status([mail(COLLEAGUE, SELF, 3), mail(SELF, CLIENT, 2)]), 'responded');
});

test('a copy to self is counted once', () => {
  const sent = mail(SELF, [CLIENT, SELF], 1);
  const copy = { ...sent, id: ++seq, mine: false };
  const a = [mail(CLIENT, SELF, 2), sent, copy];
  assert.equal(labelMessages(a, { self: SELF, teamDomains: ['team.com'] }).length, 2);
  assert.equal(status(a), 'responded');
});

test('auto detection', () => {
  const d = (raw, from = CLIENT) => detectAuto(parseHeaders(raw), from);
  assert.equal(d(''), 0);
  assert.equal(d('Auto-Submitted: no'), 0);
  assert.equal(d('Auto-Submitted: auto-replied'), 2);
  assert.equal(d('Return-Path: <>'), 2);
  assert.equal(d('Return-Path: <kim@client.com>'), 0);
  assert.equal(d('', 'no-reply@x.com'), 2);
  assert.equal(d('', 'noreply+abc@x.com'), 2);
  assert.equal(d('', 'noreen@x.com'), 0);
  assert.equal(d('Precedence: bulk'), 1);
  assert.equal(d('List-Unsubscribe:\r\n <https://x>'), 1);
  assert.equal(d('List-Unsubscribe: <x>\r\nList-Post: <mailto:g@x>'), 0);
});

test('a snooze hides the conversation until its time, then it is back in Waiting; a client mail ends it sooner', () => {
  const a = [mail(CLIENT, SELF, 2)];
  const snooze = { ...mark('snoozed', a), until: NOW + DAY };
  assert.deepEqual(run(a, snooze), { status: 'snoozed', since: NOW + DAY, reason: 'manual' });
  const woke = classify(a, { self: SELF, teamDomains: ['team.com'], now: NOW + 2 * DAY, manual: snooze });
  assert.equal(woke.status, 'waiting');
  assert.equal(woke.reason, 'snooze-ended');
  assert.equal(woke.since, a[0].receivedAt, 'the wait counts from the client mail');
  a.push(mail(CLIENT, SELF, 0));
  assert.deepEqual(run(a, snooze), { status: 'waiting', since: a[0].receivedAt, reason: 'rule' }, 'a second client mail is not new');
});

test('a group’s filter: waiting for our reply or answered, by who wrote last, however old', () => {
  const state = (messages, manual, options = {}) => {
    const opts = { self: SELF, teamDomains: ['team.com'], now: NOW, manual, ...options };
    return replyState({ ...classify(messages, opts), lastTurn: lastTurn(labelMessages(messages, opts)) });
  };
  const asked = () => [mail(CLIENT, SELF, 3)];
  const answered = (daysAgo) => [mail(CLIENT, SELF, daysAgo + 1), mail(SELF, CLIENT, daysAgo)];
  assert.equal(state(asked()), 'waiting', 'new');
  assert.equal(state([...asked(), mail(CLIENT, SELF, 2)]), 'waiting', 'waiting');
  assert.equal(state(answered(1)), 'responded', 'responded');
  assert.equal(state(answered(40)), 'responded', 'Done after 14 days is still answered');
  assert.equal(state(asked(), null, { historyBefore: NOW }), 'waiting', 'old unanswered mail, Done by the history rule');
  const a = asked();
  assert.equal(state(a, mark('done', a)), null, 'the client wrote last, marked done by hand: no reply needed');
  assert.equal(state(a, mark('other', a)), null);
  const b = answered(2);
  assert.equal(state(b, mark('done', b)), 'responded', 'answered, then marked done by hand');
  assert.equal(state(b, mark('waiting', b)), 'waiting', 'moved to Waiting by hand after our reply: the agent means to answer');
  const c = asked();
  assert.equal(state(c, { ...mark('snoozed', c), until: NOW + DAY }), 'waiting', 'snoozed, still unanswered');
  assert.equal(state([mail('news@shop.com', SELF, 1, { auto: 2 })]), null, 'nobody wrote: a newsletter');
  assert.equal(lastTurn(labelMessages(answered(1), { self: SELF, teamDomains: ['team.com'] })), 'reply');
});
