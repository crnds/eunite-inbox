// Groups: the agent's saved filters by client. Pure: no database, network or clock.
// A member is a domain ('@abc.com', subdomains included) or one address ('john@smith.com').
// Which group a conversation is in is worked out on every read, never stored.

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}$/;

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

/** Every address in From, Reply-To, To and Cc of the conversation, except the agent's own and the team's. */
export function outsideAddresses(messages, { self, teamDomains = [] }) {
  const team = (address) => address === self || teamDomains.includes(domainOf(address));
  const found = new Set();
  for (const m of messages) for (const a of [m.from, ...(m.replyTo ?? []), ...(m.to ?? [])]) if (a && !team(a)) found.add(a.toLowerCase());
  return [...found];
}

/** Whether any of the addresses is a member: the same address, or an address at the domain or one of its subdomains. */
export function inGroup(addresses, members) {
  return addresses.some((address) => {
    const domain = domainOf(address);
    return members.some((m) => (m.startsWith('@') ? domain === m.slice(1) || domain.endsWith(`.${m.slice(1)}`) : address === m));
  });
}
