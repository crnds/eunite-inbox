import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanKeyword, readKeywords, keywordPattern, isIn, placesOf, KEYWORD_MAX } from '../../public/js/keywords.js';

const found = (keyword, text, options) => isIn(keywordPattern([keyword], options), text);

test('a typed phrase is one keyword; a pasted list gives several, each once', () => {
  assert.deepEqual(readKeywords('  pay   stub '), { keywords: ['pay stub'], wrong: [] });
  assert.deepEqual(readKeywords('invoice, PTO; pay stub\r\nInvoice\n\n"W-2"'), { keywords: ['invoice', 'PTO', 'pay stub', 'W-2'], wrong: [] });
  assert.deepEqual(readKeywords(`a, --, ${'x'.repeat(KEYWORD_MAX + 1)}, ok`), { keywords: ['ok'], wrong: ['a', '--', 'x'.repeat(KEYWORD_MAX + 1)] });
  assert.deepEqual(readKeywords(' '), { keywords: [], wrong: [] });
});

test('whole words only, in upper or lower case', () => {
  assert.ok(found('pay', 'Please PAY today.'));
  assert.ok(found('pay', '(pay)') && found('pay', 'pay-day') && found('pay', 'pay'));
  assert.ok(!found('pay', 'payroll') && !found('pay', 'repay') && !found('pay', 'pay2'));
  assert.ok(!found('hr', 'three'));
  assert.ok(found('café', 'CAFÉ') && !found('caf', 'café'), 'accented letters are letters');
  assert.ok(found('c++', 'in C++ and') && found('w-2', 'Form W-2,') && found('$100', 'pay $100 now'), 'signs are taken as they are');
  assert.ok(found("don't", 'don’t'), 'either apostrophe');
});

test('a phrase is found over line ends and several spaces, not with other words between', () => {
  assert.ok(found('pay stub', 'my pay\n  stub') && found('pay stub', 'Pay\u00a0Stub'));
  assert.ok(!found('pay stub', 'pay the stub') && !found('pay stub', 'pay stubs') && !found('pay stub', 'pay_stub'));
});

test('Thai has no spaces between words: found anywhere, and next to Latin words', () => {
  assert.ok(found('ใบแจ้งหนี้', 'ขอใบแจ้งหนี้ด้วยค่ะ'));
  assert.ok(found('invoice', 'ส่งinvoiceให้ด้วย'), 'a Latin word between Thai letters stands alone');
  assert.ok(!found('invoice', 'ส่งinvoicesให้'));
  assert.ok(found('ใบ invoice', 'ขอใบ invoice'));
});

test('Thai in every spelling that looks the same', () => {
  assert.ok(found('เงินเดือน', 'สลิปเงิน\u200bเดือน'), 'an unseen space between words, as from Word');
  assert.ok(found('เงิน\u200bเดือน', 'เงินเดือน'), 'or in the keyword');
  assert.ok(found('คำสั่ง', 'ค\u0e4d\u0e32สั่ง') && found('ค\u0e4d\u0e32สั่ง', 'คำสั่ง'), 'ำ in two parts');
  for (const spelling of ['น\u0e49\u0e33', 'น\u0e33\u0e49', 'น\u0e4d\u0e49\u0e32', 'น\u0e49\u0e4d\u0e32']) {
    assert.ok(found('ค่าน้ำประปา', `ค่า${spelling}ประปา`), JSON.stringify(spelling));
    assert.equal(cleanKeyword(spelling), 'น้ำ');
  }
  assert.ok(found('แจ้ง', 'เเจ้ง') && found('เเจ้ง', 'แจ้ง'), 'แ as two เ');
  assert.ok(found('ที่ปรึกษา', 'ท\u0e48\u0e35ปรึกษา'), 'the tone mark typed before the vowel');
  assert.ok(found('ปี 2569', 'ปี ๒๕๖๙') && found('๒๕๖๙', 'พ.ศ. 2569') && !found('256', '๒๕๖๙ x 2569'), 'Thai digits');
  assert.deepEqual(placesOf(keywordPattern(['น้ำ']), 'ค่าน\u0e4d\u0e49\u0e32ค่ะ'), [[3, 7]], 'marked where it stands in the mail');
});

test('a Thai keyword is never cut out of a syllable', () => {
  assert.ok(!found('ที', 'ที่นี่') && !found('บาน', 'บานี') && !found('กา', 'เกาหลี') && !found('จน', 'จนำ'));
  assert.ok(found('ที', 'ทีมงาน') && found('ที่', 'ที่นี่') && found('กา', 'การเงิน'), 'a longer word is not told apart: Thai shows no word ends');
  assert.ok(found('เดือน', 'เงินเดือน') && found('ใบลา', 'ส่งใบลาแล้ว'));
});

test('in file names _ - and . are spaces', () => {
  assert.ok(found('pay stub', 'Pay_Stub-May.pdf', { file: true }) && found('pay stub', 'pay.stub.pdf', { file: true }));
  assert.ok(found('invoice', 'INVOICE_2026.pdf', { file: true }) && !found('invoice', 'invoices.pdf', { file: true }));
  assert.ok(found('w-2', 'W_2 form.pdf', { file: true }) && found('pdf', 'x.pdf', { file: true }));
});

test('the places to mark: the longest keyword where several fit, none without keywords', () => {
  assert.deepEqual(placesOf(keywordPattern(['pay', 'pay stub']), 'Pay stub, pay'), [[0, 8], [10, 13]]);
  assert.equal(keywordPattern([]), null);
  assert.deepEqual(placesOf(null, 'x'), []);
});

test('texts that are cut off at the side keep their Thai marks: each such rule in app.css is in the list with room for them', () => {
  const css = readFileSync(new URL('../../public/css/app.css', import.meta.url), 'utf8');
  const room = /^:is\((.*)\) \{ padding-block: \.35em; margin-block: -\.35em; \}$/m.exec(css)[1];
  const cut = [...css.matchAll(/^([^{}@\n]+) \{[^}]*text-overflow: ellipsis/gm)].flatMap((m) => m[1].split(/, */));
  const own = ['.search input:placeholder-shown', '.drag-ghost']; // a field, with the line height of fields; padding of its own
  assert.ok(cut.length > 8);
  assert.deepEqual(cut.filter((selector) => !own.includes(selector) && !room.includes(selector)), []);
});
