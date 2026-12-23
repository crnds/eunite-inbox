// Schedule send against a test mail server and a stand-in for Zimbra (test/tools/zimbra.js) that sends by itself.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { startMailServer, startApp, deliver, Agent, PASSWORD } from '../tools/greenmail.js';
import { startZimbra } from '../tools/zimbra.js';

const ANN = 'ann@team.test';
const BOB = 'bob@team.test';
const KIM = 'kim@client.test';
const HOUR = 3600_000;
let mail; let zimbra; let server; let ann; let dataDir;
const start = () => startApp(mail, { port: 18100, allowed: `${ANN},${BOB}`, dataDir, ZIMBRA_URL: zimbra.url });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function inbox(user) {
  const client = new ImapFlow({ host: '127.0.0.1', port: mail.imap, secure: false, doSTARTTLS: false, auth: { user, pass: PASSWORD }, logger: false, disableAutoIdle: true });
  await client.connect();
  try {
    await client.mailboxOpen('INBOX');
    const all = [];
    if (client.mailbox.exists) for await (const m of client.fetch('1:*', { source: true })) all.push({ raw: m.source.toString(), ...(await simpleParser(m.source)) });
    return all;
  } finally { await client.logout(); }
}
async function arrives(user, subject) {
  for (let i = 0; i < 80; i += 1) {
    const hit = (await inbox(user)).filter((m) => m.subject === subject);
    if (hit.length) return hit;
    await wait(100);
  }
  throw new Error(`"${subject}" did not arrive`);
}
const schedule = (fields, files) => ann.send({ mode: 'new', to: KIM, text: 'x', html: '<p>x</p>', draftKey: 'new', quoteState: 'none', signed: true, at: Date.now() + HOUR, ...fields }, files, '/api/schedule');
const list = async () => (await ann.get('/api/scheduled')).body.items;
const cancelAll = async () => { for (const m of await list()) await ann.request('DELETE', `/api/scheduled/${m.id}`); await ann.request('DELETE', '/api/draft?key=new'); };

before(async () => {
  mail = await startMailServer({ users: [ANN, BOB, KIM], offset: 22000 });
  zimbra = await startZimbra(mail);
  dataDir = mkdtempSync(path.join(os.tmpdir(), 'eunite-schedule-'));
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Payslip', text: 'Where is it?', messageId: '<payslip@client.test>' }, { hoursAgo: 2 });
  server = await start();
  ann = new Agent(server.url);
  await ann.signIn(ANN);
});
after(async () => { await server?.app.close(); zimbra?.stop(); mail?.stop(); if (dataDir) rmSync(dataDir, { recursive: true, force: true }); });

test('a reply goes out at its time with the app closed, and the conversation is then Responded', async () => {
  const c = await ann.until('new', 'Payslip');
  const { messages: [m] } = (await ann.get(`/api/conversations/${c.id}`)).body;
  const at = Date.now() + 2500;
  const sent = await schedule({ mode: 'reply', folder: m.folder, uid: m.uid, subject: 'Re: Payslip', bcc: BOB, html: '<p>Attached.</p>', draftKey: 'reply:1', at }, [{ name: 'pay.txt', type: 'text/plain', content: 'the file' }]);
  assert.deepEqual([sent.status, sent.body.at, sent.body.warnings], [200, at, []]);
  const [waiting] = await list();
  assert.deepEqual([waiting.at, waiting.subject, waiting.conversationId, waiting.to.map((p) => p.address)], [at, 'Re: Payslip', c.id, [KIM, BOB]]);
  assert.ok(await ann.find('new', 'Payslip'), 'not Responded before it is sent');
  assert.deepEqual((await inbox(KIM)), [], 'nothing goes out early');

  const pending = `folder=${encodeURIComponent('//scheduled')}&uid=${waiting.id}`;
  const read = (await ann.get(`/api/mail?${pending}`)).body;
  assert.deepEqual([read.subject, read.bcc.map((p) => p.address), read.attachments.map((a) => a.name), read.scheduledFor], ['Re: Payslip', [BOB], ['pay.txt'], null], 'it can be read while it waits');
  assert.match(String((await ann.get(`/api/mail/body?${pending}`)).body), /Attached\./);

  await server.app.close();
  const [received, ...more] = await arrives(KIM, 'Re: Payslip');
  assert.equal(more.length, 0, 'once');
  assert.ok(Date.now() >= at);
  assert.equal(received.attachments[0].content.toString(), 'the file');
  assert.equal(received.inReplyTo, '<payslip@client.test>');
  assert.ok(!/bcc|bob@team/i.test(received.raw), 'the client does not see who got a blind copy');
  assert.equal((await arrives(BOB, 'Re: Payslip')).length, 1, 'and Bob got it');

  server = await start();
  ann = new Agent(server.url);
  await ann.signIn(ANN);
  assert.equal((await ann.until('responded', 'Payslip')).id, c.id);
  const answered = (await ann.get(`/api/conversations/${c.id}`)).body.messages.find((x) => x.folder === 'Sent');
  const detail = async (x) => (await ann.get(`/api/mail?folder=${x.folder}&uid=${x.uid}`)).body;
  const shown = await detail(answered);
  assert.equal(shown.scheduledFor, at, 'the sent mail still knows the time chosen for it');
  assert.ok(Math.abs(shown.date - at) < 3000, 'next to the time it really went out');
  assert.equal((await detail(m)).scheduledFor, null, 'the client’s own mail has none');
  assert.deepEqual(await list(), []);
});

test('change the time, then send now', async () => {
  const { body: { id } } = await schedule({ subject: 'Moved' });
  const later = Date.now() + 5 * HOUR;
  assert.equal((await ann.request('POST', `/api/scheduled/${id}/time`, { at: later })).status, 200);
  assert.deepEqual((await list()).map((m) => [m.id, m.at]), [[id, later]]);
  assert.equal((await ann.request('POST', `/api/scheduled/${id}/time`, { at: Date.now() - 1 })).status, 400);
  assert.equal((await ann.request('POST', `/api/scheduled/${id}/time`, { now: true })).status, 200);
  assert.equal((await arrives(KIM, 'Moved')).length, 1);
  assert.deepEqual(await list(), []);
  const { id: conversation } = await ann.until('all', 'Moved');
  const [sent] = (await ann.get(`/api/conversations/${conversation}`)).body.messages;
  assert.equal((await ann.get(`/api/mail?folder=${sent.folder}&uid=${sent.uid}`)).body.scheduledFor, later, 'the last time chosen, though it went out sooner');
  const late = await ann.request('POST', `/api/scheduled/${id}/time`, { at: later });
  assert.deepEqual([late.status, late.body.error], [404, 'This mail is no longer scheduled.']);
});

test('cancel gives the text back and never sends; a newer draft is not overwritten', async () => {
  const at = Date.now() + 1500;
  await ann.request('PUT', '/api/draft', { key: 'new', data: { html: '<p>x</p>' } });
  const { body: { id } } = await schedule({ subject: 'Stopped', cc: BOB, html: '<p>My <b>words</b></p>', at });
  assert.equal((await ann.get('/api/draft?key=new')).body.data, null, 'the draft went with the scheduled mail');
  assert.deepEqual((await ann.request('DELETE', `/api/scheduled/${id}`)).body, { key: 'new', kept: true, files: 0 });
  assert.deepEqual((await ann.get('/api/draft?key=new')).body.data, { to: KIM, cc: BOB, bcc: '', subject: 'Stopped', quote: 'none', signature: true, html: '<p>My <b>words</b></p>' });
  const second = await schedule({ subject: 'Second' });
  await ann.request('PUT', '/api/draft', { key: 'new', data: { html: '<p>newer</p>' } });
  assert.deepEqual((await ann.request('DELETE', `/api/scheduled/${second.body.id}`)).body, { key: 'new', kept: false, files: 0 });
  assert.equal((await ann.get('/api/draft?key=new')).body.data.html, '<p>newer</p>');
  await wait(Math.max(0, at + 700 - Date.now()));
  assert.ok(!(await inbox(KIM)).some((m) => m.subject === 'Stopped'));
  assert.equal((await ann.request('DELETE', `/api/scheduled/${id}`)).status, 404);
  await cancelAll();
});

test('mails forwarded together can be scheduled; cancel brings back which mails they were', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Pack one', text: 'first text' });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Pack two', text: 'second text' });
  const ids = [(await ann.until('new', 'Pack one')).id, (await ann.until('new', 'Pack two')).id];
  const { items } = (await ann.request('POST', '/api/conversations/mails', { ids })).body;
  const mails = JSON.stringify(items);
  const { body: { id } } = await schedule({ subject: 'Packed', draftKey: 'mails:1,2', mails });
  assert.deepEqual((await ann.request('DELETE', `/api/scheduled/${id}`)).body, { key: 'mails:1,2', kept: true, files: 0 }, 'no files to attach again');
  assert.deepEqual((await ann.get('/api/draft?key=mails:1,2')).body.data.mails, items);
  await schedule({ subject: 'Packed', draftKey: 'mails:1,2', mails, at: Date.now() + 1500 });
  const [got] = await arrives(KIM, 'Packed');
  assert.deepEqual(got.attachments.map((a) => a.filename), ['Pack one.eml', 'Pack two.eml']);
  assert.match(got.attachments[1].content.toString(), /second text/);
});

test('a lost answer does not schedule twice, and says so when nobody can tell', async () => {
  zimbra.faults.push('lost');
  const sent = await schedule({ subject: 'Once only' });
  assert.equal(sent.status, 200, 'found on the mail server, so it is reported as scheduled');
  assert.deepEqual((await list()).map((m) => [m.id, m.subject]), [[sent.body.id, 'Once only']]);

  zimbra.faults.push('down');
  const refused = await schedule({ subject: 'Never got there' });
  assert.deepEqual([refused.status, refused.body.error], [503, 'The mail server did not answer. Try again in a minute.']);
  zimbra.faults.push('lost', 'down');
  const unsure = await schedule({ subject: 'Nobody knows' });
  assert.match(unsure.body.error, /may be scheduled already\. Look in Scheduled/);
  assert.equal((await list()).length, 2);
  zimbra.faults.push('lost');
  const [first] = await list();
  assert.equal((await ann.request('POST', `/api/scheduled/${first.id}/time`, { at: Date.now() + 9 * HOUR })).status, 200);
  zimbra.faults.push('down');
  assert.equal((await ann.request('DELETE', `/api/scheduled/${first.id}`)).status, 200);
  await cancelAll();
});

test('a mail Zimbra failed to send stays listed with its past time', async () => {
  zimbra.stuck = true;
  const at = Date.now() + 300;
  const { body: { id } } = await schedule({ subject: 'Stuck', at });
  await wait(600);
  assert.deepEqual((await list()).map((m) => [m.id, m.at]), [[id, at]]);
  zimbra.stuck = false;
  await cancelAll();
});

test('wrong times and addresses are refused before anything is scheduled; other agents see and change nothing', async () => {
  assert.equal((await schedule({ at: Date.now() - 1000 })).status, 400);
  assert.equal((await schedule({ at: 'soon' })).status, 400);
  assert.equal((await schedule({ at: Date.now() + 400 * 24 * HOUR })).status, 400);
  assert.equal((await schedule({ to: 'nobody' })).status, 400);
  assert.deepEqual(await list(), []);
  const { body: { id } } = await schedule({ subject: 'Private' });
  const bob = new Agent(server.url);
  await bob.signIn(BOB);
  assert.deepEqual((await bob.get('/api/scheduled')).body, { available: true, items: [] });
  assert.equal((await bob.get(`/api/mail?folder=${encodeURIComponent('//scheduled')}&uid=${id}`)).status, 404);
  assert.equal((await bob.request('DELETE', `/api/scheduled/${id}`)).status, 404);
  assert.equal((await list()).length, 1);
  await cancelAll();
});

test('an account that keeps no sent mail gets a warning', async () => {
  zimbra.savesSent = false; // read at the sign-in to Zimbra, so by a new app
  const other = await startApp(mail, { port: 18102, allowed: BOB, ZIMBRA_URL: zimbra.url });
  try {
    const bob = new Agent(other.url);
    await bob.signIn(BOB);
    const { body } = await bob.send({ mode: 'new', to: KIM, subject: 'No copy', html: '<p>x</p>', at: Date.now() + HOUR }, [], '/api/schedule');
    assert.match(body.warnings[0], /does not save sent mail/);
    await bob.request('DELETE', `/api/scheduled/${body.id}`);
  } finally { await other.app.close(); }
  zimbra.savesSent = true;
});

test('without a Zimbra address the feature is off', async () => {
  const plain = await startApp(mail, { port: 18101, allowed: ANN });
  try {
    const agent = new Agent(plain.url);
    await agent.signIn(ANN);
    assert.equal((await agent.get('/api/session')).body.canSchedule, false);
    assert.deepEqual((await agent.get('/api/scheduled')).body, { available: false, items: [] });
    assert.equal((await agent.send({ mode: 'new', to: KIM, at: Date.now() + HOUR }, [], '/api/schedule')).status, 404);
  } finally { await plain.app.close(); }
});
