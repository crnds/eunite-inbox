// Decides which conversation a mail belongs to. Pure.

const PREFIX = /^\s*(?:(?:re|aw|sv|antw|fw|fwd|wg|tr|ตอบ|ส่งต่อ)\s*(?:\[\d+\])?\s*[:：]\s*)+/i;
const FALLBACK_WINDOW = 14 * 24 * 60 * 60 * 1000;

export const isReplySubject = (subject) => /^\s*(?:re|aw|sv|antw|ตอบ)\s*(?:\[\d+\])?\s*[:：]/i.test(subject ?? '');
export const baseSubject = (subject) => (subject ?? '').replace(PREFIX, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Message-IDs named in References and In-Reply-To, without duplicates. */
export function linkedIds(references, inReplyTo) {
  return [...new Set(`${references ?? ''} ${inReplyTo ?? ''}`.match(/<[^<>\s]+>/g) ?? [])];
}

/**
 * Last resort for mail programs that drop the reply headers: same subject,
 * starts with "Re:", shares an outside address, and close in time.
 * Older mail is loaded newest first, so the original can also arrive after its reply.
 * @param {Array<{conversationId:number, subjectKey:string, reply:boolean, addresses:string[], receivedAt:number}>} candidates newest first
 */
export function matchBySubject(message, candidates, self) {
  const key = baseSubject(message.subject);
  if (!key) return null;
  const reply = isReplySubject(message.subject);
  const mine = new Set([message.from, ...message.to].filter((a) => a && a !== self));
  const hit = candidates.find((c) =>
    c.subjectKey === key &&
    (reply || (c.reply && c.receivedAt >= message.receivedAt)) &&
    Math.abs(message.receivedAt - c.receivedAt) <= FALLBACK_WINDOW &&
    c.addresses.some((a) => mine.has(a)));
  return hit?.conversationId ?? null;
}
