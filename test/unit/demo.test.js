import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundle, BUNDLES } from '../../demo/build.js';
import { ELSEWHERE, FOLDERS, SELF, TAGS, TEAM, person, sampleConversations } from '../../demo/mails.js';
import { classify } from '../../src/mail/classify.js';

test('the demo bundles match the current code (if not: npm run build:demo)', async () => {
  for (const which of BUNDLES) assert.ok(readFileSync(which.outfile, 'utf8') === await bundle(which, { write: false }), `${which.outfile}: run npm run build:demo`);
});

const DAY = 86_400_000;
// A working day, a weekend, a night and the change of the year: the dates of the sample mails follow today.
for (const today of ['2026-12-28T11:00', '2027-01-03T02:30', '2027-06-12T23:50']) {
  test(`the sample mailbox, opened ${today}`, () => {
    const now = new Date(today).getTime();
    const all = sampleConversations(now);
    const mails = all.reduce((n, c) => n + c.mails.length, 0) + ELSEWHERE.length;
    assert.ok(mails >= 495 && mails <= 510, `${mails} mails`);

    const counts = {};
    let id = 0;
    for (const c of all) {
      const name = `“${c.subject}”`;
      assert.ok(!/[{}]|undefined|NaN/.test([c.subject, ...c.mails.map((m) => m.text)].join('\n')), `${name}: something is not filled in`);
      c.mails.forEach((m, i) => assert.ok(m.at <= now && (!i || m.at > c.mails[i - 1].at), `${name}: mail ${i + 1} is out of order`));
      for (const tag of c.tags) assert.ok(TAGS.some(([t]) => t === tag), `${name}: no tag ${tag}`);
      assert.ok(!c.folder || FOLDERS.some(([f]) => f === c.folder), `${name}: no folder ${c.folder}`);
      const messages = c.mails.map((m) => { const from = person(m.from).address; return { id: ++id, messageId: String(id), mine: from === SELF, from, replyTo: [], to: [...m.to, ...m.cc ?? []].map((k) => person(k).address), receivedAt: m.at, auto: m.auto ?? 0 }; });
      const { status, reason } = classify(messages, { self: SELF, teamDomains: [TEAM], now, historyBefore: now - 120 * DAY, manual: c.manual && { ...c.manual, through: id } });
      for (const key of [status, reason]) counts[key] = (counts[key] ?? 0) + 1;
    }
    for (const key of ['new', 'waiting', 'responded', 'done', 'other', 'snoozed', 'auto-closed', 'history', 'snooze-ended']) assert.ok(counts[key] > 0, `nothing is ${key}`);
    assert.ok(counts.new < 20 && counts.waiting < 20, 'too much is waiting for an agent who keeps up');
  });
}
