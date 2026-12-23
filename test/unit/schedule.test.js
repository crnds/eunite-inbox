import test from 'node:test';
import assert from 'node:assert/strict';
import { markerOf } from '../../src/mail/schedule.js';
import { buildMail } from '../../src/mail/send.js';

const draft = { mode: 'new', to: 'kim@client.test', subject: 'x', text: 'Hello', files: [] };
const ann = { address: 'ann@team.test' };

test('a mail is told apart by its boundary, whatever happens to its Message-ID and Date', async () => {
  const [one, two] = [await buildMail(ann, draft), await buildMail(ann, draft)];
  assert.ok(markerOf(one.copy));
  assert.notEqual(markerOf(one.copy), markerOf(two.copy), 'the same text scheduled twice is two mails');
  const changed = one.copy.toString('latin1').replace(/^(Message-ID|Date): .*$/gim, '$1: other');
  assert.equal(markerOf(Buffer.from(changed, 'latin1')), markerOf(one.copy));
});

test('the boundary is read from the mail’s own header only: folded, quoted or not', () => {
  assert.equal(markerOf('Subject: a\r\nContent-Type: multipart/mixed;\r\n boundary="a b=1"; x=y\r\n\r\nbody'), 'a b=1');
  assert.equal(markerOf('content-type: multipart/mixed; boundary=abc\n\nbody'), 'abc');
  assert.equal(markerOf('Content-Type: text/plain\r\n\r\nContent-Type: multipart/mixed; boundary=inside'), null);
});
