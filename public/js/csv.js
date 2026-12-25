// Reads .csv and .tsv files for the preview (sheet-worker.js). Values stay as they are written: Excel would make 123 of the
// employee number 00123 and 1.10E+12 of an ID card's number, and guess at dates.

/** The text of a file that does not say how it is written: UTF-8, UTF-16 with its mark, or what older Excel saves, Thai or Western. */
export function decodeText(bytes) {
  const as = (label) => new TextDecoder(label).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be');
  const text = as('utf-8');
  const broken = text.split('\ufffd').length - 1;
  if (!broken) return text;
  let [high, beside] = [0, 0];
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] < 0x80) continue;
    high += 1;
    if (bytes[i - 1] >= 0x80 || bytes[i + 1] >= 0x80) beside += 1;
  }
  if (broken < high / 10) return text; // UTF-8 with a fault in it
  return as(beside > high / 2 ? 'windows-874' : 'windows-1252'); // Thai letters stand together, é and ü alone
}

function parse(text, delimiter, limit) {
  const plain = new RegExp(`[^\\r\\n${delimiter.replace(/[\\\]^-]/, '\\$&')}]*`, 'y');
  const rows = [];
  let row = [];
  let at = 0;
  while (at < text.length && rows.length < limit) {
    let value = '';
    if (text[at] === '"') {
      let end = text.indexOf('"', at + 1);
      while (end >= 0 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
      if (end >= 0) { value = text.slice(at + 1, end).replaceAll('""', '"'); at = end + 1; } // never closed: a quote like any letter
    }
    plain.lastIndex = at;
    const [rest] = plain.exec(text);
    at += rest.length;
    row.push((value + rest).replace(/^="([^"]*)"$/, '$1')); // ="00123" is how some programs keep Excel from dropping the zeros
    if (text[at] === delimiter) {
      at += 1;
      if (at < text.length) continue;
      row.push('');
    }
    rows.push(row);
    row = [];
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1;
  }
  return rows;
}

/** The rows of a file, at most `limit`. What stands between its columns is what cuts the most rows into the same number of them. */
export function readTable(text, limit) {
  const said = /^sep=(.)(\r\n|\r|\n|$)/i.exec(text); // a line for Excel only, which does not show it either
  if (said) return parse(text.slice(said[0].length), said[1], limit);
  const start = text.slice(0, 65_536);
  let best = { delimiter: ',', rows: 0 };
  for (const delimiter of ['\t', ';', '|', ',']) { // the comma last: it also stands in numbers
    const lengths = new Map();
    for (const { length } of parse(start, delimiter, 50)) if (length > 1) lengths.set(length, (lengths.get(length) ?? 0) + 1);
    const rows = Math.max(0, ...lengths.values());
    if (rows > best.rows) best = { delimiter, rows };
  }
  return parse(text, best.delimiter, limit);
}
