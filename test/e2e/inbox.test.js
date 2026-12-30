import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { simpleParser } from 'mailparser';
import { xlsx } from '../tools/office.js';
import { startMailServer, startApp, deliver, Agent, PASSWORD } from '../tools/greenmail.js';

const ANN = 'ann@team.test';
const BOB = 'bob@team.test';
const EVE = 'eve@team.test'; // has a mailbox but is not on the allowlist
const KIM = 'kim@client.test';

let mail; let server; let ann; let bob;

before(async () => {
  mail = await startMailServer({ users: [ANN, BOB, EVE, KIM], offset: 10000 });
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'เข้าระบบไม่ได้', text: 'ช่วยด้วยค่ะ', messageId: '<login@client.test>' }, { hoursAgo: 50 });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Old question', text: 'x', messageId: '<old@client.test>' }, { hoursAgo: 24 * 60 });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Closed case', text: 'x', messageId: '<closed@client.test>' }, { hoursAgo: 24 * 21 });
  await deliver(mail, ANN, 'Sent', { from: ANN, to: KIM, subject: 'Re: Closed case', text: 'y', inReplyTo: '<closed@client.test>', messageId: '<closed-r@team.test>' }, { hoursAgo: 24 * 20, flags: ['\\Seen'] });
  await deliver(mail, ANN, 'INBOX', { from: 'news@shop.test', to: ANN, subject: 'Sale', text: 'x', headers: { 'List-Unsubscribe': '<https://shop.test/u>' } }, { hoursAgo: 5 });
  await deliver(mail, BOB, 'INBOX', { from: KIM, to: BOB, subject: 'For Bob', text: 'secret for bob', messageId: '<bob@client.test>' }, { hoursAgo: 1 });
  server = await startApp(mail, { port: 18090, allowed: `${ANN},${BOB}`, DEFAULT_GROUPS: '@abc.test,@other.test' });
  ann = new Agent(server.url);
  bob = new Agent(server.url);
});
after(async () => { await server?.app.close(); mail?.stop(); });

test('sign-in is limited to allowed accounts with the right password', async () => {
  const nobody = new Agent(server.url);
  assert.equal((await nobody.get('/api/conversations?category=waiting')).status, 401);
  const wrong = await nobody.signIn(ANN, 'wrong');
  const notAllowed = await nobody.signIn(EVE);
  assert.equal(wrong.status, 401);
  assert.equal(notAllowed.status, 401);
  assert.deepEqual(wrong.body, notAllowed.body, 'the message must not reveal which accounts exist');
  assert.equal((await nobody.request('POST', '/api/session', { email: ANN, password: PASSWORD }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await ann.signIn(ANN)).status, 200);
  assert.equal((await bob.signIn(BOB)).status, 200);
});

test('a page reached through another host name is refused (DNS rebinding)', async () => {
  const status = (host) => new Promise((resolve, reject) => {
    const { port } = new URL(server.url);
    http.get({ host: '127.0.0.1', port, path: '/api/health', headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(await status(new URL(server.url).host), 200);
  assert.equal(await status(`evil.test:${new URL(server.url).port}`), 421);
});

test('existing mail is sorted on first sign-in', async () => {
  const first = await ann.list('new');
  assert.deepEqual(first.counts, { new: 1, waiting: 0, responded: 0, done: 2, other: 1, snoozed: 0, unread: 4 });
  assert.equal(first.items[0].subject, 'เข้าระบบไม่ได้');
  assert.equal(first.items[0].people[0].name, 'Kim Lee');
  const done = (await ann.list('done')).items;
  assert.deepEqual(done.map((c) => [c.subject, c.reason]), [['Closed case', 'auto-closed'], ['Old question', 'history']]);
  assert.equal((await ann.list('all')).total, 4, 'All mail shows every conversation');
  assert.equal((await ann.list('other')).items[0].subject, 'Sale');
});

test('reply → Responded, saved once in Sent, threaded for the client', async () => {
  const c = await ann.find('new', 'เข้าระบบไม่ได้');
  const { body } = await ann.get(`/api/conversations/${c.id}`);
  const m = body.messages[0];
  const opened = (await ann.get(`/api/mail?folder=${m.folder}&uid=${m.uid}`)).body;
  assert.deepEqual(opened.reply.to, [KIM]);
  const sent = await ann.send({ mode: 'reply', folder: m.folder, uid: m.uid, to: KIM, subject: 'Re: เข้าระบบไม่ได้', text: 'ลองใหม่อีกครั้ง' }, [{ name: 'คู่มือ.txt', type: 'text/plain', content: 'hello' }]);
  assert.deepEqual(sent.body, { conversationId: c.id, warnings: [] });

  const after = await ann.until('responded', 'เข้าระบบไม่ได้');
  assert.equal(after.id, c.id);
  assert.equal(after.count, 2);

  const kim = await received(KIM);
  assert.match(kim, /In-Reply-To: <login@client.test>/i);
  assert.doesNotMatch(kim, /^Bcc:/im);

  const thread = (await ann.get(`/api/conversations/${c.id}`)).body;
  const reply = thread.messages[1];
  assert.equal(reply.label, 'reply');
  const details = (await ann.get(`/api/mail?folder=${reply.folder}&uid=${reply.uid}`)).body;
  assert.equal(details.attachments[0].name, 'คู่มือ.txt');
  const file = await ann.get(`/api/mail/attachment?folder=${reply.folder}&uid=${reply.uid}&index=0`);
  assert.equal(file.body.toString(), 'hello');
  assert.match(file.headers.get('content-disposition'), /^attachment/);
});

test('Done holds, and a new client mail reopens it', async () => {
  const c = await ann.find('responded', 'เข้าระบบไม่ได้');
  await ann.request('POST', `/api/conversations/${c.id}/move`, { to: 'done', lastId: c.lastId });
  assert.equal((await ann.until('done', 'เข้าระบบไม่ได้')).reason, 'manual');
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Re: เข้าระบบไม่ได้', text: 'ยังไม่ได้', inReplyTo: '<login@client.test>', references: '<login@client.test>' });
  const again = await ann.until('waiting', 'เข้าระบบไม่ได้');
  assert.equal(again.id, c.id);
  assert.equal(again.count, 3);
});

test('send and mark Done', async () => {
  const c = await ann.find('waiting', 'เข้าระบบไม่ได้');
  const last = (await ann.get(`/api/conversations/${c.id}`)).body.messages.at(-1);
  await ann.send({ mode: 'reply', folder: last.folder, uid: last.uid, to: KIM, subject: 'Re: เข้าระบบไม่ได้', text: 'ok', markDone: true });
  assert.equal((await ann.until('done', 'เข้าระบบไม่ได้')).id, c.id);
});

test('new mail, recipients checked before sending', async () => {
  assert.match((await ann.send({ mode: 'new', to: 'kim', subject: 'a', text: 'b' })).body.error, /not a valid/);
  assert.match((await ann.send({ mode: 'new', to: '', subject: 'a', text: 'b' })).body.error, /at least one/);
  await ann.send({ mode: 'new', to: KIM, bcc: BOB, subject: 'Maintenance notice', text: 'tonight' });
  assert.ok(await ann.until('responded', 'Maintenance notice'));
  // Bob was copied on a colleague's mail to the client: nothing for him to answer.
  assert.ok(await bob.until('responded', 'Maintenance notice'));
});

test('forwarding to a colleague keeps the client waiting', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Broken export', text: 'see file', attachments: [{ filename: 'e.csv', content: 'a,b' }] });
  const c = await ann.until('new', 'Broken export');
  const m = (await ann.get(`/api/conversations/${c.id}`)).body.messages[0];
  await ann.send({ mode: 'forward', folder: m.folder, uid: m.uid, to: BOB, subject: 'Fwd: Broken export', text: 'can you look?' });
  const forwarded = await bob.until('new', 'Fwd: Broken export');
  assert.equal(forwarded.hasAttachments, true);
  assert.ok(await ann.find('new', 'Broken export'));
});

test('the signature is kept per account, cleaned, and added to mail with its logo inline', async () => {
  const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const saved = await ann.request('PUT', '/api/signature', { html: `<p><b>Ann Support</b><script>x()</script></p><img src="${logo}" width="120">` });
  assert.equal(saved.status, 200);
  assert.doesNotMatch(saved.body.html, /script/);
  assert.equal((await ann.get('/api/signature')).body.html, saved.body.html);
  assert.equal((await bob.get('/api/signature')).body.html, '', 'Bob has his own');

  await ann.send({ mode: 'new', to: KIM, subject: 'Signed mail', text: 'Hello Kim', signature: true });
  const kim = await received(KIM);
  assert.match(kim, /Ann Support/);
  assert.match(kim, /src=3D"cid:signature-1-|src="cid:signature-1-/);
  assert.match(kim, /Content-Disposition: inline; filename=signature-1\.png/i);

  await ann.send({ mode: 'new', to: KIM, subject: 'Unsigned mail', text: 'Hello again', signature: false });
  assert.doesNotMatch(await received(KIM), /Ann Support/);
  await ann.request('PUT', '/api/signature', { html: '<div><br></div>' });
  assert.equal((await ann.get('/api/signature')).body.html, '', 'an empty editor removes the signature');
});

test('a reply and a reply-all carry the stored signature; another account never gets it', async () => {
  const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await ann.request('PUT', '/api/signature', { html: `<p><b>Ann Reply Sig</b></p><img src="${logo}" width="120">` });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Signed reply please', text: 'Question?' });
  const c = await ann.until('new', 'Signed reply please');
  const last = (await ann.get(`/api/conversations/${c.id}`)).body.messages.at(-1);
  for (const quote of ['true', 'false']) {
    const sent = await ann.send({ mode: 'reply', folder: last.folder, uid: last.uid, to: KIM, subject: 'Re: Signed reply please', text: `Answer ${quote}`, quote, signature: true });
    assert.deepEqual(sent.body.warnings, []);
    const kim = (await received(KIM)).replace(/=\r?\n/g, '');
    assert.match(kim, /Ann Reply Sig/);
    assert.match(kim, /cid:signature-1-/);
    assert.match(kim, new RegExp(`Answer ${quote}`));
  }
  const sentCopy = await withImap(ANN, 'Sent', async (client) => (await client.fetchOne('*', { source: true })).source.toString());
  assert.match(sentCopy, /Ann Reply Sig/, 'the copy in Sent has it too');
  assert.match((await received(KIM)), /In-Reply-To: <[^>]+>/i);

  // Another account, no signature saved: nothing is borrowed, and the agent is told.
  const other = await bob.send({ mode: 'new', to: KIM, subject: 'Bob mail', text: 'hi', signature: true });
  assert.match(other.body.warnings.join(' '), /signature is not saved/);
  assert.doesNotMatch(await received(KIM), /Ann Reply Sig/);
  await ann.request('PUT', '/api/signature', { html: '' });
});

test('tags and groups keep the order the agent gave them; new ones go last; each account has its own order', async () => {
  const names = async (kind, who = ann) => (await who.get(`/api/${kind}`)).body.items.map((x) => x.name);
  const mine = async (kind, who = ann) => (await names(kind, who)).filter((n) => /^(Zed order|Aaa added)/.test(n));
  const make = async (kind, name, who = ann) => (await who.request('POST', `/api/${kind}`, kind === 'tags' ? { name, color: 'blue' } : { name, members: [] })).body;
  for (const kind of ['tags', 'groups']) {
    const [b, a, c] = [await make(kind, 'Zed order B'), await make(kind, 'Zed order A'), await make(kind, 'Zed order C')];
    const before = await names(kind);
    assert.deepEqual(before.filter((n) => n.startsWith('Zed order')), ['Zed order A', 'Zed order B', 'Zed order C'], 'by name until the agent orders them');
    const all = (await ann.get(`/api/${kind}`)).body.items.map((x) => x.id);
    const wanted = [c.id, b.id, a.id, ...all.filter((id) => ![a.id, b.id, c.id].includes(id))];
    const saved = await ann.request('PUT', `/api/${kind}/order`, { ids: wanted });
    assert.equal(saved.status, 200);
    assert.deepEqual((await ann.get(`/api/${kind}`)).body.items.map((x) => x.id), wanted);
    const fresh = await make(kind, 'Aaa added later');
    assert.equal((await names(kind)).at(-1), 'Aaa added later', 'a new one goes last');
    // Unknown ids and other accounts' ids are ignored; the rest keep their order.
    const half = await ann.request('PUT', `/api/${kind}/order`, { ids: [a.id, 999999] });
    assert.equal(half.status, 200);
    assert.equal((await mine(kind))[0], 'Zed order A');
    assert.equal((await ann.request('PUT', `/api/${kind}/order`, { ids: ['x'] })).status, 400);
    // Bob cannot move Ann's, and has his own order.
    await bob.request('PUT', `/api/${kind}/order`, { ids: [fresh.id, a.id] });
    assert.equal((await mine(kind))[0], 'Zed order A');
    assert.deepEqual(await mine(kind, bob), []);
    for (const x of [a, b, c, fresh]) await ann.request('DELETE', `/api/${kind}/${x.id}`);
  }
});

test('read and unread are set on the mail server too, for one or many conversations', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Flag me', text: 'x' });
  const c = await ann.until('new', 'Flag me');
  assert.equal(c.unread, true);
  const flags = () => withImap(ANN, 'INBOX', async (client) => (await client.fetchOne('*', { flags: true })).flags.has('\\Seen'));
  assert.equal(await flags(), false);
  assert.equal((await ann.request('POST', '/api/conversations/read', { ids: [c.id], seen: true })).body.changed, 1);
  assert.equal(await flags(), true);
  assert.equal((await ann.find('new', 'Flag me')).unread, false);
  await ann.request('POST', '/api/conversations/read', { ids: [c.id], seen: false });
  assert.equal(await flags(), false);
  assert.equal((await ann.find('new', 'Flag me')).unread, true);
  assert.equal((await bob.request('POST', '/api/conversations/read', { ids: [c.id], seen: true })).body.changed, 0, 'not Bob\'s conversation');
  // Read in another mail program (Outlook, a phone): the app follows.
  await withImap(ANN, 'INBOX', (client) => client.messageFlagsAdd({ subject: 'Flag me' }, ['\\Seen']));
  for (let i = 0; i < 60 && (await ann.find('new', 'Flag me')).unread; i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await ann.find('new', 'Flag me')).unread, false);
});

test('reply templates, drafts and people to suggest are private to each agent', async () => {
  const made = await ann.request('POST', '/api/replies', { name: '  Reset   password ', body: 'Please use the reset link.' });
  assert.equal(made.body.name, 'Reset password');
  assert.deepEqual((await ann.get('/api/replies')).body.items, [made.body]);
  assert.deepEqual((await bob.get('/api/replies')).body.items, []);
  assert.equal((await bob.request('PUT', `/api/replies/${made.body.id}`, { name: 'x', body: 'y' })).status, 404);
  assert.equal((await ann.request('PUT', `/api/replies/${made.body.id}`, { name: 'Reset', body: 'Use the link.' })).body.body, 'Use the link.');
  assert.equal((await ann.request('DELETE', `/api/replies/${made.body.id}`)).status, 200);

  const key = encodeURIComponent('reply:INBOX\n5');
  assert.equal((await ann.get(`/api/draft?key=${key}`)).body.data, null);
  const put = await ann.request('PUT', '/api/draft', { key: 'reply:INBOX\n5', data: { to: KIM, subject: 'Re: x', html: '<p>Hello<script>x()</script></p>' } });
  assert.equal(put.status, 200);
  const draft = (await ann.get(`/api/draft?key=${key}`)).body.data;
  assert.equal(draft.to, KIM);
  assert.doesNotMatch(draft.html, /script/);
  assert.equal(draft.signature, false, 'the signature is not in this text yet');
  assert.equal((await bob.get(`/api/draft?key=${key}`)).body.data, null);
  await ann.request('DELETE', `/api/draft?key=${key}`);
  assert.equal((await ann.get(`/api/draft?key=${key}`)).body.data, null);

  const found = (await ann.get('/api/contacts?q=kim')).body.items;
  assert.equal(found[0].address, KIM);
  assert.equal(found[0].name, 'Kim Lee');
  assert.equal((await ann.get('/api/contacts?q=zzzz')).body.items.length, 0);
});

test('a rich message with a pasted picture goes out with the picture inline', async () => {
  const pic = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const sent = await ann.send({ mode: 'new', to: KIM, subject: 'Screenshot', text: 'ignored', html: `<p>Look <b>here</b><script>x()</script></p><img src="${pic}" width="240">` });
  assert.equal(sent.status, 200);
  const raw = await received(KIM);
  assert.match(raw, /Look here/);
  assert.doesNotMatch(raw, /script/);
  assert.match(raw, /Content-Disposition: inline; filename=image-1\.png/i);
});

test('a pasted picture goes out as it was pasted, however big; a message over the limit is refused, never cut', async () => {
  const picture = randomBytes(9 * 1024 * 1024); // over the old 8 MB limit for the message field
  const sent = await ann.send({ mode: 'new', to: KIM, subject: 'Full size', html: `<p>Full size</p><img src="data:image/png;base64,${picture.toString('base64')}">` });
  assert.equal(sent.status, 200);
  const out = await simpleParser(await received(KIM));
  assert.equal(out.subject, 'Full size');
  assert.equal(out.attachments.length, 1);
  assert.ok(out.attachments[0].content.equals(picture), 'the same bytes: not shrunk, not compressed');
  assert.doesNotMatch(out.html, /width=/, 'shown at its real size');

  const small = await startApp(mail, { port: 18104, allowed: ANN, MAX_ATTACHMENT_MB: '1' }); // message limit: 1.33 + 2 MB
  try {
    const agent = new Agent(small.url);
    await agent.signIn(ANN);
    const tooBig = await agent.send({ mode: 'new', to: KIM, subject: 'Too big', html: `<img src="data:image/png;base64,${randomBytes(3 * 1024 * 1024).toString('base64')}">` });
    assert.equal(tooBig.status, 413);
    assert.equal(tooBig.body.error, 'The message is too big to send. Remove or shrink a picture.');
    assert.equal((await simpleParser(await received(KIM))).subject, 'Full size', 'nothing went out');
    const draft = await agent.request('PUT', '/api/draft', { key: 'new', data: { html: 'x'.repeat(4 * 1024 * 1024) } });
    assert.equal(draft.status, 413, 'a draft is refused, not cut in the middle of a picture');
  } finally {
    await small.app.close();
  }
});

test('the inbox\u2019s mail count (beside Inbox in the sidebar) is the mail server\u2019s own number', async () => {
  const { inbox } = (await ann.get('/api/folders/counts')).body;
  const server = (await ann.get('/api/mailbox')).body.folders.find((f) => f.path === 'INBOX');
  assert.ok(Number.isInteger(inbox) && inbox > 0);
  assert.equal(inbox, server.exists);
  assert.equal((await new Agent(ann.url).get('/api/folders/counts')).status, 401, 'only when signed in');
});

test('snooze puts a conversation away until a set time; Unsnooze brings it back', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Call me next week', text: 'x' });
  const c = await ann.until('new', 'Call me next week');
  assert.equal((await ann.request('POST', `/api/conversations/${c.id}/move`, { to: 'snoozed', lastId: c.lastId, until: Date.now() - 1000 })).status, 400);
  const until = Date.now() + 3 * 86400_000;
  assert.equal((await ann.request('POST', `/api/conversations/${c.id}/move`, { to: 'snoozed', lastId: c.lastId, until })).body.status, 'snoozed');
  const snoozed = await ann.find('snoozed', 'Call me next week');
  assert.equal(snoozed.since, until, 'listed with its wake time');
  assert.equal((await ann.list('waiting')).counts.snoozed, 1);
  assert.equal(await ann.find('waiting', 'Call me next week'), undefined);
  await ann.request('POST', `/api/conversations/${c.id}/move`, { to: 'waiting', lastId: c.lastId });
  assert.ok(await ann.find('waiting', 'Call me next week'), 'Unsnooze puts it in Waiting');
});

test('list filters: unread only, with attachments only, and the order turned around', async () => {
  const all = (q) => ann.get(`/api/conversations?category=all&limit=500${q}`).then((r) => r.body.items);
  const every = await all('');
  assert.ok((await all('&attachments=true')).every((c) => c.hasAttachments));
  assert.ok((await all('&attachments=true')).length > 0);
  assert.deepEqual((await all('&unread=true')).map((c) => c.id), every.filter((c) => c.unread).map((c) => c.id));
  assert.deepEqual((await all('&reverse=true')).map((c) => c.id), every.map((c) => c.id).reverse());
});

test('search: the headers here at once, with filters; the mail text on the server', async () => {
  const local = (await ann.get(`/api/search/local?q=${encodeURIComponent('from:kim has:attachment')}`)).body;
  assert.ok(local.items.length > 0);
  assert.ok(local.items.every((c) => c.hasAttachments));
  assert.deepEqual(local.terms, ['kim']);
  assert.ok(local.counts.waiting >= 1);
  const text = (await ann.get('/api/search?q=ยังไม่ได้')).body;
  assert.ok(text.items.some((m) => m.subject === 'Re: เข้าระบบไม่ได้'), 'found by the words in the mail');
  const hit = text.items.find((m) => m.subject === 'Re: เข้าระบบไม่ได้');
  assert.equal(hit.excerpt, undefined, 'the results do not wait for the words around what was found');
  const { body: { items: [piece] } } = await ann.request('POST', '/api/search/excerpts', { q: 'ยังไม่ได้', items: [{ folder: hit.folder, uid: hit.uid }] });
  assert.equal(piece.uid, hit.uid);
  assert.ok(piece.excerpt.includes('ยังไม่ได้'), 'they are asked for after, read in part from the server');
  assert.equal(typeof hit.seen, 'boolean');
  assert.equal(text.limited, false, 'fewer than the limit');
  assert.deepEqual((await ann.get('/api/search?q=tag:vip')).body.items, [], 'tags are known here only');
});

test('folders on the mail server: listed with their job, browsed, and their mail opened', async () => {
  await deliver(mail, ANN, 'Projects/2026', { from: KIM, to: ANN, subject: 'Filed away', text: 'in a folder' });
  const { items } = (await ann.get('/api/folders')).body;
  assert.equal(items.find((f) => f.path === 'INBOX').role, 'inbox');
  assert.equal(items.find((f) => f.path === 'Sent').role, 'sent');
  const own = items.find((f) => f.path.endsWith('2026'));
  assert.equal(own.role, null);
  const page = (await ann.get(`/api/folder?path=${encodeURIComponent(own.path)}`)).body;
  assert.equal(page.total, 1);
  assert.equal(page.items[0].subject, 'Filed away');
  await deliver(mail, ANN, own.path, { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Filed later', text: 'in a folder' }, { flags: ['\\Seen'] });
  let newest;
  for (let i = 0; i < 30 && newest?.total !== 2; i += 1) { // the server may tell of it a moment later
    newest = (await ann.get(`/api/folder?path=${encodeURIComponent(own.path)}&limit=1`)).body;
    if (newest.total !== 2) await new Promise((r) => setTimeout(r, 100));
  }
  assert.deepEqual([newest.total, newest.items.map((m) => [m.subject, m.seen, m.from.name])], [2, [['Filed later', true, 'Kim Lee']]], 'only so many, the newest');
  const both = (await ann.get(`/api/folder?path=${encodeURIComponent(own.path)}&limit=300`)).body;
  assert.deepEqual(both.items.map((m) => [m.subject, m.seen]), [['Filed later', true], ['Filed away', false]]);
  // The headers of the inbox come from the database, the read flags from the mail server.
  const inbox = (await ann.get('/api/folder?path=INBOX&limit=5')).body;
  assert.equal(inbox.items.length, 5);
  for (const m of inbox.items) assert.ok(m.subject && m.from.address && m.receivedAt && m.conversationId && typeof m.seen === 'boolean', JSON.stringify(m));
  const opened = await ann.get(`/api/mail?folder=${encodeURIComponent(own.path)}&uid=${page.items[0].uid}`);
  assert.equal(opened.body.subject, 'Filed away');
  assert.equal((await bob.get(`/api/folder?path=${encodeURIComponent(own.path)}`)).status, 404, 'Bob has no such folder');
});

test('delete moves a conversation to Trash, and Undo brings it back', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Delete me', text: 'x' });
  const c = await ann.until('new', 'Delete me');
  const { moved } = (await ann.request('POST', '/api/mail/move', { ids: [c.id], to: 'trash' })).body;
  assert.equal(moved.length, 1);
  assert.equal(await ann.find('new', 'Delete me'), undefined);
  const trash = (await ann.get('/api/folders')).body.items.find((f) => f.role === 'trash');
  assert.equal(moved[0].folder, trash.path);
  assert.equal(moved[0].from, 'INBOX');
  assert.ok((await ann.get(`/api/folder?path=${encodeURIComponent(trash.path)}`)).body.items.some((m) => m.subject === 'Delete me'));
  assert.ok(moved[0].uid, 'the server tells where the mail went (UIDPLUS), so it can be moved back');
  await ann.request('POST', '/api/mail/move', { items: [{ folder: moved[0].folder, uid: moved[0].uid }], to: moved[0].from });
  assert.ok(await ann.until('new', 'Delete me'));
  assert.equal((await bob.request('POST', '/api/mail/move', { ids: [c.id], to: 'trash' })).status, 404, 'not Bob\'s');
});

test('report spam moves the client mail to Junk; Not spam brings it back', async () => {
  await deliver(mail, ANN, 'INBOX', { from: 'win@prize.test', to: ANN, subject: 'You won', text: 'x' });
  const c = await ann.until('new', 'You won');
  const { moved } = (await ann.request('POST', '/api/mail/move', { ids: [c.id], to: 'junk' })).body;
  const junk = (await ann.get('/api/folders')).body.items.find((f) => f.role === 'junk');
  assert.equal(moved[0].folder, junk.path);
  const inJunk = (await ann.get(`/api/folder?path=${encodeURIComponent(junk.path)}`)).body.items.find((m) => m.subject === 'You won');
  await ann.request('POST', '/api/mail/move', { items: [{ folder: junk.path, uid: inJunk.uid }], to: 'inbox' });
  assert.ok(await ann.until('new', 'You won'));
});

test('attachments: pictures, text and PDFs can be previewed, other files only downloaded; Download all is a zip', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Files', text: 'x', attachments: [
    { filename: 'notes.txt', content: 'hello notes', contentType: 'text/plain' },
    { filename: 'page.html', content: '<script>alert(1)</script>', contentType: 'text/html' },
    { filename: 'fake.png', content: '<script>alert(1)</script>', contentType: 'text/html' },
    { filename: 'payslip.pdf', content: '%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n', contentType: 'application/pdf' },
    { filename: 'fake.pdf', content: '<html><script>alert(1)</script></html>', contentType: 'application/pdf' },
    { filename: 'scan.bmp', content: 'BM', contentType: 'image/x-ms-bmp' },
    { filename: 'sheet.xlsx', content: await xlsx([{ name: 'A', rows: '' }]), contentType: 'application/octet-stream' },
    { filename: 'letter.docx', content: Buffer.from('PK\x03\x04 damaged'), contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    { filename: 'slides.pptx', content: Buffer.from('PK\x03\x04'), contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  ] });
  const c = await ann.until('new', 'Files');
  const m = (await ann.get(`/api/conversations/${c.id}`)).body.messages[0];
  const ref = `folder=${m.folder}&uid=${m.uid}`;
  const files = (await ann.get(`/api/mail?${ref}`)).body.attachments;
  assert.deepEqual(files.map((f) => [f.name, f.preview]), [['notes.txt', 'text'], ['page.html', 'text'], ['fake.png', null], ['payslip.pdf', 'pdf'], ['fake.pdf', null], ['scan.bmp', 'image'], ['sheet.xlsx', 'sheet'], ['letter.docx', 'document'], ['slides.pptx', null]], 'a PDF or Office file only if it starts as one');
  assert.equal((await ann.get(`/api/mail/attachment?${ref}&index=5&view=true`)).headers.get('content-type'), 'image/bmp');
  const text = await ann.get(`/api/mail/attachment?${ref}&index=0&view=true`);
  assert.match(text.headers.get('content-disposition'), /^inline/);
  assert.match(text.headers.get('content-type'), /^text\/plain/);
  assert.match(text.headers.get('content-security-policy'), /sandbox/);
  const html = await ann.get(`/api/mail/attachment?${ref}&index=1&view=true`);
  assert.deepEqual(['content-type', 'x-content-type-options'].map((name) => html.headers.get(name)), ['text/plain; charset=utf-8', 'nosniff'], 'HTML is read as text, never opened as a page');
  assert.match(html.headers.get('content-security-policy'), /default-src 'none'; sandbox/);
  const pdf = await ann.get(`/api/mail/attachment?${ref}&index=3&view=true`);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf', 'read by the page’s own viewer (pdf.js)');
  assert.match(pdf.headers.get('content-security-policy'), /sandbox/, 'opened on its own, the browser’s viewer stays off');
  const sheet = await ann.get(`/api/mail/attachment?${ref}&index=6&view=true`);
  assert.match(sheet.headers.get('content-type'), /spreadsheetml\.sheet$/);
  assert.match(sheet.headers.get('content-disposition'), /^attachment/, 'read by the page, never opened by the browser');
  const refusal = await ann.get(`/api/mail/attachment?${ref}&index=7&view=true`);
  assert.deepEqual([refusal.status, refusal.body.error], [422, 'This file is damaged and cannot be previewed. Download it to open it.']);
  assert.equal((await ann.get(`/api/mail/attachment?${ref}&index=7`)).status, 200, 'it can still be downloaded');
  const frame = await ann.get('/api/preview/frame');
  assert.match(frame.headers.get('content-security-policy'), /default-src 'none'.*img-src data:;.*sandbox allow-same-origin/);
  assert.doesNotMatch(frame.headers.get('content-security-policy'), /script|https?:/);
  for (const index of [2, 4, 8]) {
    const refused = await ann.get(`/api/mail/attachment?${ref}&index=${index}&view=true`);
    assert.match(refused.headers.get('content-disposition'), /^attachment/);
    assert.equal(refused.headers.get('content-type'), 'application/octet-stream');
  }
  const all = await ann.get(`/api/mail/attachments?${ref}`);
  assert.equal(all.headers.get('content-type'), 'application/zip');
  assert.match(all.headers.get('content-disposition'), /Files%20-%20attachments\.zip/);
  assert.equal(all.body.subarray(0, 2).toString(), 'PK');
});

test('several conversations are forwarded in one mail, every mail in them as it came, without Bcc', async () => {
  const thai = 'สวัสดีค่ะ 8-bit';
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Forward one', text: thai, messageId: '<fwd1@client.test>', attachments: [{ filename: 'data.bin', content: Buffer.from([0, 1, 2, 255]) }] }, { hoursAgo: 3 });
  await deliver(mail, ANN, 'Sent', { from: ANN, to: KIM, subject: 'Re: Forward one', text: 'Answer', inReplyTo: '<fwd1@client.test>', messageId: '<fwd1-r@team.test>', headers: { Bcc: 'boss@hidden.test' } }, { hoursAgo: 2, flags: ['\\Seen'] });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Forward two', text: 'second', messageId: '<fwd2@client.test>' }, { hoursAgo: 1 });
  const [two, one] = [await ann.until('new', 'Forward two'), await ann.until('responded', 'Forward one')];
  const { items } = (await ann.request('POST', '/api/conversations/mails', { ids: [one.id, two.id] })).body;
  assert.deepEqual(items.map((m) => m.subject), ['Forward one', 'Re: Forward one', 'Forward two']);
  assert.ok(items.every((m) => m.size > 0) && items[0].from.name === 'Kim Lee');
  assert.equal((await bob.request('POST', '/api/conversations/mails', { ids: [one.id, two.id] })).status, 404, 'never another account’s mail');

  const gone = await ann.send({ mode: 'new', to: BOB, subject: 'Fwd', html: '<p>See these</p>', mails: JSON.stringify([...items, { ...items[0], uid: 99999, subject: 'Lost' }]) });
  assert.equal(gone.status, 409, 'nothing is sent with a mail missing');
  assert.match(gone.body.error, /^“Lost” is no longer/);
  assert.equal((await ann.send({ mode: 'new', to: BOB, subject: 'Fwd', html: '<p>See these</p>', mails: JSON.stringify(items) }, [{ name: 'own.txt', type: 'text/plain', content: 'mine' }])).status, 200);

  const got = await bob.until('new', 'Fwd');
  assert.equal(got.hasAttachments, true);
  const m = (await bob.get(`/api/conversations/${got.id}`)).body.messages.at(-1);
  const ref = `folder=${m.folder}&uid=${m.uid}`;
  const { attachments } = (await bob.get(`/api/mail?${ref}`)).body;
  assert.deepEqual(attachments.map((a) => a.name), ['own.txt', 'Forward one.eml', 'Re Forward one.eml', 'Forward two.eml']);
  const file = async (index) => (await bob.get(`/api/mail/attachment?${ref}&index=${index}`)).body;
  const first = await simpleParser(await file(1));
  assert.equal(first.text.trim(), thai);
  assert.equal(first.messageId, '<fwd1@client.test>');
  assert.deepEqual([...first.attachments[0].content], [0, 1, 2, 255]);
  const answer = (await file(2)).toString();
  assert.match(answer, /Answer/);
  assert.doesNotMatch(answer, /hidden\.test/, 'the Bcc of the copy in Sent stays with the agent');

  // Forwarded on by the usual Forward, the mails in it stay files.
  assert.equal((await bob.send({ mode: 'forward', to: ANN, subject: 'On again', html: '<p>x</p>', folder: m.folder, uid: m.uid })).status, 200);
  const on = await ann.until('new', 'On again');
  const last = (await ann.get(`/api/conversations/${on.id}`)).body.messages.at(-1);
  assert.equal((await ann.get(`/api/mail?folder=${last.folder}&uid=${last.uid}`)).body.attachments.length, 4);
});

test('the quoted original can be seen, edited into the message, or left out', async () => {
  const c = await ann.find('new', 'Files');
  const m = (await ann.get(`/api/conversations/${c.id}`)).body.messages[0];
  const quote = (await ann.get(`/api/mail/quote?folder=${m.folder}&uid=${m.uid}&mode=reply`)).body.html;
  assert.match(quote, /<blockquote>/);
  assert.doesNotMatch(quote, /style=/);
  await ann.send({ mode: 'reply', folder: m.folder, uid: m.uid, to: KIM, subject: 'Re: Files', html: '<p>Got them</p>', quote: false });
  const raw = await received(KIM);
  assert.match(raw, /Got them/);
  assert.doesNotMatch(raw, /wrote:/);
});

test('agents cannot reach each other’s mail', async () => {
  const c = await bob.find('new', 'For Bob');
  assert.equal((await ann.get(`/api/conversations/${c.id}`)).status, 404);
  assert.equal((await ann.request('POST', `/api/conversations/${c.id}/move`, { to: 'done', lastId: c.lastId })).status, 404);
  assert.equal((await ann.get('/api/search?q=secret')).body.items.length, 0);
  assert.equal((await ann.get('/api/mail?folder=Drafts&uid=1')).status, 404);
  assert.ok(await bob.find('new', 'For Bob'));
});

test('groups: the team defaults, then every conversation with a domain or an address, found by itself', async () => {
  const defaults = (await ann.get('/api/groups')).body.items;
  assert.deepEqual(defaults.map((g) => [g.name, g.members]), [['@abc.test', ['@abc.test']], ['@other.test', ['@other.test']]]);
  const abc = defaults[0];
  await deliver(mail, ANN, 'INBOX', { from: 'alice@abc.test', to: ANN, subject: 'Alice asks', text: 'x' });
  await deliver(mail, ANN, 'INBOX', { from: 'bob@sales.abc.test', to: ANN, subject: 'Bob asks', text: 'x' });
  await deliver(mail, ANN, 'INBOX', { from: 'john@smith.test', to: ANN, subject: 'John asks', text: 'x' });
  await ann.until('new', 'John asks');
  const inGroup = async (id) => (await ann.get(`/api/conversations?group=${id}`)).body;
  const listed = await inGroup(abc.id);
  assert.deepEqual(listed.items.map((c) => c.subject).sort(), ['Alice asks', 'Bob asks'], 'the domain and its subdomains');
  assert.deepEqual(listed.groupCounts[abc.id], { all: 2, waiting: 2 });

  // One more address, a new name: the list follows at once.
  const changed = await ann.request('PATCH', `/api/groups/${abc.id}`, { name: 'ABC Company', members: ['@abc.test', 'John@Smith.test'] });
  assert.deepEqual(changed.body, { id: abc.id, name: 'ABC Company', color: 'gray', members: ['@abc.test', 'john@smith.test'], keywords: [], match: 'both', filter: { awaiting: false, answered: false } });
  assert.deepEqual((await inGroup(abc.id)).items.map((c) => c.subject).sort(), ['Alice asks', 'Bob asks', 'John asks']);
  assert.deepEqual((await ann.request('PATCH', `/api/groups/${abc.id}`, { name: 'ABC' })).body.members, ['@abc.test', 'john@smith.test'], 'a rename keeps the members');
  // The group's own filter: nobody has been answered yet, so Responded shows nothing and the categories stay the same.
  const before = (await inGroup(abc.id)).counts;
  assert.deepEqual((await ann.request('PATCH', `/api/groups/${abc.id}`, { filter: { answered: true } })).body.filter, { awaiting: false, answered: true });
  assert.deepEqual((await inGroup(abc.id)).items, []);
  assert.deepEqual((await inGroup(abc.id)).counts, before);
  await ann.request('PATCH', `/api/groups/${abc.id}`, { filter: { awaiting: true } });
  assert.equal((await inGroup(abc.id)).items.length, 3);
  assert.equal((await ann.request('PATCH', `/api/groups/${abc.id}`, { filter: { awaiting: 'yes' } })).status, 400);
  await ann.request('PATCH', `/api/groups/${abc.id}`, { filter: {} });

  assert.match((await ann.request('POST', '/api/groups', { name: 'Us', members: ['@team.test'] })).body.error, /team’s own/);
  assert.match((await ann.request('POST', '/api/groups', { name: 'Bad', members: ['abc'] })).body.error, /not a domain/);
  assert.equal((await ann.request('POST', '/api/groups', { name: 'abc', members: [] })).status, 409);
  const made = await ann.request('POST', '/api/groups', { name: 'Smith', members: ['smith.test'] });
  assert.deepEqual(made.body.members, ['@smith.test']);
  // Long lists: up to 1,000, also when the addresses are long.
  const staff = (n) => Array.from({ length: n }, (_, i) => `person-with-a-rather-long-name-${String(i).padStart(4, '0')}@a-client-with-a-long-name.test`);
  const long = await ann.request('PATCH', `/api/groups/${made.body.id}`, { members: staff(1000) });
  assert.deepEqual(long.body.members, staff(1000));
  const over = await ann.request('PATCH', `/api/groups/${made.body.id}`, { members: staff(1001) });
  assert.deepEqual([over.status, over.body.error], [400, 'A group can have up to 1,000 domains and addresses.']);

  // Bob has his own groups (the same defaults) and cannot reach Ann's.
  assert.deepEqual((await bob.get('/api/groups')).body.items.map((g) => g.name), ['@abc.test', '@other.test']);
  assert.equal((await bob.request('PATCH', `/api/groups/${abc.id}`, { name: 'Mine' })).status, 404);
  assert.equal((await bob.get(`/api/conversations?group=${abc.id}`)).status, 404);
  assert.equal((await ann.request('DELETE', `/api/groups/${made.body.id}`)).status, 200);
  assert.equal((await ann.get(`/api/conversations?group=${made.body.id}`)).status, 404);
});

test('keywords of a group: in the subject, the mail text and file names, in old and new mail; with addresses both or either', async () => {
  const put = (n, o) => deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, text: 'x', messageId: `<kw${n}@client.test>`, ...o }, { hoursAgo: 3 });
  await put(1, { subject: 'KW in text', html: '<p>Where is my <b>pay stub</b>?</p>', text: undefined });
  await put(2, { subject: 'KW part of a word', text: 'the paystub and pay stubs' });
  await put(3, { subject: 'KW PAY  STUB' });
  await put(4, { subject: 'KW file', attachments: [{ filename: 'May_Pay-Stub.pdf', content: 'x' }] });
  await put(5, { subject: 'KW Thai', text: 'ขอใบแจ้งหนี้ด้วยค่ะ', attachments: [{ filename: 'สลิปเงินเดือน พ.ค.pdf', content: 'x' }] });
  await put(6, { from: 'lee@else.test', subject: 'KW someone else', text: 'my pay stub' });
  await ann.request('POST', '/api/sync');
  const made = (await ann.request('POST', '/api/groups', { name: 'Slips', keywords: [' Pay   Stub ', 'pay stub'] })).body;
  assert.deepEqual([made.keywords, made.match], [['Pay Stub'], 'both'], 'each once');
  const settled = async (want, message) => {
    let subjects;
    for (let i = 0; i < 60; i += 1) {
      const { body } = await ann.get(`/api/conversations?group=${made.id}`);
      subjects = body.items.map((c) => c.subject.replace(/^KW /, '')).sort();
      if (!body.keywordsPending && String(subjects) === String(want)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.deepEqual(subjects, want, message);
  };
  await settled(['PAY  STUB', 'file', 'in text', 'someone else'], 'old mail');
  await put(7, { subject: 'KW later', html: '<p>my <b>PAY</b> STUB please</p>', text: undefined });
  await ann.request('POST', '/api/sync');
  await settled(['PAY  STUB', 'file', 'in text', 'later', 'someone else'], 'mail that arrives later');
  const { items } = (await ann.get(`/api/conversations?group=${made.id}`)).body;
  assert.deepEqual((await ann.get(`/api/conversations/${items[0].id}`)).body.keywords, ['Pay Stub'], 'for the reading pane');
  await ann.request('PATCH', `/api/groups/${made.id}`, { members: ['lee@else.test'] });
  await settled(['someone else'], 'both');
  await ann.request('PATCH', `/api/groups/${made.id}`, { match: 'either' });
  await settled(['PAY  STUB', 'file', 'in text', 'later', 'someone else'], 'either');
  await ann.request('PATCH', `/api/groups/${made.id}`, { members: [], keywords: ['ใบแจ้งหนี้'] });
  await settled(['Thai'], 'Thai in the text');
  await ann.request('PATCH', `/api/groups/${made.id}`, { keywords: ['เงินเดือน'] });
  await settled(['Thai'], 'Thai in a file name');
  // As Outlook writes it: the name in encoded words, in TIS-620.
  const word = `=?TIS-620?B?${Buffer.from([...'ใบลาออก'].map((c) => c.charCodeAt(0) - 0x0e01 + 0xa1)).toString('base64')}?=.pdf`;
  await put(8, { raw: `From: ${KIM}\r\nTo: ${ANN}\r\nSubject: KW Outlook\r\nMessage-ID: <kw8@client.test>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nx\r\n--b\r\nContent-Type: application/pdf; name="${word}"\r\nContent-Disposition: attachment; filename="${word}"\r\nContent-Transfer-Encoding: base64\r\n\r\nQUFB\r\n--b--\r\n` });
  await ann.request('POST', '/api/sync');
  await ann.request('PATCH', `/api/groups/${made.id}`, { keywords: ['ลาออก'] });
  await settled(['Outlook'], 'an encoded Thai file name');
  assert.match((await ann.request('PATCH', `/api/groups/${made.id}`, { keywords: ['a'] })).body.error, /cannot be a keyword/);
  assert.equal((await ann.request('PATCH', `/api/groups/${made.id}`, { keywords: Array.from({ length: 51 }, (_, i) => `word${i}`) })).status, 400);
  assert.deepEqual((await bob.get('/api/groups')).body.items.flatMap((g) => g.keywords), [], 'per account');
  await ann.request('DELETE', `/api/groups/${made.id}`);
  const { items: all } = (await ann.get('/api/conversations?category=all')).body;
  await ann.request('POST', '/api/mail/move', { to: 'trash', ids: all.filter((c) => c.subject.startsWith('KW')).map((c) => c.id) }); // the next tests count the lists
});

test('tags: create, apply, list by tag, rename, delete; private to each agent', async () => {
  const inAny = async (subject) => {
    for (const category of ['new', 'waiting', 'responded', 'done', 'other']) { const hit = await ann.find(category, subject); if (hit) return [category, hit]; }
    throw new Error(`"${subject}" is in no category`);
  };
  const [category, conversation] = await inAny('Closed case');
  const created = await ann.request('POST', '/api/tags', { name: '  VIP   client ', color: 'purple' });
  assert.equal(created.status, 200);
  assert.equal(created.body.name, 'VIP client', 'spaces are tidied');
  assert.equal((await ann.request('POST', '/api/tags', { name: 'vip CLIENT', color: 'red' })).status, 409);
  assert.equal((await ann.request('POST', '/api/tags', { name: ' ', color: 'red' })).status, 400);
  assert.equal((await ann.request('POST', '/api/tags', { name: 'x', color: 'neon' })).status, 400);

  const tagged = await ann.request('PUT', `/api/conversations/${conversation.id}/tags`, { tags: [created.body.id] });
  assert.deepEqual(tagged.body.tags, [created.body.id]);
  const list = (await ann.get(`/api/conversations?tag=${created.body.id}`)).body;
  assert.deepEqual(list.items.map((c) => c.id), [conversation.id]);
  assert.equal(list.tagCounts[created.body.id], 1);
  assert.deepEqual((await ann.find(category, 'Closed case')).tags, [created.body.id], 'the category list shows tags too');
  assert.deepEqual((await ann.get(`/api/conversations/${conversation.id}`)).body.tags, [created.body.id]);
  assert.equal((await ann.get('/api/conversations')).status, 400);

  // Bob sees none of it and cannot touch it.
  assert.deepEqual((await bob.get('/api/tags')).body.items, []);
  assert.equal((await bob.request('PATCH', `/api/tags/${created.body.id}`, { name: 'Mine' })).status, 404);
  assert.equal((await bob.request('DELETE', `/api/tags/${created.body.id}`)).status, 404);
  assert.equal((await bob.request('PUT', `/api/conversations/${conversation.id}/tags`, { tags: [] })).status, 404);

  assert.equal((await ann.request('PATCH', `/api/tags/${created.body.id}`, { color: 'green' })).body.name, 'VIP client');
  assert.equal((await ann.request('DELETE', `/api/tags/${created.body.id}`)).status, 200);
  assert.deepEqual((await ann.get(`/api/conversations/${conversation.id}`)).body.tags, []);
  assert.deepEqual((await ann.get('/api/tags')).body.items, []);
});

test('Fetch reads the mail server at once and says when', async () => {
  const before = Date.now();
  const { status, body } = await ann.request('POST', '/api/sync');
  assert.equal(status, 200);
  assert.ok(body.lastSync >= before);
  assert.equal((await ann.get('/api/session')).body.lastSync, body.lastSync);
});

test('how often mail is fetched is chosen per account: only the offered intervals', async () => {
  const saved = await ann.request('PUT', '/api/fetch-every', { seconds: 1800 });
  assert.deepEqual([saved.status, saved.body.seconds], [200, 1800]);
  assert.equal((await ann.get('/api/session')).body.pollSeconds, 1800);
  for (const seconds of [1, 90, 0]) assert.equal((await ann.request('PUT', '/api/fetch-every', { seconds })).status, 400);
  assert.equal((await ann.get('/api/session')).body.pollSeconds, 1800);
});

test('search finds old mail and links it to its conversation', async () => {
  const { items } = (await ann.get('/api/search?q=Old%20question')).body;
  assert.equal(items.length, 1);
  assert.equal(items[0].conversationId, (await ann.find('done', 'Old question')).id);
});

test('hostile HTML is neutralised and remote images wait for permission', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Hostile', html: '<p onclick="x()">Hi<script>alert(1)</script><img src="https://t.test/p.gif" alt="Logo" width="40" onerror="x()"><a href="javascript:x()">a</a><iframe src="//e"></iframe><form><input></form></p>' });
  const c = await ann.until('new', 'Hostile');
  const m = (await ann.get(`/api/conversations/${c.id}`)).body.messages[0];
  const ref = `folder=${m.folder}&uid=${m.uid}`;
  assert.equal((await ann.get(`/api/mail?${ref}`)).body.hasBlockedImages, true);
  const blocked = await ann.get(`/api/mail/body?${ref}`);
  assert.doesNotMatch(blocked.body.toString(), /script|onclick|onerror|javascript|iframe|<form|<input|t\.test/i);
  assert.match(blocked.body.toString(), /<img width="40" aria-label="Logo"/);
  assert.match(blocked.headers.get('content-security-policy'), /default-src 'none'.*img-src data:;.*sandbox allow-same-origin allow-popups/);
  assert.match((await ann.get(`/api/mail/body?${ref}&images=true`)).body.toString(), /t\.test\/p\.gif/);
});

test('deleting a mail elsewhere removes it here', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Remove me', text: 'x' });
  await ann.until('new', 'Remove me');
  await withImap(ANN, 'INBOX', (client) => client.messageDelete({ subject: 'Remove me' }));
  for (let i = 0; i < 60 && (await ann.find('new', 'Remove me')); i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await ann.find('new', 'Remove me'), undefined);
});

test('live updates announce new mail', async () => {
  const stream = await fetch(`${server.url}/api/events`, { headers: { cookie: ann.cookie } });
  const reader = stream.body.getReader();
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Live', text: 'x' });
  let seen = '';
  while (!seen.includes('event: change')) { const { value, done } = await reader.read(); if (done) break; seen += Buffer.from(value); }
  assert.match(seen, /event: change/);
  await reader.cancel();
});

test('signing out ends the session; repeated guesses are stopped', async () => {
  await bob.request('DELETE', '/api/session');
  assert.equal((await bob.get('/api/session')).status, 401);
  // Remember me belongs to the desktop app: a shared server never keeps a password.
  assert.deepEqual((await bob.get('/api/remember')).body, { available: false });
  assert.equal((await bob.request('POST', '/api/session/resume')).status, 404);
  assert.equal((await bob.get('/api/session')).status, 401);
  const guesser = new Agent(server.url);
  const codes = await Promise.all(Array.from({ length: 12 }, () => guesser.signIn(BOB, 'guess').then((r) => r.status)));
  assert.equal(codes.filter((c) => c === 401).length, 8);
  assert.equal(codes.filter((c) => c === 429).length, 4);
});

async function withImap(user, folder, work) {
  const { ImapFlow } = await import('imapflow');
  const client = new ImapFlow({ host: '127.0.0.1', port: mail.imap, secure: false, doSTARTTLS: false, auth: { user, pass: PASSWORD }, logger: false });
  await client.connect();
  const lock = await client.getMailboxLock(folder);
  try { return await work(client); } finally { lock.release(); await client.logout(); }
}
const received = (user) => withImap(user, 'INBOX', async (client) => (await client.fetchOne('*', { source: true })).source.toString());
