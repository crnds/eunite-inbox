// Groups: the agent's saved filters by client. Pure: no database, network or clock.
// A member is a domain ('@abc.com', subdomains included) or one address ('john@smith.com').
// Which group a conversation is in is worked out on every read, never stored.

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
 * The same answer as inGroup() for many conversations and groups: looks each address up instead of comparing it with
 * every member. @returns {(addresses: string[]) => number[]} the ids of the groups they are in, in the groups' order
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
  return (addresses) => {
    const at = new Set();
    for (const address of addresses) {
      if (!known.has(address)) known.set(address, find(address));
      for (const i of known.get(address)) at.add(i);
    }
    return [...at].sort((a, b) => a - b).map((i) => groups[i].id);
  };
}

/** Whether any of the addresses is a member: the same address, or an address at the domain or one of its subdomains. */
export function inGroup(addresses, members) {
  return addresses.some((address) => {
    const domain = domainOf(address);
    return members.some((m) => (m.startsWith('@') ? domain === m.slice(1) || domain.endsWith(`.${m.slice(1)}`) : address === m));
  });
}
