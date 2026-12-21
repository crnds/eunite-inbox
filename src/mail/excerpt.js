// A short piece of a mail's text around the first word searched for, so a result found in the mail text
// shows why it was found. Pure. The text is never stored: it goes to the page with the search results only.

/**
 * @param {string} text the mail's plain text
 * @param {string[]} terms the words searched for, lower case
 * @param {number} width about how many characters to keep
 */
export function excerpt(text, terms = [], width = 160) {
  // Quoted earlier mail repeats the thread: the mail's own text first (no "> " lines, nothing after "On … wrote:"),
  // the whole text only when the word is found in the quoted part alone.
  const whole = String(text ?? '');
  const own = whole.split(/\r?\n/).filter((line) => !line.trimStart().startsWith('>')).join('\n')
    .split(/^(?:On .{4,200} wrote:|-----\s*Original Message\s*-----)\s*$/im)[0];
  const found = (body) => { const lower = body.toLowerCase(); return terms.filter(Boolean).map((term) => lower.indexOf(term.toLowerCase())).filter((i) => i >= 0); };
  let flat = own.replace(/\s+/g, ' ').trim();
  let hits = found(flat);
  if (!hits.length) {
    const all = whole.replace(/\s+/g, ' ').trim();
    const inAll = found(all);
    if (inAll.length || !flat) [flat, hits] = [all, inAll];
  }
  if (!flat) return '';
  const at = hits.length ? Math.min(...hits) : 0;
  let start = Math.max(0, at - Math.round(width / 3));
  if (start > 0) { const space = flat.indexOf(' ', start); start = space >= 0 && space < at ? space + 1 : start; }
  let end = Math.min(flat.length, start + width);
  if (end < flat.length) { const space = flat.lastIndexOf(' ', end); end = space > Math.max(start, at) ? space : end; }
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}
