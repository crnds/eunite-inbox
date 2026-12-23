// A draft from the Drafts folder on the mail server comes back as it was written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { buildMail } from '../../src/mail/send.js';
import { openDraft } from '../../src/mail/saved-draft.js';

const ME = { address: 'ann@team.test', senderName: 'Ann' };
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const read = (raw) => simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
const original = await read([
  'From: Kim Lee <kim@client.test>', 'To: ann@team.test', 'Subject: Payslip', 'Message-ID: <two@client.test>', 'References: <one@client.test>', 'Date: Mon, 1 Dec 2025 10:00:00 +0000',
  'Content-Type: multipart/related; boundary=b', '', '--b', 'Content-Type: text/html', '', '<table style="color:#123456"><tr><td>Net pay</td></tr></table><img src="cid:logo@client">',
  '--b', 'Content-Type: image/png', 'Content-ID: <logo@client>', 'Content-Transfer-Encoding: base64', '', DOT, '--b--', ''].join('\r\n'));
const HTML = `<b>Hello</b> <span style="font-size:24pt">big</span><img src="data:image/png;base64,${DOT}">`;
const draft = (more) => ({ mode: 'reply', to: 'Kim Lee <kim@client.test>', cc: '', bcc: 'boss@team.test', subject: 'Re: Payslip', html: HTML, files: [{ name: 'pay.txt', type: 'text/plain', content: Buffer.from('100') }], incomplete: true, ...more });
const open = async (built) => { const parsed = await read(built.copy); return { parsed, saved: openDraft(parsed) }; };
const again = ({ parsed, saved }, more) => buildMail(ME, { ...draft(), mode: 'new', html: saved.html, saved, files: saved.files.map((f) => ({ ...f, content: parsed.attachments[f.index].content })), ...more }, null);

test('a reply comes back in its parts: the text with its picture, the files, Bcc, and the quoted mail apart', async () => {
  const { saved } = await open(await buildMail(ME, draft(), original));
  assert.deepEqual([saved.to, saved.cc, saved.bcc, saved.subject], ['Kim Lee <kim@client.test>', '', 'boss@team.test', 'Re: Payslip']);
  assert.equal(saved.html.replace(/\s*\/>/g, '>').replace(/ alt=""/, ''), HTML);
  assert.deepEqual(saved.files.map((f) => [f.name, f.type, f.size]), [['pay.txt', 'text/plain', 3]], 'the picture in the text is not listed as a file');
  assert.match(saved.quote.html, /Kim Lee.*wrote:.*<table style="color:#123456">/s);
  assert.deepEqual([saved.inReplyTo, saved.references], ['<two@client.test>', ['<one@client.test>', '<two@client.test>']]);
});

test('saved and opened again and again, nothing piles up; sent, it still answers the same mail', async () => {
  let at = await open(await buildMail(ME, draft(), original));
  const first = at.saved;
  for (let i = 0; i < 3; i += 1) at = await open(await again(at));
  assert.deepEqual([at.saved.html, at.saved.quote.html, at.saved.files, at.saved.references], [first.html, first.quote.html, first.files, first.references]);
  const sent = await again(at, { incomplete: false });
  const mail = await read(sent.raw);
  assert.equal(mail.inReplyTo, '<two@client.test>');
  assert.equal((mail.html.match(/wrote:/g) ?? []).length, 1);
  assert.match(mail.text, /Hello[\s\S]*Kim Lee[\s\S]*wrote:[\s\S]*Net pay/);
  assert.equal(mail.bcc, undefined, 'Bcc stays out of the mail');
  const without = await read((await again(at, { incomplete: false, quote: 'false' })).raw);
  assert.doesNotMatch(without.html, /wrote:|Net pay/, 'the quoted mail can still be left out');
});

test('a forward keeps the pictures of the forwarded mail', async () => {
  const at = await open(await buildMail(ME, draft({ mode: 'forward' }), original));
  assert.equal(at.saved.inReplyTo, null);
  assert.deepEqual(at.saved.quote.attachments.map((a) => a.cid), ['logo@client']);
  assert.match(at.saved.quote.editable, /data:image\/png/, 'also when it is taken into the message');
  const mail = await read((await again(at)).raw);
  assert.match(mail.html, /cid:logo@client/);
  assert.equal(mail.attachments.filter((a) => a.cid === 'logo@client').length, 1);
});

test('a draft may lack recipients or hold a half-typed one; a mail may not', async () => {
  const { parsed, saved } = await open(await buildMail(ME, draft({ to: 'kim@client.test, somch', cc: 'ฝ่ายบุคคล', bcc: '' }), original));
  assert.deepEqual([saved.to, saved.cc, saved.bcc], ['kim@client.test, somch', 'ฝ่ายบุคคล', '']);
  await assert.rejects(again({ parsed, saved }, { to: saved.to, incomplete: false }), /“somch” is not a valid email address/);
  const sent = await again({ parsed, saved }, { to: 'kim@client.test', cc: '', bcc: '', incomplete: false });
  assert.doesNotMatch(sent.copy.toString(), /X-Inbox-Unfinished/i);
  const empty = await open(await buildMail(ME, draft({ mode: 'new', to: '', bcc: '', subject: '', html: '', files: [] }), null));
  assert.deepEqual([empty.saved.to, empty.saved.subject, empty.saved.html.replace(/<\/?div>/g, ''), empty.saved.quote], ['', '', '', null]);
});

test('a draft written elsewhere opens too, and nothing in it can run', async () => {
  const outlook = openDraft(await read('To: "Lee, Kim" <kim@client.test>\r\nSubject: Hi\r\nContent-Type: text/html\r\n\r\n<html><body onload="x()"><p class="MsoNormal">Dear <b>Kim</b><script>x()</script></p></body></html>'));
  assert.deepEqual([outlook.to, outlook.html, outlook.quote], ['"Lee, Kim" <kim@client.test>', '<p>Dear <b>Kim</b></p>', null]);
  const plain = openDraft(await read('Subject: Hi\r\nContent-Type: text/plain\r\n\r\nOne <two>\r\nthree\r\n'));
  assert.equal(plain.html, '<div>One &lt;two&gt;<br />three</div>');
});
