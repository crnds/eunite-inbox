// The sorting rules. Pure: no database, network or clock access.
import { PERSON, BULK, AUTOMATIC } from './auto.js';

export const NEW = 'new'; // the client's first mail, not answered yet
export const WAITING = 'waiting';
export const RESPONDED = 'responded';
export const DONE = 'done';
export const OTHER = 'other';
export const SNOOZED = 'snoozed'; // put away by hand until a set time; not one of the four categories

const DAY = 24 * 60 * 60 * 1000;

const domainOf = (address) => address.slice(address.lastIndexOf('@') + 1);

/**
 * @typedef {object} Message
 * @property {number} id           order in which the app discovered it
 * @property {string} messageId
 * @property {boolean} mine        sent by this agent
 * @property {string} from         lower-case address
 * @property {string[]} replyTo
 * @property {string[]} to         To and Cc (and Bcc when known)
 * @property {number} receivedAt   server time, ms
 * @property {number} auto         see auto.js
 */

/** The same mail can be in Inbox and Sent (agent copied themselves). Keep one. */
function dedupe(messages) {
  const byId = new Map();
  for (const m of messages) {
    const seen = byId.get(m.messageId);
    byId.set(m.messageId, seen
      ? { ...seen, mine: seen.mine || m.mine, id: Math.min(seen.id, m.id), receivedAt: Math.min(seen.receivedAt, m.receivedAt) }
      : m);
  }
  return [...byId.values()].sort((a, b) => a.receivedAt - b.receivedAt || a.id - b.id);
}

/**
 * Labels each message 'client', 'reply', 'internal' or 'auto'.
 * A team message is a 'reply' only when it is addressed to the client, so
 * forwarding a client's mail to a colleague leaves the client waiting.
 */
export function labelMessages(messages, { self, teamDomains = [] }) {
  const ordered = dedupe(messages);
  const isTeam = (address) => address === self || teamDomains.includes(domainOf(address));

  let teamWrote = false;
  const rows = ordered.map((m) => {
    const team = m.mine || isTeam(m.from);
    const automatic = !m.mine && (m.auto === AUTOMATIC || (m.auto === BULK && !teamWrote));
    if (team && !automatic) teamWrote = true;
    return { message: m, team, automatic };
  });

  const people = rows.filter((r) => !r.automatic);
  const clients = new Set();
  const add = (addresses) => addresses.forEach((a) => a && a !== self && clients.add(a));

  // Who is "the client"? People outside the team who wrote to us; otherwise the
  // outsiders we wrote to; otherwise (purely internal mail) the colleague.
  for (const { message: m, team } of people) if (!team) add([m.from, ...m.replyTo]);
  if (!clients.size) for (const { message: m, team } of people) if (team) add(m.to.filter((a) => !isTeam(a)));
  const internalOnly = !clients.size;
  if (internalOnly) for (const { message: m } of people) if (!m.mine) add([m.from]);
  if (!clients.size) for (const { message: m } of people) if (m.mine) add(m.to);

  return rows.map(({ message, team, automatic }) => {
    let label;
    if (automatic) label = 'auto';
    else if (!team || (internalOnly && !message.mine)) label = 'client';
    else label = message.to.some((a) => clients.has(a)) ? 'reply' : 'internal';
    return { ...message, label };
  });
}

/**
 * @param {Message[]} messages
 * @param {object} options
 * @param {{state:string, through:number, at:number, until?:number}|null} options.manual the last move made by hand;
 *   `through` is the highest message id that existed at that moment; `until` is when a snooze ends
 * @param {number} [options.historyBefore] mail older than this was in the mailbox long before the agent
 *   started using the app: an unanswered conversation from then is Done, not Waiting
 * @returns {{status:string, since:number, reason:'manual'|'auto-closed'|'history'|'snooze-ended'|'rule'}}
 */
export function classify(messages, { self, teamDomains, now, autoDoneDays = 14, manual = null, historyBefore = 0 }) {
  const labelled = labelMessages(messages, { self, teamDomains });
  const turns = labelled.filter((m) => m.label === 'client' || m.label === 'reply');
  const last = turns.at(-1);
  const newest = labelled.at(-1)?.receivedAt ?? 0;
  const limit = autoDoneDays * DAY;

  // Older mail loaded from the mailbox later was there before the click, so it does not end a move.
  if (manual && !turns.some((m) => m.id > manual.through && !m.backfilled)) {
    // Snoozed: out of sight until `until`, then back in Waiting until the agent acts. A client mail ends it sooner.
    if (manual.state === SNOOZED) {
      return now < manual.until ? { status: SNOOZED, since: manual.until, reason: 'manual' } : { status: WAITING, since: waitingSince(turns, newest), reason: 'snooze-ended' };
    }
    if (manual.state === RESPONDED && now - manual.at > limit) {
      return { status: DONE, since: manual.at + limit, reason: 'auto-closed' };
    }
    return { status: manual.state, since: manual.state === WAITING ? waitingSince(turns, newest) : manual.at, reason: 'manual' };
  }
  if (!last) return { status: OTHER, since: newest, reason: 'rule' };
  if (newest < historyBefore) return { status: DONE, since: newest, reason: 'history' };
  // One turn only, and it is the client's: a new request. A second client mail, still unanswered, is Waiting.
  if (last.label === 'client') return { status: turns.length === 1 ? NEW : WAITING, since: waitingSince(turns, newest), reason: 'rule' };
  if (now - last.receivedAt > limit) return { status: DONE, since: last.receivedAt + limit, reason: 'auto-closed' };
  return { status: RESPONDED, since: last.receivedAt, reason: 'rule' };
}

/** Who wrote the last turn: 'client', 'reply' (the agent or a colleague), or null when nobody did. */
export function lastTurn(labelled) {
  return labelled.findLast((m) => m.label === 'client' || m.label === 'reply')?.label ?? null;
}

/**
 * For a group's filter only, never for the categories: does the conversation wait for our reply, or did we answer?
 * By who wrote last, however long ago, so a reply sent months ago is still 'responded'. A conversation the agent
 * moved by hand to Done or Other while the client wrote last needs no reply: it is in neither.
 * @param {{status:string, reason:string, lastTurn:'client'|'reply'|null}} c a classify() result with lastTurn()
 * @returns {'waiting'|'responded'|null}
 */
export function replyState({ status, reason, lastTurn: turn }) {
  if (status === NEW || status === WAITING) return 'waiting';
  if (turn === 'reply') return 'responded';
  if (turn === 'client' && !(reason === 'manual' && (status === DONE || status === OTHER))) return 'waiting';
  return null;
}

/** The client has waited since their first mail after our last reply, not since their latest nudge. */
function waitingSince(turns, fallback) {
  const lastReply = turns.findLastIndex((m) => m.label === 'reply');
  const unanswered = turns.slice(lastReply + 1);
  return (unanswered[0] ?? turns.findLast((m) => m.label === 'client'))?.receivedAt ?? fallback;
}

export { PERSON, BULK, AUTOMATIC };
