// Save draft: drafts in the Drafts folder on the mail server, against a test mail server and the stand-in for Zimbra.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { startMailServer, startApp, deliver, Agent, PASSWORD } from '../tools/greenmail.js';
import { startZimbra } from '../tools/zimbra.js';

const ANN = 'ann@team.test';
const BOB = 'bob@team.test';
const KIM = 'kim@client.test';
let mail; let zimbra; let server; let ann;

/** Every mail of a folder, as another mail program sees it. */
async function folder(user, path, work = null) {
  const client = new ImapFlow({ host: '127.0.0.1', port: mail.imap, secure: false, doSTARTTLS: false, auth: { user, pass: PASSWORD }, logger: false, disableAutoIdle: true });
  await client.connect();
  try {
    if (!(await client.list()).some((f) => f.path === path)) return null;
    await client.mailboxOpen(path);
    if (work) return await work(client);
    const all = [];
    if (client.mailbox.exists) for await (const m of client.fetch('1:*', { source: true, uid: true, flags: true })) all.push({ uid: m.uid, flags: m.flags, raw: m.source, ...(await simpleParser(m.source)) });
    return all;
  } finally { await client.logout(); }
}
const drafts = () => folder(ANN, 'Drafts');
const save = (fields, files) => ann.send({ mode: 'new', to: KIM, cc: '', bcc: '', subject: 'Offer', text: '', html: '<p>x</p>', quote: 'false', draftKey: 'new', ...fields }, files, '/api/drafts');
const open = async ({ folder: path, uid }) => (await ann.get(`/api/drafts?folder=${encodeURIComponent(path)}&uid=${uid}`));
const again = ({ folder: path, uid }, kept = []) => ({ savedFolder: path, savedUid: uid, kept: JSON.stringify(kept), draftKey: `saved:folder=${path}&uid=${uid}` });
const arrived = async (subject) => {
  for (let i = 0; i < 80; i += 1) {
    const hit = (await folder(KIM, 'INBOX')).filter((m) => m.subject === subject);
    if (hit.length) return hit;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  throw new Error(`"${subject}" did not arrive`);
};

before(async () => {
  mail = await startMailServer({ users: [ANN, BOB, KIM], offset: 26000 });
  zimbra = await startZimbra(mail);
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Payslip', text: 'Where is it?', messageId: '<payslip@client.test>' }, { hoursAgo: 2 });
  server = await startApp(mail, { port: 18103, allowed: ANN, ZIMBRA_URL: zimbra.url });
  ann = new Agent(server.url);
  await ann.signIn(ANN);
});
after(async () => { await server?.app.close(); zimbra?.stop(); mail?.stop(); });

test('the first draft makes the Drafts folder; files and Bcc are in it, and the text kept in the app is let go', async () => {
  assert.equal(await drafts(), null);
  await ann.request('PUT', '/api/draft', { key: 'new', data: { html: '<p>x</p>' } });
  const saved = await save({ bcc: BOB }, [{ name: 'offer.txt', type: 'text/plain', content: 'the file' }]);
  assert.deepEqual([saved.status, saved.body.folder, saved.body.warnings], [200, 'Drafts', []]);
  const [m, ...more] = await drafts();
  assert.equal(more.length, 0);
  assert.deepEqual([m.uid, m.subject, m.bcc.text, m.attachments.map((a) => [a.filename, a.content.toString()])], [saved.body.uid, 'Offer', BOB, [['offer.txt', 'the file']]]);
  assert.ok(m.flags.has('\\Draft') && m.flags.has('\\Seen'));
  assert.equal((await ann.get('/api/draft?key=new')).body.data, null);
  assert.equal((await ann.get('/api/folders')).body.items.find((f) => f.path === 'Drafts').role, 'drafts');
  assert.equal((await folder(KIM, 'INBOX')).length, 0, 'nothing is sent');
});

test('saved again, the new draft takes the place of the old one, with the files that were kept', async () => {
  const [old] = await drafts();
  const opened = (await open({ folder: 'Drafts', uid: old.uid })).body;
  assert.deepEqual([opened.to, opened.bcc, opened.quoteHtml, opened.files.map((f) => [f.index, f.name])], [KIM, BOB, null, [[0, 'offer.txt']]]);
  const saved = await save({ ...again({ folder: 'Drafts', uid: old.uid }, [0]), html: '<p>better</p>', to: 'kim@cli' }, [{ name: 'more.txt', type: 'text/plain', content: '2' }]);
  assert.equal(saved.status, 200);
  const now = await drafts();
  assert.deepEqual(now.map((m) => [m.uid, m.attachments.map((a) => a.filename)]), [[saved.body.uid, ['offer.txt', 'more.txt']]]);
  const half = await save({ ...again(saved.body, [1]), to: 'kim, bob' });
  assert.deepEqual([half.status, (await open(half.body)).body.to, (await open(half.body)).body.files.map((f) => f.name)], [200, 'kim, bob', ['more.txt']]);
  const refused = await ann.send({ mode: 'new', to: 'kim, bob', subject: 'Offer', html: '<p>x</p>', ...again(half.body) });
  assert.equal(refused.status, 400);
  assert.equal((await drafts()).length, 1, 'a mail that was not sent keeps its draft');
});

test('a reply saved as a draft still answers its conversation when it is sent, and the draft is gone', async () => {
  const c = await ann.until('new', 'Payslip');
  const { messages: [m] } = (await ann.get(`/api/conversations/${c.id}`)).body;
  const saved = await save({ mode: 'reply', folder: m.folder, uid: m.uid, subject: 'Re: Payslip', html: '<p>Attached.</p>', quote: 'true', draftKey: 'reply:1' }, [{ name: 'pay.txt', type: 'text/plain', content: '100' }]);
  assert.equal((await ann.find('new', 'Payslip')).id, c.id, 'a draft is no answer');
  const opened = (await open(saved.body)).body;
  assert.match(opened.quoteHtml, /Kim Lee[\s\S]*Where is it\?/);
  assert.doesNotMatch(opened.html, /Where is it/);
  const sent = await ann.send({ mode: 'new', to: opened.to, cc: '', bcc: '', subject: opened.subject, html: opened.html, quote: 'true', ...again(saved.body, [0]) });
  assert.deepEqual([sent.status, sent.body], [200, { conversationId: c.id, warnings: [] }]);
  assert.equal((await ann.until('responded', 'Payslip')).id, c.id);
  const [got] = await arrived('Re: Payslip');
  assert.deepEqual([got.inReplyTo, got.attachments.map((a) => a.filename)], ['<payslip@client.test>', ['pay.txt']]);
  assert.match(got.text, /Attached\.[\s\S]*Where is it\?/);
  assert.equal((await drafts()).some((d) => d.uid === saved.body.uid), false);
  // The page of another window, or a second click, still holding that draft.
  const twice = await ann.send({ mode: 'new', to: KIM, subject: 'Re: Payslip', html: '<p>x</p>', ...again(saved.body) });
  assert.deepEqual([twice.status, /no longer in the Drafts folder/.test(twice.body.error)], [404, true]);
  assert.equal((await folder(KIM, 'INBOX')).length, 1);
});

test('only the Drafts folder: no mail elsewhere can be opened as a draft or removed this way', async () => {
  const [m] = await folder(ANN, 'INBOX');
  assert.equal((await open({ folder: 'INBOX', uid: m.uid })).status, 404);
  assert.equal((await save(again({ folder: 'INBOX', uid: m.uid }))).status, 404);
  assert.equal((await folder(ANN, 'INBOX')).length, 1);
});

test('a draft that is scheduled leaves Drafts; Cancel puts it back whole', async () => {
  const saved = await save({ subject: 'Later', bcc: BOB, html: '<p>Soon.</p>' }, [{ name: 'plan.txt', type: 'text/plain', content: 'plan' }]);
  const at = Date.now() + 3600_000;
  const planned = await ann.send({ mode: 'new', to: KIM, bcc: BOB, subject: 'Later', html: '<p>Soon.</p>', quote: 'false', at, quoteState: 'none', signed: true, ...again(saved.body, [0]) }, [], '/api/schedule');
  assert.deepEqual([planned.status, planned.body.warnings], [200, []]);
  assert.equal((await drafts()).some((d) => d.subject === 'Later'), false);
  const cancelled = await ann.request('DELETE', `/api/scheduled/${planned.body.id}`);
  assert.equal(cancelled.body.saved.folder, 'Drafts');
  const back = (await open(cancelled.body.saved)).body;
  assert.deepEqual([back.bcc, back.html, back.files.map((f) => f.name)], [BOB, '<p>Soon.</p>', ['plan.txt']]);
});

test('a mail Zimbra keeps in Drafts to send later cannot be opened as a draft', async () => {
  const planned = await ann.send({ mode: 'new', to: KIM, subject: 'Zimbra sends this', html: '<p>x</p>', at: Date.now() + 3600_000, quoteState: 'none', signed: true, draftKey: 'new' }, [], '/api/schedule');
  // On a real Zimbra the scheduled mail is in the Drafts folder; the stand-in keeps it to itself.
  const uid = await folder(ANN, 'Drafts', async (client) => (await client.append('Drafts', zimbra.raw(planned.body.id), ['\\Draft'])).uid);
  const refused = await open({ folder: 'Drafts', uid });
  assert.deepEqual([refused.status, /is scheduled/.test(refused.body.error)], [409, true]);
});
