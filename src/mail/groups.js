// Groups: the agent's saved filters by client and by keyword. Pure: no database, network or clock.
// A member is a domain ('@abc.com', subdomains included) or one address ('john@smith.com'). Keywords: public/js/keywords.js.
// Which group a conversation is in is worked out on every read, never stored.
import { isIn, keywordKey, keywordPattern } from '../../public/js/keywords.js';

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}$/;

/** How many members a group can have. The page has the same number (public/js/members.js). */
export const MAX_MEMBERS = 1000;

const domainOf = (address) => address.slice(address.lastIndexOf('@') + 1);

/** '@abc.com', 'abc.com' and 'ABC.com ' become '@abc.com'; 'John@Smith.com' becomes 'john@smith.com'. Null if neither. */
export function normalizeMember(text) {
  const value = String(text ?? '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0) {
    const domain = at === 0 ? value.slice(1) : value;
    return DOMAIN.test(domain) ? `@${domain}` : null;
  }
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  return LOCAL.test(local) && DOMAIN.test(domain) ? `${local}@${domain}` : null;
}

/** Whether a member names the team's own domain (or a part of it): it would match almost every conversation. */
export function isTeamMember(member, teamDomains = []) {
  const domain = member.startsWith('@') ? member.slice(1) : domainOf(member);
  return teamDomains.some((t) => domain === t || domain.endsWith(`.${t}`) || t.endsWith(`.${domain}`));
}

/** Every From address of the conversation, except the agent's own and the team's. To, Cc and Reply-To do not count. */
export function outsideAddresses(messages, { self, teamDomains = [] }) {
  const team = (address) => address === self || teamDomains.includes(domainOf(address));
  const found = new Set();
  for (const { from: a } of messages) if (a && !team(a)) found.add(a.toLowerCase());
  return [...found];
}

/**
 * @typedef {{addresses: string[], subjects: string, files: string, keywords: string[]}} Found what a conversation is matched by:
 *   its outside addresses, its subjects and attachment names (joined with SEPARATOR), and the keywords found in its mail text
 * @typedef {{id: number, members: string[], keywords?: string[], match?: 'both'|'either'}} Group
 */
/** Between subjects or file names: no phrase reaches over it. */
export const SEPARATOR = '\n\u0000\n';

/** Members and keywords together: with only one of the two, that one decides. */
const combine = (group, byMember, byKeyword) => {
  if (!group.keywords?.length) return byMember;
  if (!group.members.length) return byKeyword;
  return group.match === 'either' ? byMember || byKeyword : byMember && byKeyword;
};

/**
 * The same answer as inGroup() for many conversations and groups: looks each address up instead of comparing it with
 * every member, and looks for the keywords of a group in one go, only where they can still decide.
 * @param {Group[]} groups
 * @returns {(found: Found) => number[]} the ids of the groups it is in, in the groups' order
 */
export function groupFinder(groups) {
  const byMember = new Map(); // '@abc.com' or 'john@smith.com' -> positions in `groups`
  groups.forEach((g, at) => { for (const m of g.members) byMember.set(m, [...(byMember.get(m) ?? []), at]); });
  const known = new Map(); // address -> positions
  const parent = (domain) => (domain.includes('.') ? domain.slice(domain.indexOf('.') + 1) : '');
  const find = (address) => {
    const found = [...(byMember.get(address) ?? [])];
    for (let domain = domainOf(address); domain; domain = parent(domain)) found.push(...(byMember.get(`@${domain}`) ?? [])); // mail.abc.com, abc.com, com
    return found;
  };
  const withKeywords = groups.map((group, at) => ({ group, at })).filter(({ group }) => group.keywords?.length)
    .map(({ group, at }) => ({ group, at, keys: new Set(group.keywords.map(keywordKey)), text: keywordPattern(group.keywords), file: keywordPattern(group.keywords, { file: true }) }));
  return ({ addresses, subjects, files, keywords }) => {
    const at = new Set();
    for (const address of addresses) {
      if (!known.has(address)) known.set(address, find(address));
      for (const i of known.get(address)) at.add(i);
    }
    for (const { group, at: i, keys, text, file } of withKeywords) {
      const member = at.has(i);
      if (combine(group, member, true) === combine(group, member, false)) { if (combine(group, member, false)) at.add(i); else at.delete(i); continue; }
      if (keywords.some((k) => keys.has(k)) || isIn(text, subjects) || isIn(file, files)) at.add(i); else at.delete(i);
    }
    return [...at].sort((a, b) => a - b).map((i) => groups[i].id);
  };
}

/**
 * The plain rule. By member: the same address, or an address at the domain or one of its subdomains. By keyword: any of them
 * in a subject, an attachment name or the mail text. @param {Found} found @param {Group} group
 */
export function inGroup({ addresses, subjects, files, keywords }, group) {
  const byMember = addresses.some((address) => {
    const domain = domainOf(address);
    return group.members.some((m) => (m.startsWith('@') ? domain === m.slice(1) || domain.endsWith(`.${m.slice(1)}`) : address === m));
  });
  const byKeyword = (group.keywords ?? []).some((k) => keywords.includes(keywordKey(k)) || isIn(keywordPattern([k]), subjects) || isIn(keywordPattern([k], { file: true }), files));
  return combine(group, byMember, byKeyword);
}
