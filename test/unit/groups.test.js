import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMember, isTeamMember, outsideAddresses, inGroup, groupFinder, MAX_MEMBERS } from '../../src/mail/groups.js';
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

test('groupFinder finds the same groups as inGroup, on made-up addresses and members', () => {
  let seed = 11;
  const pick = (list) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[Math.floor((seed / 2147483648) * list.length)]; };
  const domains = ['abc.com', 'mail.abc.com', 'eu.mail.abc.com', 'notabc.com', 'abc.co.th', 'co.th', 'x.test', 'com.test'];
  const address = () => `${pick(['kim', 'lee', 'desk'])}@${pick(domains)}`;
  const member = () => (pick([0, 1, 2]) ? `@${pick(domains)}` : address());
  let inSome = 0;
  for (let round = 0; round < 300; round += 1) {
    const groups = Array.from({ length: pick([0, 1, 5, 9]) }, (_, i) => ({ id: 100 - i, members: Array.from({ length: pick([0, 1, 3]) }, member) }));
    const find = groupFinder(groups);
    for (let i = 0; i < 10; i += 1) {
      const addresses = Array.from({ length: pick([0, 1, 2, 4]) }, address);
      const expected = groups.filter((g) => inGroup(addresses, g.members)).map((g) => g.id);
      assert.deepEqual(find(addresses), expected, `${addresses} in ${JSON.stringify(groups)}`);
      inSome += expected.length > 0;
    }
  }
  assert.ok(inSome > 500, 'the comparison is not of empty answers');
});
