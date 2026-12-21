import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMember, isTeamMember, outsideAddresses, inGroup } from '../../src/mail/groups.js';

test('members are a domain or one address, written one way', () => {
  assert.equal(normalizeMember('@crg.co.th'), '@crg.co.th');
  assert.equal(normalizeMember(' CRG.co.th '), '@crg.co.th', 'the @ may be left out');
  assert.equal(normalizeMember('John@Smith.com'), 'john@smith.com');
  for (const bad of ['', '@', 'abc', '@abc', 'john@', 'john@abc', 'a b@abc.com', '@-abc.com', 'abc..com', null]) assert.equal(normalizeMember(bad), null, String(bad));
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
