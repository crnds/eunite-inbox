import test from 'node:test';
import assert from 'node:assert/strict';
import { nextMorning, snoozeChoices } from '../../public/js/snooze.js';
import { isDue, isLate } from '../../public/js/scheduled.js';

const shown = (choices) => choices.map(([label, d]) => `${label} ${d.getDate()} ${d.getHours()}:00`);
const day = (hour, date = 23) => new Date(2026, 11, date, hour, 10); // 23 Dec 2026 is a Wednesday

test('Schedule send starts at the next 9:00', () => {
  const start = (...when) => { const d = nextMorning(day(...when)); return [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]; };
  assert.deepEqual(start(1), [12, 23, 9, 0], 'at night: this morning');
  assert.deepEqual(start(9), [12, 24, 9, 0], 'at 9:10: tomorrow');
  assert.deepEqual(start(22, 31), [1, 1, 9, 0]);
});

test('the quick choices of a snooze', () => {
  assert.deepEqual(shown(snoozeChoices(day(1))), ['Later today 23 4:00', 'Tomorrow 24 9:00', 'Next week 28 9:00']);
  assert.deepEqual(shown(snoozeChoices(day(10))), ['Later today 23 13:00', 'Tomorrow 24 9:00', 'Next week 28 9:00']);
  assert.deepEqual(shown(snoozeChoices(day(22))), ['Tomorrow 24 9:00', 'Next week 28 9:00']);
});

test('a mail counts as not sent only five minutes after its time', () => {
  const m = { at: 1_000_000 };
  assert.deepEqual([isDue(m, 999_999), isDue(m, 1_000_000)], [false, true]);
  assert.deepEqual([isLate(m, 1_000_000 + 299_000), isLate(m, 1_000_000 + 301_000)], [false, true]);
});
