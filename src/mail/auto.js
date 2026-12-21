// Detects mail nobody is expected to answer, from headers alone.
//
// 0 = written by a person
// 1 = bulk: newsletters and marketing. Can be overruled when the team already
//     wrote in the conversation, because some clients send through CRM tools
//     that add the same headers to personal mail.
// 2 = automatic: bounces, out-of-office replies, no-reply senders.

export const PERSON = 0;
export const BULK = 1;
export const AUTOMATIC = 2;

const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?)([-_.+=]|$)/i;

/** @param {Map<string,string>} headers lower-case name -> value */
export function detectAuto(headers, fromAddress = '') {
  const value = (name) => (headers.get(name) ?? '').trim().toLowerCase();

  const submitted = value('auto-submitted');
  if (submitted && !submitted.startsWith('no')) return AUTOMATIC;
  if (headers.has('return-path') && value('return-path').replace(/\s/g, '') === '<>') return AUTOMATIC;
  if (headers.has('x-autoreply') || headers.has('x-autorespond')) return AUTOMATIC;
  const precedence = value('precedence');
  if (precedence === 'auto_reply') return AUTOMATIC;
  if (NO_REPLY.test(fromAddress.split('@')[0])) return AUTOMATIC;

  if (precedence === 'bulk' || precedence === 'junk') return BULK;
  // A List-Post address means a discussion list (e.g. a Google Group), where people write to people.
  if (headers.has('list-unsubscribe') && !headers.has('list-post')) return BULK;
  return PERSON;
}

/** Parses a raw header block into a Map, joining folded lines. First occurrence wins. */
export function parseHeaders(raw) {
  const headers = new Map();
  const text = (raw ?? '').toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
  for (const line of text.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return headers;
}
