import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { forgetLists, keepList, keptList } from '../../public/js/kept-lists.js';

const state = (more = {}) => ({ category: 'all', limit: 500, filters: { unread: false, attachments: false, reverse: false }, ...more });
const list = (more = {}) => ({ loaded: true, items: [{ id: 1 }], total: 1, ...more });
beforeEach(forgetLists);

test('a list comes back with what was loaded of it and where it was scrolled to', () => {
  const place = { index: 210, offset: -4 };
  const shown = list();
  keepList('#/all', state(), shown, place);
  const back = keptList('#/all');
  assert.equal(back.list, shown);
  assert.equal(back.limit, 500);
  assert.equal(back.place, place);
  assert.equal(keptList('#/done'), null);
  forgetLists();
  assert.equal(keptList('#/all'), null, 'gone with the next sign-in');
});

test('not kept: a list still on its way, and one with Unread or With attachments, which end with the visit', () => {
  keepList('#/new', state(), list({ loaded: false }), null);
  keepList('#/all', state({ filters: { unread: true, attachments: false, reverse: false } }), list(), null);
  keepList('#/done', state({ filters: { unread: false, attachments: true, reverse: false } }), list(), null);
  assert.deepEqual(['#/new', '#/all', '#/done'].map((address) => keptList(address)), [null, null, null]);
  keepList('#/all', state({ filters: { unread: false, attachments: false, reverse: true } }), list(), null);
  assert.ok(keptList('#/all'), 'the order is the agent’s own and stays');
});

test('a search is asked again after five minutes, other lists stay', () => {
  keepList('#/search/pay', state({ category: 'search' }), list(), null, 0);
  keepList('#/all', state(), list(), null, 0);
  assert.ok(keptList('#/search/pay', 4 * 60_000));
  assert.equal(keptList('#/search/pay', 6 * 60_000), null);
  assert.ok(keptList('#/all', 6 * 60_000));
});

test('thirty lists at most: the one not opened for the longest time goes', () => {
  for (let i = 0; i < 30; i += 1) keepList(`#/group/${i}`, state(), list(), null);
  keepList('#/group/0', state(), list(), null); // opened again
  keepList('#/all', state(), list(), null);
  assert.ok(keptList('#/group/0'));
  assert.equal(keptList('#/group/1'), null);
  assert.ok(keptList('#/group/2'));
});
