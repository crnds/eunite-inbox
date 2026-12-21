import test from 'node:test';
import assert from 'node:assert/strict';
import { excerpt } from '../../src/mail/excerpt.js';

test('an excerpt shows the text around the first word searched for, without quoted mail', () => {
  const long = `${'Hello team, '.repeat(20)}the payroll export is missing two employees. ${'Thanks again. '.repeat(20)}`;
  const piece = excerpt(long, ['payroll'], 80);
  assert.match(piece, /^…/);
  assert.match(piece, /…$/);
  assert.ok(piece.includes('payroll export'));
  assert.ok(piece.length <= 84);
  assert.equal(excerpt('Short note.', ['x']), 'Short note.', 'no word found: the start');
  assert.equal(excerpt('New text\n> old quoted payroll\nmore', ['more']), 'New text more', 'quoted lines are left out');
  assert.equal(excerpt('Reply here\n\nOn Mon, 1 Dec 2026 Kim wrote:\nold text', ['reply']), 'Reply here', 'and the mail it answers');
  assert.ok(excerpt('ok\n> ยังไม่ได้ครับ', ['ยังไม่ได้']).includes('ยังไม่ได้'), 'unless the word is only there');
  assert.equal(excerpt('ระบบ PMS เข้าไม่ได้', ['pms']), 'ระบบ PMS เข้าไม่ได้', 'any case, Thai too');
  assert.equal(excerpt('', ['a']), '');
});
