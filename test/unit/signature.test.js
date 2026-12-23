import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { cleanMessage, cleanSignature, isEmptySignature, signatureParts } from '../../src/mail/signature.js';
import { buildMail } from '../../src/mail/send.js';
import { TEXT_SIZES } from '../../src/mail/text-sizes.js';
import { TEXT_COLORS } from '../../src/mail/text-colors.js';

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

const reply = (over = {}) => ({ mode: 'reply', to: 'kim@client.com', subject: 'Re: Broken export', files: [], ...over });
const original = { subject: 'Broken export', from: { text: 'kim@client.com' }, to: { text: 'ann@team.com' }, date: new Date(0), text: 'It is broken.', html: '<p>It is broken.</p>', attachments: [], messageId: '<o@client.com>', references: ['<r0@client.com>'] };
const sender = { address: 'ann@team.com', senderName: 'Ann' };

for (const quote of ['true', 'false', undefined]) {
  test(`a reply carries the signature below the message${quote === 'false' ? '' : ' and above the quoted mail'} (quote ${quote})`, async () => {
    const { raw } = await buildMail(sender, reply({ html: '<p>Fixed now.</p>', quote, signature: `<p>Ann Lee</p><img src="${PNG}">` }), original);
    const mail = await simpleParser(raw);
    assert.equal(mail.inReplyTo, '<o@client.com>');
    for (const body of [mail.text, mail.html]) {
      assert.ok(body.indexOf('Fixed now.') >= 0 && body.indexOf('Fixed now.') < body.indexOf('Ann Lee'));
      if (quote !== 'false') assert.ok(body.indexOf('Ann Lee') < body.indexOf('It is broken.'));
      else assert.doesNotMatch(body, /It is broken/);
    }
    assert.equal(mail.attachments.filter((a) => a.contentType === 'image/png' && a.contentDisposition === 'inline').length, 1);
  });
}

test('a reply with pictures in the message and in the signature keeps every picture, with its own cid', async () => {
  const { raw } = await buildMail(sender, reply({ html: `<p>Look</p><img src="${PNG}">`, signature: `<p>Ann</p><img src="${PNG}">` }), original);
  const mail = await simpleParser(raw);
  const images = mail.attachments.filter((a) => a.contentType === 'image/png');
  assert.equal(images.length, 2);
  assert.notEqual(images[0].cid, images[1].cid);
  const source = raw.toString().replace(/=\r?\n/g, '');
  for (const image of images) assert.ok(source.includes(`cid:${image.cid}`), 'the HTML points at it');
});

test('a Thai signature and a very long thread do not lose the signature', async () => {
  const long = { ...original, text: 'ข้อความเดิม\n'.repeat(5000), html: `<p>${'ข้อความเดิม<br>'.repeat(5000)}</p>` };
  const { raw } = await buildMail(sender, reply({ text: 'ตอบแล้ว', signature: '<p>อันนา ซัพพอร์ต</p>' }), long);
  const mail = await simpleParser(raw);
  assert.match(mail.text, /ตอบแล้ว\s+อันนา ซัพพอร์ต/);
  assert.ok(mail.html.indexOf('อันนา ซัพพอร์ต') < mail.html.indexOf('ข้อความเดิม'));
});

test('an empty or missing signature adds nothing to a reply', async () => {
  for (const signature of ['', undefined, '<div><br></div>']) {
    const mail = await simpleParser((await buildMail(sender, reply({ text: 'Done', signature }), original)).raw);
    assert.doesNotMatch(mail.html, /class="signature"/);
  }
});

test('a message keeps the seven text sizes and no other style; a signature keeps none', () => {
  const clean = cleanMessage('<span style="font-size: 18pt; color: red; background: url(https://t.test/a.png)">Big</span>');
  assert.equal(clean, '<span style="font-size:18pt">Big</span>');
  for (const size of TEXT_SIZES.sizes.map((n) => `${n}pt`)) assert.match(cleanMessage(`<font style="font-size:${size}">x</font>`), new RegExp(`font-size:${size}`));
  for (const size of ['7pt', '9pt', '14.5pt', '32pt', '48pt', '136pt', '18px', '2em', 'expression(x)']) assert.equal(cleanMessage(`<font style="font-size:${size}">x</font>`), '<font>x</font>', size);
  assert.doesNotMatch(cleanSignature('<span style="font-size:18pt">Ann</span>'), /style/);
});

test('a message keeps the palette’s backgrounds and no others; a signature keeps none', () => {
  const written = (color) => cleanMessage(`<span style="background-color: ${color}">x</span>`);
  for (const hex of Object.values(TEXT_COLORS.background)) {
    const rgb = `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
    for (const color of [hex, rgb]) assert.equal(written(color), `<span style="background-color:${color}">x</span>`);
  }
  for (const color of ['#ffffff', 'red', 'rgb(253, 224, 72)', 'rgba(253, 224, 71, .5)', '#fde04700', 'url(https://t.test/a.png)']) assert.equal(written(color), '<span>x</span>', color);
  assert.equal(cleanMessage('<span style="background: #fde047 url(https://t.test/a.png); color: #b3122f">x</span>'), '<span>x</span>');
  assert.doesNotMatch(cleanSignature('<span style="background-color:#fde047">Ann</span>'), /style/);
});

test('a message goes out with its text and background colours', async () => {
  const { raw } = await buildMail(sender, reply({ html: cleanMessage('<font color="#ffffff">white <span style="background-color: rgb(0, 82, 168);">on blue</span></font>') }), original);
  const { html } = await simpleParser(raw);
  assert.match(html, /<font color="#ffffff">white <span style="background-color:rgb\(0, 82, 168\)">on blue<\/span><\/font>/);
});

test('text sizes: seven, as in Zimbra, 14 the default', () => {
  assert.deepEqual(TEXT_SIZES, { sizes: [8, 10, 12, 14, 18, 24, 36], standard: 14 });
});

test('a message goes out at 14 pt, with the sizes the agent chose', async () => {
  const { raw } = await buildMail(sender, reply({ html: cleanMessage('Hello <span style="font-size: 24pt;">big</span>'), signature: '<p>Ann</p>' }), original);
  const { html } = await simpleParser(raw);
  assert.match(html, /<div class="mail-text" style="font-size:14pt">Hello <span style="font-size:24pt">big<\/span><\/div><br><div class="signature">/);
});
