// Search words and filters, as typed in the search box:
//   from:kim  to:ann  subject:invoice  has:attachment  is:unread  after:2026-01-31  before:2026-03-01
//   date:2026-12-17  date:2026-12-01..2026-12-17  tag:VIP  group:HRBP  in:new|waiting|responded|done|other|snoozed  "two words"
// Dates may also be typed as they are written: 17 Dec, Dec 17, 17/12/2026, 2026-12-17, 17 ธ.ค. 2569, Dec 2026 (a month),
// and two of them make a range: 1/12/2026 - 17/12/2026. Days are local days; with no year, the last such day.
const KEYS = new Set(['from', 'to', 'subject', 'has', 'is', 'after', 'before', 'date', 'tag', 'group', 'in']);
const DAY = 24 * 60 * 60 * 1000;

// Month names: English in full and short, Thai in full and short (with or without the dots).
const MONTH_NAMES = [
  ['january', 'jan', 'มกราคม', 'ม.ค.'], ['february', 'feb', 'กุมภาพันธ์', 'ก.พ.'], ['march', 'mar', 'มีนาคม', 'มี.ค.'],
  ['april', 'apr', 'เมษายน', 'เม.ย.'], ['may', 'พฤษภาคม', 'พ.ค.'], ['june', 'jun', 'มิถุนายน', 'มิ.ย.'],
  ['july', 'jul', 'กรกฎาคม', 'ก.ค.'], ['august', 'aug', 'สิงหาคม', 'ส.ค.'], ['september', 'sept', 'sep', 'กันยายน', 'ก.ย.'],
  ['october', 'oct', 'ตุลาคม', 'ต.ค.'], ['november', 'nov', 'พฤศจิกายน', 'พ.ย.'], ['december', 'dec', 'ธันวาคม', 'ธ.ค.'],
];
const MONTH = new Map(MONTH_NAMES.flatMap((names, i) => names.flatMap((n) => [[n, i], [n.replace(/\./g, ''), i]])));
const monthOf = (name) => MONTH.get(name.toLowerCase().replace(/\.$/, '')) ?? MONTH.get(name.toLowerCase().replace(/\./g, ''));
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MONTHS = `(?:${[...MONTH.keys()].sort((a, b) => b.length - a.length).map(escape).join('|')})\\.?`;
const EDGE_BEFORE = '(?<![\\p{L}\\p{M}\\p{N}./-])';
const EDGE_AFTER = '(?![\\p{L}\\p{M}\\p{N}]|[./-]\\p{N})';
const D = '(\\d{1,2})(?:st|nd|rd|th)?';
const Y = '(\\d{4}|\\d{2})';
// Each: a pattern and how its parts give [year, month (0-11), day]; no day means the whole month.
const DATE_FORMS = [
  [`(\\d{4})-(\\d{1,2})-(\\d{1,2})`, (y, m, d) => [y, +m - 1, +d]],
  [`(\\d{1,2})/(\\d{1,2})(?:/${Y})?`, (d, m, y) => [y, +m - 1, +d]],
  [`(\\d{1,2})\\.(\\d{1,2})\\.${Y}`, (d, m, y) => [y, +m - 1, +d]],
  [`${D}\\s*(${MONTHS})(?:\\s*,?\\s*${Y})?`, (d, m, y) => [y, monthOf(m), +d]],
  [`(${MONTHS})\\s*${D}(?:\\s*,\\s*|\\s+)?(\\d{4})?`, (m, d, y) => [y, monthOf(m), +d]],
  [`(${MONTHS})\\s*(\\d{4})`, (m, y) => [y, monthOf(m)]],
].map(([form, read]) => [new RegExp(`${EDGE_BEFORE}${form}${EDGE_AFTER}`, 'giu'), read]);
const JOINERS = new Set(['-', '–', '—', 'to', '..', 'ถึง', 'และ']);

/** The year as written (none, 2 or 4 digits, Christian or Buddhist), as a Christian year. */
function fullYear(text, fallback) {
  if (!text) return fallback;
  let year = +text;
  if (text.length === 2) year = 2000 + year > fallback + 1 ? 2500 + year : 2000 + year;
  return year > 2400 ? year - 543 : year;
}

/** [start, end) of a written day or month in local time, or null if it is not a real date. */
function span([yearText, month, day], now) {
  if (month === undefined || month < 0 || month > 11) return null;
  const today = new Date(now);
  let year = fullYear(yearText, today.getFullYear());
  const make = (y) => (day === undefined ? [new Date(y, month, 1), new Date(y, month + 1, 1)] : [new Date(y, month, day), new Date(y, month, day + 1)]);
  let [start, end] = make(year);
  if (day !== undefined && start.getDate() !== day) return null; // 31/02
  if (!yearText && start.getTime() > now) [start, end] = make(year -= 1); // no year: the last such day, not one to come
  return [start.getTime(), end.getTime()];
}

/** A single date as one word (2026-12-17, 17/12/2026, …): [start, end), or null. */
function wordSpan(text, now) {
  for (const [pattern, read] of DATE_FORMS) {
    pattern.lastIndex = 0;
    const found = pattern.exec(text);
    if (found && found.index === 0 && found[0].length === text.length) return span(read(...found.slice(1)), now);
  }
  return null;
}

/** Takes the dates out of the text: the text left, and the earliest start and latest end of the dates found. */
function takeDates(text, now) {
  const found = [];
  let rest = text;
  for (const [pattern, read] of DATE_FORMS) {
    rest = rest.replace(pattern, (whole, ...parts) => {
      const range = span(read(...parts.slice(0, -2)), now);
      if (!range) return whole;
      found.push(range);
      return ' \u0000 ';
    });
  }
  if (!found.length) return { rest: text };
  // "1/12/2026 - 17/12/2026": the word between two dates goes with them.
  rest = rest.replace(/\u0000\s+(\S+)\s+(?=\u0000)/g, (whole, between) => (JOINERS.has(between.toLowerCase()) ? '\u0000 ' : whole)).replace(/\u0000/g, ' ');
  return { rest, after: Math.min(...found.map(([start]) => start)), before: Math.max(...found.map(([, end]) => end)) };
}

/**
 * @param {string} text what was typed
 * @param {number} now for dates written without a year
 * @returns {{words:string[], from?:string, to?:string, subject?:string, attachment?:boolean, unread?:boolean, after?:number, before?:number, tag?:string, group?:string, in?:string, terms:string[]}}
 */
export function parseQuery(text, now = Date.now()) {
  const query = { words: [] };
  const narrow = (after, before) => {
    if (after !== undefined) query.after = Math.max(query.after ?? -Infinity, after);
    if (before !== undefined) query.before = Math.min(query.before ?? Infinity, before);
  };
  const plainParts = [];
  for (const [whole, key, quoted, plain] of String(text ?? '').matchAll(/(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)) {
    const value = (quoted ?? plain ?? '').trim();
    const name = key?.toLowerCase();
    if (!value) continue;
    if (!name || !KEYS.has(name)) { plainParts.push(quoted !== undefined ? `"${key ? `${key}:` : ''}${value}"` : key ? whole : value); continue; }
    const lower = value.toLowerCase();
    if (name === 'has') { if (/^attach/.test(lower)) query.attachment = true; else query.words.push(`has:${value}`); }
    else if (name === 'is') { if (lower === 'unread') query.unread = true; else if (lower === 'read') query.unread = false; else query.words.push(`is:${value}`); }
    else if (name === 'date') {
      const [from, to = from] = value.includes('..') ? value.split('..') : [value];
      const first = from && wordSpan(from, now);
      const last = to && wordSpan(to, now);
      if ((from && !first) || (to && !last)) query.words.push(`date:${value}`);
      else narrow(first?.[0], last?.[1]);
    } else if (name === 'after' || name === 'before') {
      const day = /^\d{4}-\d{1,2}-\d{1,2}$/.test(value) ? wordSpan(value, now) : null;
      const time = day ? day[0] : Date.parse(value);
      if (Number.isNaN(time)) query.words.push(`${name}:${value}`);
      else if (name === 'before') narrow(undefined, time);
      else narrow(day ? day[1] : time, undefined);
    } else query[name] = lower;
  }
  // Dates written in the words themselves; what is left are words.
  const { rest, after, before } = takeDates(plainParts.join(' '), now);
  narrow(after, before);
  for (const [, quoted, plain] of rest.matchAll(/"([^"]*)"|(\S+)/g)) if ((quoted ?? plain).trim()) query.words.push((quoted ?? plain).trim());
  query.words = query.words.map((w) => w.toLowerCase());
  query.terms = [...query.words, query.from, query.to, query.subject].filter((t) => t && t !== 'me');
  return query;
}

/** Whether the query asks for anything only this app knows (tags, groups, categories), which the mail server cannot search. */
export const localOnly = (q) => !!(q.tag || q.group || q.in);
