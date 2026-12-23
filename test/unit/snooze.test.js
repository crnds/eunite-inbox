import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleChoices, snoozeChoices } from '../../public/js/snooze.js';
import { isDue, isLate } from '../../public/js/scheduled.js';

const shown = (choices) => choices.map(([label, d]) => `${label} ${d.getDate()} ${d.getHours()}:00`);
const day = (hour, date = 23) => new Date(2026, 11, date, hour, 10); // 23 Dec 2026 is a Wednesday

test('at night, Schedule send offers this morning first; a snooze does not change', () => {
  assert.deepEqual(shown(scheduleChoices(day(1))), ['This morning 23 9:00', 'Tomorrow 24 9:00', 'Next week 28 9:00']);
  assert.deepEqual(shown(snoozeChoices(day(1))), ['Later today 23 4:00', 'Tomorrow 24 9:00', 'Next week 28 9:00']);
  assert.deepEqual(shown(scheduleChoices(day(10))), ['Later today 23 13:00', 'Tomorrow 24 9:00', 'Next week 28 9:00']);
  assert.deepEqual(shown(scheduleChoices(day(22))), ['Tomorrow 24 9:00', 'Next week 28 9:00']);
  assert.deepEqual(shown(scheduleChoices(day(1, 28))), ['This morning 28 9:00', 'Tomorrow 29 9:00', 'Next week 4 9:00'], 'on a Monday');
});

test('a mail counts as not sent only five minutes after its time', () => {
  const m = { at: 1_000_000 };
  assert.deepEqual([isDue(m, 999_999), isDue(m, 1_000_000)], [false, true]);
  assert.deepEqual([isLate(m, 1_000_000 + 299_000), isLate(m, 1_000_000 + 301_000)], [false, true]);
});
