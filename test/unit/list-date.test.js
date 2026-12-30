import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { listDate, sentDate, sentShort, shortDate } from '../../public/js/util.js';

const kept = new Map();
globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
beforeEach(() => kept.clear());

const now = new Date();
const at = (daysAgo, hour, minute) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, minute).getTime();
const month = (time) => new Date(time).toLocaleDateString('en-GB', { month: 'short' });

test('a row shows the time today, and the date with the time before', () => {
  assert.equal(listDate(at(0, 14, 57)), '14:57');
  for (const time of [at(1, 23, 5), at(12, 9, 0)]) {
    const d = new Date(time);
    const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
    assert.equal(listDate(time), `${d.getDate()} ${month(time)}${year}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
  }
  assert.equal(listDate(new Date(2019, 11, 9, 8, 30).getTime()), '9 Dec 2019, 08:30');
});

test('in Thai, with the years the agent chose, at once after a change', () => {
  const time = new Date(2019, 11, 29, 14, 57).getTime();
  assert.equal(listDate(time), '29 Dec 2019, 14:57');
  kept.set('eunite-inbox-lang', 'th');
  assert.match(listDate(time), /^29 ธ\.ค\. 2562 14:57$/);
  kept.set('eunite-inbox-calendar', 'gregory');
  assert.match(listDate(time), /^29 ธ\.ค\. (ค\.ศ\. )?2019 14:57$/);
});

test('the date is the beginning of the date with the time, so a row can hide the clock alone', () => {
  for (const lang of ['en', 'th']) for (const calendar of ['gregory', 'buddhist']) for (const time of [at(0, 9, 5), at(3, 9, 5), new Date(2019, 11, 29, 14, 57).getTime()]) {
    kept.set('eunite-inbox-lang', lang);
    kept.set('eunite-inbox-calendar', calendar);
    assert.ok(listDate(time).startsWith(shortDate(time)), `${lang} ${calendar}: ${listDate(time)}`);
  }
});

test('the kept formatters write exactly what toLocaleString does', () => {
  for (const lang of ['en', 'th']) for (const calendar of ['gregory', 'buddhist']) {
    kept.set('eunite-inbox-lang', lang);
    kept.set('eunite-inbox-calendar', calendar);
    const locale = `${lang === 'th' ? 'th-TH' : 'en-GB'}-u-ca-${calendar}`;
    const clock = { hour: '2-digit', minute: '2-digit' };
    const day = { day: 'numeric', month: 'short', year: 'numeric' };
    const old = new Date(2019, 1, 3, 4, 5);
    assert.equal(shortDate(old.getTime()), old.toLocaleDateString(locale, day));
    assert.equal(sentDate(old.getTime()), old.toLocaleString(locale, { ...day, ...clock }));
    assert.equal(sentShort(old.getTime()), old.toLocaleString(locale, { ...day, ...clock }));
    assert.equal(shortDate(at(0, 9, 5)), new Date(at(0, 9, 5)).toLocaleTimeString(locale, clock));
  }
});
