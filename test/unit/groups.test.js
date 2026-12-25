import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMember, isTeamMember, outsideAddresses, inGroup as inGroupOf, groupFinder, MAX_MEMBERS, SEPARATOR } from '../../src/mail/groups.js';
import { readMembers, MAX_MEMBERS as MAX_IN_PAGE } from '../../public/js/members.js';

test('members are a domain or one address, written one way', () => {
  assert.equal(normalizeMember('@crg.co.th'), '@crg.co.th');
  assert.equal(normalizeMember(' CRG.co.th '), '@crg.co.th', 'the @ may be left out');
  assert.equal(normalizeMember('John@Smith.com'), 'john@smith.com');
  for (const bad of ['', '@', 'abc', '@abc', 'john@', 'john@abc', 'a b@abc.com', '@-abc.com', 'abc..com', null]) assert.equal(normalizeMember(bad), null, String(bad));
});

test('a pasted list gives its addresses and domains, and what is neither', () => {
  const read = (text) => { const { members, wrong } = readMembers(text); return [members, wrong]; };
  assert.deepEqual(read('Ann@ABC.com'), [['ann@abc.com'], []]);
  assert.deepEqual(read('ABC.com'), [['@abc.com'], []]);
  assert.deepEqual(read('ann@abc.com\r\nbob@abc.com\n\nann@ABC.com\n'), [['ann@abc.com', 'bob@abc.com'], []], 'a column, each once');
  assert.deepEqual(read('ann@abc.com, bob@abc.com; @xyz.com kim@abc.com'), [['ann@abc.com', 'bob@abc.com', '@xyz.com', 'kim@abc.com'], []]);
  assert.deepEqual(read('Ann Lee <ann@abc.com>; "Lee, Bob" <bob@abc.com>, mailto:kim@abc.com.'), [['ann@abc.com', 'bob@abc.com', 'kim@abc.com'], []], 'names beside an address are not mistakes');
  assert.deepEqual(read('Mr.Ann\tann@abc.com\nMr.Bob\tbob@abc.com'), [['ann@abc.com', 'bob@abc.com'], []], 'two columns: Mr.Ann is a name, not a domain');
  assert.deepEqual(read('E-mail\nann@abc.com\njohn@abc\n'), [['ann@abc.com'], ['E-mail', 'john@abc']]);
  assert.deepEqual(read('abc.com xyz.com'), [['@abc.com', '@xyz.com'], []]);
  assert.deepEqual(read('  '), [[], []]);
});

test('the page and the server agree on what a member is, and how many a group holds', () => {
  for (const text of ['@crg.co.th', 'CRG.co.th', 'John@Smith.com', "o'brien@abc.com", 'a+b@abc.com', 'abc', '@abc', 'john@', 'john@abc', '@-abc.com', 'abc..com', 'a@b@abc.com']) {
    assert.deepEqual(readMembers(text).members, [normalizeMember(text)].filter(Boolean), text);
  }
  assert.equal(MAX_IN_PAGE, MAX_MEMBERS);
});

test('the team domain cannot be a member', () => {
  assert.equal(isTeamMember('@team.com', ['team.com']), true);
  assert.equal(isTeamMember('bob@team.com', ['team.com']), true);
  assert.equal(isTeamMember('@mail.team.com', ['team.com']), true);
  assert.equal(isTeamMember('@abc.com', ['team.com']), false);
});

test('a conversation is in a group by an outside address it came from (From only), the agent and the team aside', () => {
  const messages = [
    { from: 'alice@abc.com', replyTo: ['desk@abc.com'], to: ['ann@team.com', 'bob@team.com'] },
    { from: 'ann@team.com', replyTo: [], to: ['alice@abc.com', 'John@Smith.com'] },
  ];
  const addresses = outsideAddresses(messages, { self: 'ann@team.com', teamDomains: ['team.com'] });
  assert.deepEqual(addresses, ['alice@abc.com']);
  const inGroup = (from, members) => inGroupOf({ addresses: from, subjects: '', files: '', keywords: [] }, { id: 1, members });
  assert.equal(inGroup(addresses, ['@abc.com']), true);
  assert.equal(inGroup(addresses, ['alice@abc.com']), true, 'one address');
  assert.equal(inGroup(addresses, ['john@smith.com']), false, 'only in To or Cc: not matched');
  assert.equal(inGroup(addresses, ['desk@abc.com']), false, 'Reply-To is not matched');
  assert.equal(inGroup(addresses, ['jane@smith.com']), false);
  assert.equal(inGroup(addresses, ['@smith.co']), false);
  assert.equal(inGroup(['kim@mail.abc.com'], ['@abc.com']), true, 'subdomains count');
  assert.equal(inGroup(['kim@notabc.com'], ['@abc.com']), false, 'only whole domain parts');
  assert.equal(inGroup(addresses, []), false);
  assert.equal(inGroup(outsideAddresses(messages, { self: 'ann@team.com', teamDomains: ['team.com'] }), ['@team.com']), false, 'the team is never matched');
});

test('keywords: in a subject, an attachment name or the mail text; with members, both or either', () => {
  const found = (o = {}) => ({ addresses: ['kim@abc.com'], subjects: ['Hello', 'Re: Hello'].join(SEPARATOR), files: '', keywords: [], ...o });
  const group = (o = {}) => ({ id: 1, members: [], keywords: ['Pay stub', 'PTO'], match: 'both', ...o });
  assert.equal(inGroupOf(found(), group()), false);
  assert.equal(inGroupOf(found({ subjects: 'Re: my PAY STUB' }), group()), true, 'subject');
  assert.equal(inGroupOf(found({ files: ['a.txt', 'May_Pay-Stub.pdf'].join(SEPARATOR) }), group()), true, 'file name');
  assert.equal(inGroupOf(found({ keywords: ['pto'] }), group()), true, 'mail text');
  assert.equal(inGroupOf(found({ keywords: ['other'] }), group()), false, 'the hit of another group');
  assert.equal(inGroupOf(found({ subjects: ['my pay', 'stub'].join(SEPARATOR) }), group()), false, 'not over two subjects');
  const both = group({ members: ['@abc.com'] });
  assert.equal(inGroupOf(found(), both), false, 'the member alone');
  assert.equal(inGroupOf(found({ keywords: ['pto'] }), both), true);
  assert.equal(inGroupOf(found({ keywords: ['pto'], addresses: ['x@y.com'] }), both), false, 'the keyword alone');
  const either = { ...both, match: 'either' };
  assert.equal(inGroupOf(found(), either), true);
  assert.equal(inGroupOf(found({ keywords: ['pto'], addresses: [] }), either), true);
  assert.equal(inGroupOf(found({ addresses: [] }), either), false);
  assert.equal(inGroupOf(found({ addresses: [] }), group({ keywords: [], match: 'either' })), false, 'an empty group is empty');
});

test('groupFinder finds the same groups as inGroup, on made-up conversations and groups', () => {
  let seed = 11;
  const pick = (list) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[Math.floor((seed / 2147483648) * list.length)]; };
  const some = (counts, make) => Array.from({ length: pick(counts) }, make);
  const domains = ['abc.com', 'mail.abc.com', 'eu.mail.abc.com', 'notabc.com', 'abc.co.th', 'co.th', 'x.test', 'com.test'];
  const words = ['pay', 'Pay stub', 'PTO', 'ใบแจ้งหนี้', 'w-2'];
  const texts = ['Hello', 'payroll', 'my pay', 'Re: PAY  STUB', 'pto?', 'ขอใบแจ้งหนี้ค่ะ', 'pay_stub.pdf', 'W-2.pdf'];
  const address = () => `${pick(['kim', 'lee', 'desk'])}@${pick(domains)}`;
  const member = () => (pick([0, 1, 2]) ? `@${pick(domains)}` : address());
  let inSome = 0;
  for (let round = 0; round < 400; round += 1) {
    const groups = some([0, 1, 5, 9], (_, i) => ({ id: 100 - i, members: some([0, 1, 3], member), keywords: some([0, 0, 1, 2], () => pick(words)), match: pick(['both', 'either']) }));
    const find = groupFinder(groups);
    for (let i = 0; i < 10; i += 1) {
      const found = { addresses: some([0, 1, 2, 4], address), subjects: some([1, 2], () => pick(texts)).join(SEPARATOR), files: some([0, 0, 1], () => pick(texts)).join(SEPARATOR), keywords: some([0, 0, 1], () => pick(words).toLowerCase()) };
      const expected = groups.filter((g) => inGroupOf(found, g)).map((g) => g.id);
      assert.deepEqual(find(found), expected, `${JSON.stringify(found)} in ${JSON.stringify(groups)}`);
      inSome += expected.length > 0;
    }
  }
  assert.ok(inSome > 500, 'the comparison is not of empty answers');
});
