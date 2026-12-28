// The changelog agents read in Settings → Version: every build has an entry, in both languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHANGELOG } from '../../public/js/changelog.js';

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const number = (v) => v.split('.').reduce((sum, part) => sum * 1000 + Number(part), 0);

test('the version in package.json has its entry, at the top', () => {
  assert.equal(CHANGELOG[0].version, version, 'write what changed at the top of public/js/changelog.js');
});

test('newest first, each version once, with a real date', () => {
  CHANGELOG.forEach(({ version: v, date }, i) => {
    assert.match(v, /^\d+\.\d+\.\d+$/);
    assert.equal(new Date(`${date}T00:00Z`).toISOString().slice(0, 10), date, v);
    const before = CHANGELOG[i + 1];
    if (before) assert.ok(number(v) > number(before.version) && date >= before.date, `${v} comes after ${before.version}`);
  });
});

test('every change is there in English and in Thai', () => {
  for (const { version: v, changes } of CHANGELOG) {
    assert.ok(changes.length > 0, v);
    for (const [english, thai, ...more] of changes) {
      assert.ok(english && !/[\u0e00-\u0e7f]/.test(english) && /[\u0e00-\u0e7f]/.test(thai) && !more.length, `${v}: ${english}`);
    }
  }
});
