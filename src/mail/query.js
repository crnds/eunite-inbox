// Search words and filters, as typed in the search box:
//   from:kim  to:ann  subject:invoice  has:attachment  is:unread  after:2026-01-31  before:2026-03-01
//   tag:VIP  in:new|waiting|responded|done|other|snoozed   "two words"
const KEYS = new Set(['from', 'to', 'subject', 'has', 'is', 'after', 'before', 'tag', 'in']);
const DAY = 24 * 60 * 60 * 1000;

/** @returns {{words:string[], from?:string, to?:string, subject?:string, attachment?:boolean, unread?:boolean, after?:number, before?:number, tag?:string, in?:string, terms:string[]}} */
export function parseQuery(text) {
  const query = { words: [] };
  for (const [, key, quoted, plain] of String(text ?? '').matchAll(/(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)) {
    const value = (quoted ?? plain ?? '').trim();
    const name = key?.toLowerCase();
    if (!value) continue;
    if (!name || !KEYS.has(name)) { query.words.push(key ? `${key}:${value}` : value); continue; }
    const lower = value.toLowerCase();
    if (name === 'has') { if (/^attach/.test(lower)) query.attachment = true; else query.words.push(`has:${value}`); }
    else if (name === 'is') { if (lower === 'unread') query.unread = true; else if (lower === 'read') query.unread = false; else query.words.push(`is:${value}`); }
    else if (name === 'after' || name === 'before') {
      const time = Date.parse(value);
      if (Number.isNaN(time)) query.words.push(`${name}:${value}`);
      else query[name] = name === 'before' ? time : time + (/^\d{4}-\d{2}-\d{2}$/.test(value) ? DAY : 0);
    } else query[name] = lower;
  }
  query.words = query.words.map((w) => w.toLowerCase());
  query.terms = [...query.words, query.from, query.to, query.subject].filter((t) => t && t !== 'me');
  return query;
}

/** Whether the query asks for anything only this app knows (tags, categories), which the mail server cannot search. */
export const localOnly = (q) => !!(q.tag || q.in);
