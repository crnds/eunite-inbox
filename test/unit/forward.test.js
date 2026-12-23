import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutBcc, mailFileNames, mailList } from '../../src/mail/forward.js';

test('Bcc is taken out of a forwarded mail, folded lines too, and nothing else changes', () => {
  const head = 'From: a@x.test\r\nBcc: boss@x.test,\r\n hidden@x.test\r\nSubject: Hi\r\nbcc: again@x.test\r\n';
  const body = Buffer.concat([Buffer.from('\r\nBcc: in the text stays\r\n'), Buffer.from([0xe0, 0xb8, 0x81, 0xff])]);
  assert.deepEqual(withoutBcc(Buffer.concat([Buffer.from(head), body])), Buffer.concat([Buffer.from('From: a@x.test\r\nSubject: Hi\r\n'), body]));
  const plain = Buffer.from('Subject: x\n\nBcc: y');
  assert.deepEqual(withoutBcc(plain), plain);
  assert.equal(withoutBcc(Buffer.from('Subject: x\r\nBcc: a@x.test\r\n\r\nHello')).toString(), 'Subject: x\r\n\r\nHello', 'Bcc last: the blank line stays');
  assert.equal(withoutBcc(Buffer.from('Bcc: a@x.test\r\nSubject: x\r\n\r\n')).toString(), 'Subject: x\r\n\r\n');
});

test('file names come from the subjects, safe on Windows and never twice the same', () => {
  assert.deepEqual(mailFileNames(['Payslip', 'payslip', 'Re: a/b?', '', undefined, 'สลิปเงินเดือน', 'End...']),
    ['Payslip.eml', 'payslip (2).eml', 'Re a b.eml', 'mail.eml', 'mail (2).eml', 'สลิปเงินเดือน.eml', 'End.eml']);
});

test('the list of mails is read from JSON or a list, without what is not a mail', () => {
  const m = { folder: 'INBOX', uid: 4, subject: 'S', from: { name: 'Kim', address: 'k@x.test' }, date: 5, size: 6 };
  assert.deepEqual(mailList(JSON.stringify([m])), [m]);
  assert.deepEqual(mailList([{ ...m, extra: 1 }, null, { folder: 'INBOX' }, { folder: 'INBOX', uid: -1 }, { folder: 1, uid: 1 }]), [m]);
  for (const bad of ['{', 'null', undefined, {}]) assert.deepEqual(mailList(bad), []);
});
