// Which attachments may be previewed, the check of Excel and Word files before they are shown, and how a sheet is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkOffice, previewOf } from '../../src/mail/preview.js';
import { decodeText, readTable } from '../../public/js/csv.js';
import { cell, docx, pack, paragraph, xlsx } from '../tools/office.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const sheet = (rows, more = {}) => ({ name: 'Sheet1', rows, ...more });
const row = (n, cells, more = '') => `<row r="${n}"${more}>${cells}</row>`;

test('a file is previewed only when its name, its declared type and its first bytes agree', () => {
  const kind = (filename, contentType, content = 'PK\x03\x04') => previewOf({ filename, contentType, content: Buffer.from(content, 'latin1') })?.kind ?? null;
  assert.equal(kind('Salaries.XLSX', XLSX), 'sheet');
  assert.equal(kind('a.docx', DOCX), 'document');
  for (const type of ['application/octet-stream', 'application/zip', 'application/vnd.ms-excel']) assert.equal(kind('a.xlsx', type), 'sheet', type);
  assert.equal(kind('a.xlsx', DOCX), null, 'name and type disagree');
  assert.equal(kind('a.docx', 'text/html'), null);
  assert.equal(kind('a.xlsx', XLSX, '\xd0\xcf\x11\xe0'), null, 'with a password: not a zip');
  for (const name of ['a.xls', 'a.doc', 'a.xlsm', 'a.docm', 'a.ppt', 'a.pptx', 'a.zip', 'a.svg', 'html', 'xlsx.exe']) assert.equal(kind(name, 'application/octet-stream'), null, name);
  assert.equal(kind('a.pdf', 'application/octet-stream', '%PDF-1.7'), 'pdf');
  assert.equal(kind('a.pdf', 'application/pdf', '<html>'), null);
  assert.equal(kind('a.png', 'application/octet-stream'), 'image');
  for (const [name, type] of [['page.html', 'text/html'], ['a.js', 'application/javascript'], ['a.ts', 'video/mp2t'], ['a.css', 'text/css'], ['README.md', 'application/octet-stream'], ['a.json', 'application/json'], ['a.xml', 'text/xml'], ['a.sql', 'application/sql']]) {
    assert.deepEqual(previewOf({ filename: name, contentType: type, content: Buffer.from('<script>') }), { kind: 'text', type: 'text/plain; charset=utf-8' }, `${name}: read as plain text`);
  }
  assert.equal(kind('a.js', 'text/javascript', 'MZ\0\0'), null, 'not text after all');
  assert.equal(kind('a.svg', 'image/svg+xml', '<svg>'), null);
  for (const name of ['a.csv', 'a.TSV']) assert.equal(kind(name, 'application/vnd.ms-excel', 'a,b'), 'table');
  assert.equal(kind('a.csv', 'text/csv', '\xff\xfea\0'), 'table', 'UTF-16');
  assert.equal(kind('a.csv', 'text/csv', 'PK\0'), null);
  assert.equal(previewOf({ filename: 'a.csv', contentType: 'text/csv' }).type, 'text/plain; charset=utf-8', 'never as another text type');
});

test('an Excel or Word file is refused when it is damaged, is something else or unpacks to too much, whatever size it claims', async () => {
  const good = await xlsx([sheet(row(1, cell('A1', 'Hello')))]);
  await checkOffice(good, 'sheet');
  await checkOffice(await docx(paragraph('Hello')), 'document');
  await assert.rejects(checkOffice(good, 'document'), /damaged/);
  await assert.rejects(checkOffice(good.subarray(0, good.length - 30), 'sheet'), /damaged/);
  await assert.rejects(checkOffice(Buffer.from('PK\x03\x04 and nothing more'), 'sheet'), /damaged/);
  const broken = Buffer.from(good);
  broken.fill(0xff, 80, 200);
  await assert.rejects(checkOffice(broken, 'sheet'), { statusCode: 422 });

  const bomb = await pack({ 'xl/workbook.xml': Buffer.alloc(120 * 1024 * 1024) });
  assert.ok(bomb.length < 1024 * 1024);
  const directory = bomb.lastIndexOf('PK\x01\x02', undefined, 'latin1');
  for (let at = directory; at >= 0; at = at ? bomb.lastIndexOf('PK\x01\x02', at - 1, 'latin1') : -1) bomb.writeUInt32LE(10, at + 24);
  await assert.rejects(checkOffice(bomb, 'sheet'), /too large/);
  await assert.rejects(checkOffice(await pack({ 'word/document.xml': Buffer.alloc(21 * 1024 * 1024, 'a') }), 'document'), /too large/, 'a Word file is drawn in the page itself');
  await assert.rejects(checkOffice(await pack(Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`xl/${i}`, '']))), 'sheet'), /too large/);
});

// The worker as the page uses it, with this thread standing in for its two ends.
let answer; let receive;
globalThis.addEventListener = (_type, listener) => { receive = listener; };
globalThis.postMessage = (message) => { answer = message; };
const ask = (data) => { receive({ data }); return answer; };
await import('../../public/js/sheet-worker.js');

test('a sheet is read as Excel shows it: formats, dates, hidden parts, merged cells, fills', async () => {
  const formats = [0, 4, 14, '[$-1070000]d/mm/yyyy;@', '[$-41E]d mmmm yyyy', '0.0%', 22];
  const on = (index, fill = 0) => ({ format: index, fill });
  const file = await xlsx([
    sheet([
      row(1, cell('A1', 'Payroll report for December, all branches') + cell('D1', 'Total')),
      row(2, cell('A2', 1234567.5, on(1)) + cell('B2', 46381, on(2)) + cell('C2', 46381, on(3)) + cell('D2', 46381, on(4))),
      row(3, cell('A3', 'secret'), ' hidden="1"'),
      row(4, cell('A4', 0.125, on(5)) + cell('B4', 'Heading', on(0, 1)) + cell('C4', null, on(0, 1)) + cell('E4', 'hidden column')),
      row(5, cell('A5', 'Long text that wraps in a tall row'), ' ht="60" customHeight="1"') + row(6, cell('A6', 46381.5, on(6))),
    ].join(''), { before: '<cols><col min="2" max="2" width="20" customWidth="1"/><col min="5" max="5" width="9" hidden="1"/></cols>', after: '<mergeCells count="1"><mergeCell ref="B4:C5"/></mergeCells>' }),
    { name: 'Hidden one', hidden: true, rows: row(1, cell('A1', 'x')) }, { name: 'ว่าง', rows: '' },
  ], { formats });
  assert.deepEqual(ask({ file }), { names: ['Sheet1', 'ว่าง'] });
  const { sheet: s } = ask({ name: 'Sheet1' });
  assert.deepEqual(s.columns.map((c) => c.name), ['A', 'B', 'C', 'D']);
  assert.ok(s.columns[1].width > 130, 'the width of the file');
  assert.deepEqual(s.rows.map((r) => r.number), [1, 2, 4, 5, 6]);
  const [first, second, fourth, fifth, sixth] = s.rows.map((r) => r.cells);
  assert.equal(first[0].room, s.columns.slice(0, 3).reduce((sum, c) => sum + c.width, 0), 'text runs on over the empty cells after it');
  assert.deepEqual(second.map((c) => c.text), ['1,234,567.50', '25/12/2026', '25/12/2569', '25 ธันวาคม 2026']);
  assert.ok(second.every((c) => c.align === 'right'));
  assert.ok(s.columns[0].width >= '1,234,567.50'.length * 7, 'a number is never cut short');
  assert.deepEqual(fourth, [{ text: '12.5%', align: 'right' }, { text: 'Heading', fill: '#1f3a5f', rows: 2, columns: 2, wrap: true }, { text: '' }]);
  assert.equal(fifth.length, 2, 'the merged block takes the other cells');
  assert.equal(fifth[0].wrap, true);
  assert.equal(sixth[0].text, '25/12/2026 12:00');
  assert.deepEqual([s.moreRows, s.moreColumns], [0, 0]);
  assert.deepEqual(ask({ name: 'ว่าง' }).sheet.rows, []);
  assert.deepEqual(ask({ file: Buffer.from('PK\x03\x04') }), { failed: true });
});

test('a long sheet stops at 5,000 rows and says so', async () => {
  ask({ file: await xlsx([sheet(Array.from({ length: 5200 }, (_, i) => row(i + 1, cell(`A${i + 1}`, i + 1))).join(''))]) });
  const { sheet: s } = ask({ name: 'Sheet1' });
  assert.equal(s.rows.length, 5000);
  assert.deepEqual([s.moreRows, s.moreColumns], [5000, 0]);
});

test('the Office previews use the libraries that package.json names (if not: npm run vendor:office)', () => {
  const root = path.join(import.meta.dirname, '../..');
  const wanted = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).devDependencies;
  const version = readFileSync(path.join(root, 'public/vendor/office/VERSION'), 'utf8');
  assert.equal(version, `xlsx ${/xlsx-([\d.]+)\.tgz$/.exec(wanted.xlsx)[1]}\ndocx-preview ${wanted['docx-preview']}\njszip ${wanted.jszip}\n`);
});

test('a CSV file is cut into its cells as Excel does, whatever stands between them', () => {
  const read = (text) => readTable(text, 100);
  assert.deepEqual(read('a,b\r\n"x, ""y""\nz",2\r\n\r\n,'), [['a', 'b'], ['x, "y"\nz', '2'], [''], ['', '']]);
  assert.deepEqual(read('a;b\n1,5;2,5\n3,5;4,5\n'), [['a', 'b'], ['1,5', '2,5'], ['3,5', '4,5']], 'commas in the numbers');
  assert.deepEqual(read('Report, all\na\tb\n1\t2'), [['Report, all'], ['a', 'b'], ['1', '2']]);
  assert.deepEqual(read('Sep=|\na|b,c'), [['a', 'b,c']]);
  assert.deepEqual(read('="00123",5" pipe,"open\nx,y,z'), [['00123', '5" pipe', '"open'], ['x', 'y', 'z']], 'a quote that never ends does not take the rest of the file');
  assert.deepEqual(read('one\rtwo'), [['one'], ['two']]);
  assert.deepEqual(read(''), []);
  assert.equal(readTable('a,b\n'.repeat(20), 7).length, 7);
});

test('a CSV file is read in the writing it was saved in', () => {
  const thai = Buffer.concat([Buffer.from('1,'), Buffer.from([0xca, 0xc1, 0xaa, 0xd2, 0xc2])]);
  assert.equal(decodeText(thai), '1,สมชาย', 'older Thai Excel');
  assert.equal(decodeText(Buffer.from('José,Zoë', 'latin1')), 'José,Zoë');
  assert.equal(decodeText(Buffer.from('\ufeffสมชาย')), 'สมชาย');
  assert.equal(decodeText(Buffer.from('\ufeffสมชาย', 'utf16le')), 'สมชาย');
  assert.equal(decodeText(Buffer.concat([Buffer.from('สมชาย ใจดี'), Buffer.from([0xe0])])), 'สมชาย ใจดี\ufffd', 'one fault does not change the rest');
});

test('a CSV file becomes one sheet; numbers keep their zeros and digits', () => {
  const text = 'ID,Name,Net pay,Card,Start\n00123,Somchai,"9,876.50",1101700200301,01/02/2026\n';
  const { buffer } = new Uint8Array(Buffer.from(text));
  assert.deepEqual(ask({ file: buffer, table: 'staff' }), { names: ['staff'], text });
  const { sheet: s } = ask({ name: 'staff' });
  assert.deepEqual(s.rows[1].cells.map((c) => c.text), ['00123', 'Somchai', '9,876.50', '1101700200301', '01/02/2026']);
  assert.deepEqual(s.rows[1].cells.map((c) => c.align ?? 'left'), ['left', 'left', 'right', 'right', 'left']);
  assert.ok(s.columns[3].width > s.columns[0].width && s.columns.every((c) => c.width >= 64), 'columns fit what is in them');
  ask({ file: new Uint8Array(Buffer.from('a,b\n'.repeat(5100))).buffer, table: 'x' });
  const long = ask({ name: 'x' }).sheet;
  assert.deepEqual([long.rows.length, long.moreRows], [5000, 5000]);
  ask({ file: new ArrayBuffer(0), table: 'x' });
  assert.deepEqual(ask({ name: 'x' }).sheet.rows, []);
});
