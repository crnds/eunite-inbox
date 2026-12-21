import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedIds, baseSubject, matchBySubject } from '../../src/mail/threads.js';

test('collects linked ids once', () => {
  assert.deepEqual(linkedIds('<a@x> <b@x>\r\n <c@x>', '<c@x>'), ['<a@x>', '<b@x>', '<c@x>']);
  assert.deepEqual(linkedIds(undefined, null), []);
});

test('strips stacked and Thai prefixes', () => {
  assert.equal(baseSubject('Re: FW: RE[2]:  Login   issue'), 'login issue');
  assert.equal(baseSubject('ตอบ: เข้าระบบไม่ได้'), 'เข้าระบบไม่ได้');
  assert.equal(baseSubject('Report: May'), 'report: may');
});

test('subject fallback needs Re:, a shared address and closeness in time', () => {
  const candidate = { conversationId: 7, subjectKey: 'invoice', addresses: ['kim@client.com'], receivedAt: 0 };
  const m = { subject: 'Re: Invoice', from: 'kim@client.com', to: ['ann@team.com'], receivedAt: 1000 };
  const match = (change) => matchBySubject({ ...m, ...change }, [candidate], 'ann@team.com');
  assert.equal(match({}), 7);
  assert.equal(match({ subject: 'Invoice' }), null);
  assert.equal(match({ from: 'lee@client.com' }), null);
  assert.equal(match({ receivedAt: 15 * 86400000 }), null);
  assert.equal(match({ subject: 'Re:' }), null);
});

test('an original found after its reply joins it (older mail loads newest first)', () => {
  const reply = { conversationId: 7, subjectKey: 'invoice', reply: true, addresses: ['kim@client.com'], receivedAt: 5000 };
  const original = { subject: 'Invoice', from: 'kim@client.com', to: ['ann@team.com'], receivedAt: 1000 };
  const match = (change, candidate = reply) => matchBySubject({ ...original, ...change }, [candidate], 'ann@team.com');
  assert.equal(match({}), 7);
  assert.equal(match({ receivedAt: 6000 }), null, 'the reply must come after the original');
  assert.equal(match({}, { ...reply, reply: false }), null, 'two mails without Re: stay apart');
  assert.equal(match({ from: 'lee@client.com' }), null);
});
