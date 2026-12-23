import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isReversed, keepOrder, listKey, orderOf } from '../../public/js/order.js';

const kept = new Map();
globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
const ANN = 'ann@team.test';
beforeEach(() => kept.clear());

test('newest first until the agent turns a list around; Snoozed starts with the next to wake', () => {
  for (const key of ['new', 'waiting', 'responded', 'done', 'other', 'all', 'group/3']) assert.deepEqual([orderOf(ANN, key), isReversed(ANN, key)], ['newest', false], key);
  assert.deepEqual([orderOf(ANN, 'snoozed'), isReversed(ANN, 'snoozed')], ['oldest', false]);
});

test('each list, and each account, keeps its own order', () => {
  keepOrder(ANN, 'new', 'oldest');
  keepOrder(ANN, listKey({ category: 'group', group: 3 }), 'oldest');
  keepOrder(ANN, 'snoozed', 'newest');
  assert.deepEqual(['new', 'waiting', 'group/3', 'group/4', 'tag/3', 'snoozed'].map((key) => isReversed(ANN, key)), [true, false, true, false, false, true]);
  assert.equal(orderOf('bob@team.test', 'new'), 'newest');
  assert.equal(orderOf('ANN@team.test', 'new'), 'oldest');
  keepOrder(ANN, 'new', 'newest');
  assert.equal(isReversed(ANN, 'new'), false);
  assert.equal(orderOf(ANN, 'group/3'), 'oldest', 'the others stay');
});

test('a damaged entry falls back to the default', () => {
  for (const text of ['{', 'null', '[]', '"x"', '{"new":"sideways"}']) {
    kept.set(`eunite-inbox-order:${ANN}`, text);
    assert.equal(orderOf(ANN, 'new'), 'newest', text);
    keepOrder(ANN, 'done', 'oldest');
    assert.equal(orderOf(ANN, 'done'), 'oldest', text);
  }
});
