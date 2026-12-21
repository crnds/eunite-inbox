import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { cleanSignature, isEmptySignature, signatureParts } from '../../src/mail/signature.js';
import { buildMail } from '../../src/mail/send.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('a signature keeps formatting, links and pasted images, nothing else', () => {
  const clean = cleanSignature(`<p onclick="x()"><b>Ann</b> <font color="#533afd">Support</font><script>x()</script></p>
    <a href="https://eunite.com">eunite.com</a><a href="javascript:x()">bad</a>
    <img src="${PNG}" width="120" onerror="x()"><img src="https://tracker.test/p.gif"><img src="file:///C:/logo.png">
    <span style="color:red">red</span><iframe src="https://e.test"></iframe>`);
  assert.doesNotMatch(clean, /script|onclick|onerror|javascript|tracker|file:|iframe|style=/i);
  assert.match(clean, /<b>Ann<\/b>/);
  assert.match(clean, /<font color="#533afd">Support<\/font>/);
  assert.match(clean, /<a href="https:\/\/eunite.com">/);
  assert.equal(clean.match(/<img /g).length, 1, 'only the pasted image');
  assert.match(clean, /width="120"/);
});

test('an empty editor is no signature', () => {
  assert.equal(isEmptySignature('<div><br></div>'), true);
  assert.equal(isEmptySignature(`<img src="${PNG}">`), false);
  assert.equal(isEmptySignature('<p>Ann</p>'), false);
});

test('signature images go out as inline attachments, text has no image', () => {
  const parts = signatureParts(`<p><b>Ann Lee</b><br>Support</p><img src="${PNG}" width="120">`, 'team.com');
  assert.match(parts.html, /<img src="cid:signature-1-[^"]+@team.com" width="120">/);
  assert.equal(parts.attachments.length, 1);
  assert.equal(parts.attachments[0].contentType, 'image/png');
  assert.equal(parts.text, 'Ann Lee\nSupport');
});

test('the signature sits below the message and above the forwarded mail', async () => {
  const original = { subject: 'Broken export', from: { text: 'kim@client.com' }, to: { text: 'ann@team.com' }, date: new Date(0), text: 'It is broken.', html: '<p>It is broken.</p>', attachments: [], messageId: '<o@client.com>' };
  const signature = `<p>Ann Lee</p><img src="${PNG}">`;
  const { raw } = await buildMail({ address: 'ann@team.com', senderName: 'Ann' }, { mode: 'forward', to: 'bob@team.com', subject: 'Fwd: Broken export', text: 'Can you look?', files: [], signature }, original);
  const mail = await simpleParser(raw);
  assert.ok(mail.text.indexOf('Can you look?') < mail.text.indexOf('Ann Lee'));
  assert.ok(mail.text.indexOf('Ann Lee') < mail.text.indexOf('It is broken.'));
  assert.ok(mail.html.indexOf('Ann Lee') < mail.html.indexOf('It is broken.'));
  const logo = mail.attachments.find((a) => a.contentType === 'image/png');
  assert.equal(logo.contentDisposition, 'inline');
  assert.ok(mail.html.includes(`cid:${logo.cid}`) || mail.html.includes('data:image/png'), 'the image is shown inside the mail');

  const plain = await simpleParser((await buildMail({ address: 'ann@team.com' }, { mode: 'new', to: 'kim@client.com', subject: 'Hi', text: 'Hello', files: [], signature: '' }, null)).raw);
  assert.equal(plain.attachments.length, 0);
  assert.doesNotMatch(plain.html, /signature/);
});

test('a rich message goes out as HTML with its pictures inline, and a plain-text copy', async () => {
  const built = await buildMail({ address: 'ann@team.test', senderName: 'Ann' },
    { mode: 'new', to: 'kim@client.test', subject: 'Screenshot', html: `<p>See <b>this</b>:</p><ul><li>one</li></ul><img src="${PNG}" width="240">`, files: [], signature: '' }, null);
  const parsed = await simpleParser(built.raw);
  assert.match(parsed.text, /See this:/);
  assert.match(parsed.text, /one/);
  assert.match(parsed.html, /<b>this<\/b>/);
  assert.match(built.raw.toString(), /cid:image-1-/);
  assert.equal(parsed.attachments[0].filename, 'image-1.png');
  assert.equal(parsed.attachments[0].contentDisposition, 'inline');
});
