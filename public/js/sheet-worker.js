// Reads an Excel file with SheetJS, away from the page: a bad file can stop this worker, never the window (sheet-viewer.js ends
// it after a while). Only plain texts, numbers and colours go back; macros and formulas are not run, a formula shows its saved result.
import { read, utils, SSF } from '../vendor/office/sheetjs.mjs';
import { decodeText, readTable } from './csv.js';

const MAX_ROWS = 5000;
const MAX_COLUMNS = 200;
const COLUMN = 64; // Excel's own width and height, in px
const ROW = 20;
const LETTER = 7; // widths in the file count letters of this many px (Calibri 11, Excel's default)
const DIGIT = 7.5; // about one letter of a cell's text
const PADDING = 13;
/** The English and Thai names of the months or weekdays (January 2023 starts on a Sunday). */
const names = (part, style, count) => Array.from({ length: count }, (_, i) => (part === 'month' ? Date.UTC(2023, i, 1) : Date.UTC(2023, 0, 1 + i)))
  .map((day) => ['en', 'th'].map((lang) => new Date(day).toLocaleDateString(lang, { [part]: style, timeZone: 'UTC' })));
const THAI = { mmmm: names('month', 'long', 12), mmm: names('month', 'short', 12), dddd: names('weekday', 'long', 7), ddd: names('weekday', 'short', 7) };
let book = null;

/**
 * A number as its format says, with what SheetJS leaves out of Excel's dates: the system's short date (it writes the American
 * order), and in Thai formats the Buddhist year ([$-107…], the calendar in the code) and the Thai names ([$-…41E]).
 */
function numberText(cell) {
  let format = String(cell.z ?? 'General').replace(/^m\/d\/yy(?=$| h)/, 'dd/mm/yyyy');
  const code = /\[\$-([0-9a-f]+)\]/i.exec(format)?.[1].padStart(8, '0').toLowerCase();
  if (code?.slice(2, 4) === '07') format = format.replace(/"[^"]*"|\\.|\[[^\]]*\]|y+/gi, (part) => (/^y/i.test(part) ? 'b'.repeat(part.length > 2 ? 4 : 2) : part));
  const text = SSF.format(format, cell.v, { date1904: !!book.Workbook?.WBProps?.date1904 });
  const part = code?.endsWith('41e') && ['mmmm', 'mmm', 'dddd', 'ddd'].filter((p) => new RegExp(`(^|[^${p[0]}])${p}($|[^${p[0]}])`, 'i').test(format));
  return (part || []).reduce((done, p) => THAI[p].reduce((all, [english, thai]) => all.replace(english, thai), done), text);
}
function textOf(cell) {
  if (!cell || cell.t === 'z' || cell.v === undefined) return '';
  try { return cell.t === 'n' ? numberText(cell) : utils.format_cell(cell); } catch { return String(cell.v); }
}
const fillOf = (cell) => (cell?.s?.patternType === 'solid' && /^[0-9a-f]{6}$/i.test(cell.s.fgColor?.rgb ?? '') ? `#${cell.s.fgColor.rgb.toLowerCase()}` : null);

/** A .csv or .tsv file as a workbook with one sheet of texts, its columns as wide as what is in them. */
function bookOfTable(name, text) {
  const rows = readTable(text, MAX_ROWS + 1);
  const widths = [];
  const data = rows.map((row) => row.map((v, c) => {
    if (!v) return undefined;
    widths[c] = Math.max(widths[c] ?? 0, ...v.split('\n', 50).map((line) => line.length));
    return { t: 's', v, right: /^[-+]?(0|[1-9]\d*|[1-9]\d{0,2}(,\d{3})+)(\.\d+)?%?$/.test(v) }; // 00123 is a number of someone, not an amount
  }));
  const last = Math.max(0, ...rows.map((row) => row.length - 1));
  const sheet = { '!data': data, '!cols': Array.from(widths, (length) => ({ width: Math.min(400, Math.max(COLUMN, (length ?? 0) * DIGIT + PADDING)) / LETTER })) };
  if (rows.length) sheet['!ref'] = utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: last } });
  return { SheetNames: [name], Sheets: { [name]: sheet } };
}

/** What the page needs to draw a sheet: visible columns { name, width } and rows { number, height, cells }. */
function sheetOf(name) {
  const sheet = book.Sheets[name];
  const ref = sheet?.['!ref'];
  if (!ref || !sheet['!data']) return { columns: [], rows: [] };
  const [used, full] = [utils.decode_range(ref), utils.decode_range(sheet['!fullref'] ?? ref)];
  const data = sheet['!data'];
  const merges = (sheet['!merges'] ?? []).filter((m) => m.s.r < MAX_ROWS && m.s.c < MAX_COLUMNS);
  // Sheets often claim rows and columns that hold nothing: the grid ends after the last that does.
  let [lastRow, lastColumn] = [-1, -1];
  const count = Math.min(used.e.r + 1, MAX_ROWS);
  const texts = [];
  for (let r = 0; r < count; r += 1) {
    texts.push([]);
    for (let c = 0; c <= Math.min(used.e.c, MAX_COLUMNS - 1); c += 1) {
      const cell = data[r]?.[c];
      const text = textOf(cell);
      texts[r][c] = text;
      if (text || fillOf(cell)) { lastRow = r; lastColumn = Math.max(lastColumn, c); }
    }
  }
  if (lastRow < 0) return { columns: [], rows: [] };
  const hiddenRow = (r) => !!sheet['!rows']?.[r]?.hidden;
  const hiddenColumn = (c) => !!sheet['!cols']?.[c]?.hidden;
  const shownRows = Array.from({ length: lastRow + 1 }, (_, r) => r).filter((r) => !hiddenRow(r));
  const shownColumns = Array.from({ length: lastColumn + 1 }, (_, c) => c).filter((c) => !hiddenColumn(c));

  // A merged block is one cell, at its first row and column that show, with the text of its corner.
  const blocks = new Map();
  const covered = new Set();
  for (const { s, e } of merges) {
    const rows = shownRows.filter((r) => r >= s.r && r <= e.r);
    const columns = shownColumns.filter((c) => c >= s.c && c <= e.c);
    if (!rows.length || !columns.length) continue;
    for (const r of rows) for (const c of columns) covered.add(r * MAX_COLUMNS + c);
    blocks.set(rows[0] * MAX_COLUMNS + columns[0], { from: s, rows: rows.length, columns: columns.length });
  }

  const widths = new Map(shownColumns.map((c) => [c, Math.min(800, Math.max(12, Math.round(sheet['!cols']?.[c]?.width * LETTER || COLUMN)))]));
  // A number cut short would read as another number, so its column grows to hold it.
  for (const r of shownRows) for (const c of shownColumns) if (data[r]?.[c]?.t === 'n' && !covered.has(r * MAX_COLUMNS + c)) widths.set(c, Math.max(widths.get(c), Math.min(300, Math.ceil(texts[r][c].length * DIGIT + PADDING))));

  const rows = shownRows.map((r) => {
    const height = Math.min(600, Math.round(sheet['!rows']?.[r]?.hpt * 4 / 3 || ROW));
    const cells = [];
    shownColumns.forEach((c, i) => {
      const block = blocks.get(r * MAX_COLUMNS + c);
      if (!block && covered.has(r * MAX_COLUMNS + c)) return;
      const [fromRow, fromColumn] = block ? [block.from.r, block.from.c] : [r, c];
      const source = data[fromRow]?.[fromColumn];
      const text = textOf(source);
      const cell = { text };
      const type = source?.t;
      if (text && (type === 'n' || type === 'd' || source.right)) cell.align = 'right';
      if (text && (type === 'b' || type === 'e')) cell.align = 'center';
      const fill = fillOf(source);
      if (fill) cell.fill = fill;
      if (block?.rows > 1) cell.rows = block.rows;
      if (block?.columns > 1) cell.columns = block.columns;
      // As in Excel: a tall row wraps its text; in a low one the text runs on over the empty cells after it.
      if (text.includes('\n') || height > ROW * 1.6 || block?.rows > 1) cell.wrap = true;
      else if (type === 's' && !block && text.length * DIGIT + PADDING > widths.get(c)) {
        let room = widths.get(c);
        for (let next = i + 1; next < shownColumns.length && !texts[r][shownColumns[next]] && !fillOf(data[r]?.[shownColumns[next]]) && !covered.has(r * MAX_COLUMNS + shownColumns[next]); next += 1) room += widths.get(shownColumns[next]);
        cell.room = room;
      }
      cells.push(cell);
    });
    return { number: r + 1, height, cells };
  });
  return {
    columns: shownColumns.map((c) => ({ name: utils.encode_col(c), width: widths.get(c) })), rows,
    moreRows: full.e.r >= MAX_ROWS ? MAX_ROWS : 0, moreColumns: full.e.c >= MAX_COLUMNS ? MAX_COLUMNS : 0,
  };
}

addEventListener('message', ({ data }) => {
  try {
    if (data.table) {
      const text = decodeText(new Uint8Array(data.file));
      book = bookOfTable(data.table, text);
      postMessage({ names: book.SheetNames, text });
    } else if (data.file) {
      book = read(data.file, { type: 'array', dense: true, cellStyles: true, cellFormula: false, cellHTML: false, cellText: false, sheetRows: MAX_ROWS + 1 }); // one more, to know that there is more
      const hidden = book.Workbook?.Sheets ?? [];
      postMessage({ names: book.SheetNames.filter((name, i) => !hidden[i]?.Hidden && book.Sheets[name]) });
    } else postMessage({ sheet: sheetOf(data.name) });
  } catch { postMessage({ failed: true }); }
});
