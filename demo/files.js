// The sample attachments, made in the browser when they are opened: real PDF, Excel, Word, CSV, picture and zip files,
// so previews, downloads and thumbnails work as they do with a client's own. `c` is the conversation they belong to (mails.js).
const bytes = (text) => new TextEncoder().encode(text);
const latin = (text) => Uint8Array.from(text, (ch) => (ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63));
const xml = (s) => String(s).replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- zip, which Excel and Word files are too ----

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (data) => { let c = ~0; for (const b of data) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
/** Numbers as little-endian bytes: [value, size], … */
const pack = (...fields) => Uint8Array.from(fields.flatMap(([value, size]) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255)));

/** A plain zip (stored). @param {[name: string, content: Uint8Array | string][]} files */
export function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = typeof content === 'string' ? bytes(content) : content;
    const title = bytes(name);
    const about = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [0x5a21, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [title.length, 2], [0, 2]];
    const local = pack([0x04034b50, 4], ...about);
    parts.push(local, title, data);
    central.push(pack([0x02014b50, 4], [20, 2], ...about, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), title);
    offset += local.length + title.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  return new Blob([...parts, ...central, pack([0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2])], { type: 'application/zip' });
}

// ---- Excel ----

const HEAD = 1; const MONEY = 2; const TOTAL = 3; const DATE = 4; const MARK = 5; const BOLD = 6;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const START = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const STYLES = `${START}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0A2540"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="4" applyNumberFormat="1"/><xf numFmtId="4" fontId="2" fillId="3" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="14" applyNumberFormat="1"/><xf fillId="4" applyFill="1"/><xf fontId="2" applyFont="1"/></cellXfs></styleSheet>`;
const letter = (i) => (i > 25 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const serial = (time) => Math.floor(time / 86_400_000) + 25569;

/** @param {{name: string, widths: number[], rows: any[][]}[]} sheets a cell is a value or [value, style] */
function xlsx(sheets) {
  const cell = (given, column, row) => {
    const [value, style = 0] = Array.isArray(given) ? given : [given];
    if (value === null || value === undefined) return '';
    const at = `r="${letter(column)}${row + 1}" s="${style}"`;
    return typeof value === 'number' ? `<c ${at}><v>${value}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  };
  return new Blob([zip([
    ['[Content_Types].xml', `${START}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${XLSX}.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${START}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${START}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELS}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${START}<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${START}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${s.widths.map((w, n) => `<col min="${n + 1}" max="${n + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((row, y) => `<row r="${y + 1}">${row.map((v, x) => cell(v, x, y)).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ])], { type: XLSX });
}

// ---- Word ----

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** @param {[kind: 'title'|'h'|'p'|'li'|'table', content: any][]} blocks */
function docx(blocks) {
  const run = (text, { size = 22, bold = false, color = '0A2540' } = {}) => `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Sarabun"/>${bold ? '<w:b/><w:bCs/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  const paragraph = (inside, { before = 0, after = 140, left = 0 } = {}) => `<w:p><w:pPr><w:spacing w:before="${before}" w:after="${after}"/><w:ind w:left="${left}"/></w:pPr>${inside}</w:p>`;
  const line = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="B6C2D1"/>`;
  const draw = {
    title: (text) => paragraph(run(text, { size: 40, bold: true }), { after: 240 }),
    h: (text) => paragraph(run(text, { size: 26, bold: true, color: '063AE9' }), { before: 200 }),
    p: (text) => paragraph(run(text)),
    li: (text) => paragraph(run(`•  ${text}`), { left: 360, after: 70 }),
    table: (rows) => `<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${rows[0].map(() => `<w:gridCol w:w="${Math.floor(9600 / rows[0].length)}"/>`).join('')}</w:tblGrid>${rows.map((row, y) => `<w:tr>${row.map((text) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9600 / row.length)}" w:type="dxa"/>${y ? '' : '<w:shd w:val="clear" w:color="auto" w:fill="DBEAFE"/>'}</w:tcPr>${paragraph(run(text, { bold: !y, size: 20 }), { before: 60, after: 60, left: 80 })}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>${paragraph('')}`,
  };
  return new Blob([zip([
    ['[Content_Types].xml', `${START}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${DOCX}.main+xml"/></Types>`],
    ['_rels/.rels', `${START}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${START}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${blocks.map(([kind, content]) => draw[kind](content)).join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1150" w:bottom="1200" w:left="1150" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ])], { type: DOCX });
}

// ---- PDF: A4 pages in Helvetica, which every reader has ----

const WIDTH = { ' ': 278, ',': 278, '.': 278, '-': 333, '(': 333, ')': 333 }; // the rest of a number is 556 wide
/** @param {((page: object) => void)[]} pages each draws one page; y counts from the top */
function pdf(pages) {
  const NAVY = '0.04 0.15 0.25'; const GRAY = '0.36 0.42 0.52';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
    ...['Helvetica', 'Helvetica-Bold'].map((font) => `<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`)];
  pages.forEach((draw, i) => {
    let out = '';
    const page = {
      text(x, y, text, { size = 10, bold = false, right = false, color = NAVY } = {}) {
        const safe = String(text).replace(/[–—]/g, '-').replace(/[“”]/g, '"').replace(/’/g, "'").replace(/฿/g, 'THB ');
        const wide = right ? [...safe].reduce((n, ch) => n + (WIDTH[ch] ?? 556), 0) * size / 1000 : 0;
        out += `BT /F${bold ? 2 : 1} ${size} Tf ${color} rg ${(x - wide).toFixed(1)} ${842 - y} Td (${safe.replace(/[\\()]/g, '\\$&')}) Tj ET\n`;
      },
      soft(x, y, text, o) { page.text(x, y, text, { color: GRAY, ...o }); },
      /** Text over several lines; returns the y below it. */
      block(x, y, text, { letters = 92, ...o } = {}) {
        for (const paragraph of text.split('\n')) {
          let line = '';
          for (const word of paragraph.split(' ')) {
            if (`${line} ${word}`.length > letters) { page.text(x, y, line, o); y += 15; line = word; } else line = line ? `${line} ${word}` : word;
          }
          page.text(x, y, line, o); y += 15;
        }
        return y;
      },
      line(y, from = 50, to = 545) { out += `0.8 0.84 0.89 RG 0.7 w ${from} ${842 - y} m ${to} ${842 - y} l S\n`; },
      box(x, y, w, h, color) { out += `${color} rg ${x} ${842 - y - h} ${w} ${h} re f\n`; },
      foot(text) { page.soft(50, 805, text, { size: 8 }); page.soft(545, 805, `${i + 1} / ${pages.length}`, { size: 8, right: true }); },
    };
    draw(page);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${latin(out).length} >>\nstream\n${out}endstream`);
  });
  let file = '%PDF-1.4\n';
  const starts = objects.map((object, i) => { const at = file.length; file += `${i + 1} 0 obj\n${object}\nendobj\n`; return at; });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;
  return new Blob([latin(file)], { type: 'application/pdf' });
}

/** The head of our own papers. */
const letterhead = (page, title, number) => {
  page.box(50, 46, 26, 26, '0.02 0.23 0.91');
  page.text(84, 64, 'eUnite', { size: 16, bold: true });
  page.text(545 - title.length * 11, 64, title, { size: 16, bold: true });
  page.soft(50, 92, 'Sample document. All names and numbers are invented.', { size: 8 });
  page.soft(545, 92, number, { size: 9, right: true });
  page.line(102);
};
function bill(c, title, number, terms) {
  const items = [['PMS and payroll, monthly fee per employee', c.big, c.rate], ['Mobile time clock', c.big, c.rate / 5], ['Implementation and data import', 1, c.rate * 100], ['Online training, 2 hours', 2, c.rate * 25]];
  const sum = items.reduce((n, [, count, price]) => n + count * price, 0);
  return pdf([(page) => {
    letterhead(page, title, number);
    page.soft(50, 128, 'For'); page.text(50, 144, c.company, { size: 12, bold: true }); page.text(50, 160, c.contact);
    page.soft(380, 128, 'Date'); page.text(380, 144, c.dateLong); page.soft(380, 164, terms);
    page.box(50, 190, 495, 24, '0.86 0.92 1');
    page.text(60, 206, 'Description', { bold: true }); page.text(360, 206, 'Quantity', { bold: true }); page.text(425, 206, 'Price', { bold: true }); page.text(495, 206, 'Amount', { bold: true });
    items.forEach(([name, count, price], i) => {
      const y = 236 + i * 26;
      page.text(60, y, name); page.text(400, y, count, { right: true }); page.text(460, y, money(price), { right: true }); page.text(537, y, money(count * price), { right: true });
      page.line(y + 9);
    });
    page.soft(400, 356, 'Subtotal'); page.text(537, 356, money(sum), { right: true });
    page.soft(400, 374, 'Tax 7%'); page.text(537, 374, money(sum * 0.07), { right: true });
    page.text(400, 398, `Total ${c.currency}`, { bold: true, size: 12 }); page.text(537, 398, money(sum * 1.07), { bold: true, size: 12, right: true });
    page.block(50, 450, `Prices are in ${c.currency}. The monthly fee follows the number of active employees at the end of each month.\nQuestions about this document: Ann Suwan, ann@eunite.example.`, { size: 9 });
    page.foot(`${title} ${number}`);
  }]);
}
const CLAUSES = [
  ['1. Services', 'The Provider gives the Client access to the personnel management and payroll service, with support by email on working days from 8:30 to 18:00. New versions are included.'],
  ['2. Term', 'This agreement runs for twelve months from the start date and renews for the same period, unless one side gives notice in writing at least 60 days before it ends.'],
  ['3. Fees', 'Fees follow the number of active employees at the end of each month. Invoices are due within 30 days. A price change is announced at least 90 days before it applies.'],
  ['4. Data', 'The Client owns all employee data. The Provider uses it only to deliver the service, keeps it encrypted, and returns or deletes it within 30 days after the agreement ends.'],
  ['5. Availability', 'The Provider aims for an availability of 99.5% per month, measured outside announced maintenance. Below that, the Client receives a credit of 5% of the monthly fee.'],
  ['6. Payroll dates', 'The Client confirms the payroll at least two bank days before pay day. The Provider is not liable for payments that are late because the confirmation was late.'],
  ['7. Confidentiality', 'Both sides keep what they learn about each other confidential, during the agreement and for three years afterwards.'],
  ['8. Ending early', 'Either side may end this agreement at once if the other breaks it in an important way and does not repair that within 30 days of a written notice.'],
];

const csv = (rows) => new Blob([rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\r\n')], { type: 'text/csv' });
const plain = (text) => new Blob([text], { type: 'text/plain' });

/** A picture drawn on a canvas. */
function png(width, height, draw) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const g = canvas.getContext('2d');
  const say = (x, y, text, { size = 16, color = '#0a2540', bold = false, align = 'left' } = {}) => { g.font = `${bold ? 600 : 400} ${size}px system-ui, sans-serif`; g.textAlign = align; g.fillStyle = color; g.fillText(text, x, y); };
  const box = (x, y, w, h, color, r = 0) => { g.fillStyle = color; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
  draw({ g, say, box });
  return new Blob([Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (ch) => ch.charCodeAt(0))], { type: 'image/png' });
}
/** A browser window with our page in it, as clients send them. */
const screen = (address, inside) => png(1280, 800, (d) => {
  d.box(0, 0, 1280, 800, '#eef2f7'); d.box(0, 0, 1280, 56, '#d5dde8');
  ['#f87171', '#fbbf24', '#4ade80'].forEach((color, i) => d.box(20 + i * 24, 21, 14, 14, color, 7));
  d.box(120, 12, 900, 32, '#ffffff', 16); d.say(140, 34, address, { size: 15, color: '#5b6b84' });
  inside(d);
});

/** People for a list. After the names of the conversation, first and last names are mixed anew, so nobody is in it twice. */
const nameAt = ({ names }, i) => (i < names.length ? names[i] : `${names[i % names.length].split(' ')[0]} ${names[(i + 5 * Math.floor(i / names.length)) % names.length].split(' ')[1]}`);
const staff = (c, count) => Array.from({ length: count }, (_, i) => {
  const base = Math.round((c.rate * 90 + ((i * 7919) % 61) * c.rate) * 100) / 100;
  return { id: 1001 + i, name: nameAt(c, i), team: ['Operations', 'Finance', 'Sales', 'Front office', 'Warehouse'][i % 5], base, overtime: (i * 37) % 9 * c.rate, tax: Math.round(base * 8) / 100, start: c.at - (200 + ((i * 131) % 1500)) * 86_400_000 };
});

/** By key: [file name, how it is made]. */
const MAKERS = {
  payroll: (c) => [`Payroll ${c.monthEn} ${c.year}.xlsx`, () => {
    const people = staff(c, 24);
    const net = (p) => p.base + p.overtime - p.tax;
    const add = (f) => people.reduce((n, p) => n + f(p), 0);
    return xlsx([
      { name: 'Payroll', widths: [8, 24, 16, 13, 13, 13, 14, 13], rows: [['ID', 'Employee', 'Department', 'Base pay', 'Overtime', 'Tax', 'Net pay', 'Start date'].map((x) => [x, HEAD]),
        ...people.map((p, i) => [p.id, i === 6 || i === 7 ? [p.name, MARK] : p.name, p.team, [p.base, MONEY], [p.overtime, MONEY], [p.tax, MONEY], [net(p), MONEY], [serial(p.start), DATE]]),
        [['', TOTAL], ['Total', TOTAL], ['', TOTAL], ...[(p) => p.base, (p) => p.overtime, (p) => p.tax, net].map((f) => [add(f), TOTAL])]] },
      { name: 'By department', widths: [20, 12, 16], rows: [['Department', 'People', 'Net pay'].map((x) => [x, HEAD]), ...[...new Set(people.map((p) => p.team))].map((team) => [team, people.filter((p) => p.team === team).length, [people.filter((p) => p.team === team).reduce((n, p) => n + net(p), 0), MONEY]])] },
      { name: 'Notes', widths: [70], rows: [['Yellow: these two people joined during the month. Please check their pay.'], ['Overtime is paid at 1.5 times the hourly rate.']] },
    ]);
  }],
  import: (c) => ['Employee import.xlsx', () => xlsx([
    { name: 'Employees', widths: [8, 24, 30, 16, 13, 13], rows: [['ID', 'Name', 'Email', 'Department', 'Start date', 'Base pay'].map((x) => [x, HEAD]), ...staff(c, 40).map((p) => [p.id, p.name, `${p.name.toLowerCase().replace(/[^a-z]+/g, '.')}@${c.domain}`, p.team, [serial(p.start), DATE], [p.base, MONEY]])] },
    { name: 'Leave balance', widths: [8, 24, 12, 12], rows: [['ID', 'Name', 'Annual', 'Sick'].map((x) => [x, HEAD]), ...staff(c, 40).map((p, i) => [p.id, p.name, 6 + (i % 9), 30 - (i % 4)])] },
  ])],
  leave: (c) => [`Leave balance ${c.year}.xlsx`, () => xlsx([{ name: 'Leave', widths: [24, 12, 10, 12, 30], rows: [['Employee', 'Entitled', 'Used', 'Left', 'Remark'].map((x) => [x, HEAD]), ...staff(c, 18).map((p, i) => [p.name, 10, i % 11, i === 4 ? [-1, MARK] : 10 - (i % 11), i === 4 ? 'Shows −1, should be 0' : ''])] }])],
  exported: (c) => [`${c.monthEn.toLowerCase()}-export.csv`, () => csv([['id', 'name', 'department', 'base_pay', 'net_pay'], ...staff(c, 48).filter((p, i) => !c.missing || (i !== 6 && i !== 7)).map((p) => [p.id, p.name, p.team, p.base.toFixed(2), (p.base + p.overtime - p.tax).toFixed(2)])])],
  timesheet: (c) => [`timesheet-${c.monthEn.toLowerCase()}.csv`, () => csv([['date', 'employee', 'clock_in', 'clock_out', 'hours', 'note'], ...staff(c, 60).map((p, i) => [`${c.year}-${String(c.month).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, p.name, `08:${String((i * 7) % 60).padStart(2, '0')}`, i % 13 ? `17:${String((i * 11) % 60).padStart(2, '0')}` : '', i % 13 ? '8.5' : '', i % 13 ? '' : 'Forgot to clock out, see manager'])])],
  quotation: (c) => [`Quotation ${c.quote}.pdf`, () => bill(c, 'QUOTATION', c.quote, 'Valid for 30 days')],
  invoice: (c) => [`Invoice ${c.invoice}.pdf`, () => bill(c, 'INVOICE', c.invoice, 'Due within 30 days')],
  payslip: (c) => [`Payslip ${c.e1Latin}.pdf`, () => pdf([(page) => {
    const [p] = staff(c, 1);
    page.text(50, 66, c.company, { size: 16, bold: true }); page.soft(50, 84, `Payslip for ${c.monthEn} ${c.year}`); page.line(100);
    page.soft(50, 126, 'Employee'); page.text(50, 142, c.e1Latin, { bold: true, size: 12 }); page.soft(300, 126, 'Employee number'); page.text(300, 142, '1001', { size: 12 });
    [['Base pay', p.base], ['Overtime', c.rate * 6], ['Meal allowance', c.rate * 4], ['Income tax', -p.tax], ['Social security', -p.base * 0.05]].forEach(([name, amount], i) => { page.text(60, 186 + i * 26, name); page.text(537, 186 + i * 26, money(amount), { right: true }); page.line(195 + i * 26); });
    page.box(50, 322, 495, 34, '0.86 0.92 1'); page.text(60, 343, `Net pay (${c.currency})`, { bold: true, size: 12 }); page.text(537, 343, money(p.base * 0.95 + c.rate * 10 - p.tax), { bold: true, size: 12, right: true });
    page.foot('Sample document. All names and numbers are invented.');
  }])],
  contract: (c) => [`Service agreement ${c.company}.pdf`, () => pdf([
    (page) => {
      letterhead(page, 'SERVICE AGREEMENT', c.quote);
      page.text(50, 150, 'Service agreement', { size: 24, bold: true }); page.text(50, 180, `between eUnite (the Provider) and ${c.company} (the Client)`, { size: 12 });
      page.block(50, 220, `Start date: ${c.dateLong}\nEmployees at the start: ${c.big}\nContact at the Client: ${c.contact}`, { size: 11 });
      let y = 300;
      for (const [title, text] of CLAUSES.slice(0, 3)) { page.text(50, y, title, { bold: true, size: 12 }); y = page.block(50, y + 20, text) + 14; }
      page.foot('Service agreement');
    },
    (page) => { let y = 70; for (const [title, text] of CLAUSES.slice(3)) { page.text(50, y, title, { bold: true, size: 12 }); y = page.block(50, y + 20, text) + 14; } page.foot('Service agreement'); },
    (page) => {
      page.text(50, 70, 'Signatures', { size: 16, bold: true });
      for (const [x, who, role] of [[50, 'Ann Suwan', 'for eUnite'], [320, c.contact, `for ${c.company}`]]) { page.line(210, x, x + 220); page.text(x, 228, who, { bold: true }); page.soft(x, 244, role); page.soft(x, 260, 'Date:'); }
      page.foot('Service agreement');
    },
  ])],
  guide: () => ['Quick start guide.pdf', () => pdf(['Sign in and set your language', 'Clock in and out on your phone', 'Ask for leave', 'Read your payslip'].map((title, i) => (page) => {
    letterhead(page, 'QUICK START', `Step ${i + 1}`);
    page.text(50, 150, `${i + 1}. ${title}`, { size: 22, bold: true });
    page.block(50, 185, ['Open the link in your invitation and choose a password of at least 12 letters. You can change the language at the top right, at any time.', 'Turn on location for the app. Clock in works inside the area of your workplace; the green circle shows when you are there.', 'Choose Leave, then New request. Your manager gets a message at once, and you see the answer in the app.', 'Payslips appear on pay day. The password of the PDF is your date of birth as DDMMYYYY.'][i], { size: 12, letters: 78 });
    page.box(190, 270, 215, 400, '0.93 0.95 0.97'); page.box(205, 300, 185, 40, '0.02 0.23 0.91'); for (let n = 0; n < 5; n += 1) page.box(205, 360 + n * 52, 185, 38, '1 1 1');
    page.foot('Quick start guide for employees');
  }))],
  policy: (c) => ['Leave policy (draft).docx', () => docx([
    ['title', `Leave policy, ${c.company}`], ['p', `Draft for review, ${c.dateLong}. The new rules apply from the first day of next month.`],
    ['h', 'Annual leave'], ['p', 'Everyone receives 10 days a year. After five years of service this becomes 12 days. New colleagues receive one day for each full month in their first year.'],
    ['h', 'What changes'], ['li', 'Up to 5 days that are not used move to the next year. They expire on 31 March.'], ['li', 'Half days can be taken in the morning or the afternoon.'], ['li', 'Requests of more than 5 days need the approval of two managers.'],
    ['h', 'Days per type of leave'], ['table', [['Type', 'Days a year', 'Approval'], ['Annual', '10 to 12', 'Manager'], ['Sick', '30', 'Manager, certificate from day 3'], ['Personal', '3', 'Manager'], ['Parental', '98', 'HR']]],
    ['h', 'Open questions'], ['p', 'Can the system carry days over by itself, and warn people in February?'],
  ])],
  plan: (c) => ['Go-live plan.docx', () => docx([
    ['title', `Go-live plan, ${c.company}`], ['p', `${c.big} employees, first payroll in ${c.nextEn}. Updated ${c.dateLong}.`],
    ['h', 'Steps'], ['table', [['Step', 'Who', 'Ready'], ['Employee data imported', 'eUnite', 'Yes'], ['Leave balances checked', c.contact, 'Yes'], ['Shift templates', 'eUnite', 'In progress'], ['Parallel payroll run', 'Both', 'Next week'], ['Training for managers', 'eUnite', 'Planned']]],
    ['h', 'Risks'], ['li', 'Bank details are missing for 7 people.'], ['li', 'Night shifts end after midnight; the template needs “Ends the next day”.'],
    ['h', 'Decision needed'], ['p', 'Do we keep the old time clocks for one more month?'],
  ])],
  letter: (c) => ['หนังสือรับรองเงินเดือน.docx', () => docx([
    ['title', 'หนังสือรับรองเงินเดือน'], ['p', `วันที่ ${c.dateTh}`],
    ['p', `หนังสือฉบับนี้ให้ไว้เพื่อรับรองว่า ${c.e1} เป็นพนักงานของบริษัท และปฏิบัติงานอยู่จนถึงปัจจุบัน โดยได้รับเงินเดือนตามรายละเอียดด้านล่าง`],
    ['table', [['รายการ', 'จำนวนเงิน (บาท)'], ['เงินเดือน', money(c.rate * 90)], ['ค่าตำแหน่ง', money(c.rate * 10)], ['รวม', money(c.rate * 100)]]],
    ['p', 'บริษัทขอรับรองว่าข้อความข้างต้นเป็นความจริงทุกประการ'], ['p', 'ลงชื่อ ........................................'], ['p', 'ฝ่ายทรัพยากรบุคคล'],
  ])],
  login: (c) => ['Screenshot login.png', () => screen(`https://pms.eunite.example/${c.key}/login`, ({ say, box }) => {
    box(420, 150, 440, 520, '#ffffff', 12); box(460, 190, 36, 36, '#063ae9', 8); say(510, 216, 'eUnite PMS', { size: 22, bold: true });
    box(460, 256, 360, 64, '#fee2e2', 6); say(476, 283, 'Session expired', { bold: true, color: '#b3122f' }); say(476, 306, 'Sign in again to continue. (AUTH-419)', { size: 14, color: '#b3122f' });
    for (const [y, label, value] of [[352, 'Email', c.address], [442, 'Password', '••••••••••••']]) { say(460, y, label, { size: 14, color: '#5b6b84' }); box(460, y + 10, 360, 44, '#eef2f7', 6); say(474, y + 38, value); }
    box(460, 550, 360, 48, '#063ae9', 6); say(640, 580, 'Sign in', { color: '#ffffff', bold: true, align: 'center' });
  })],
  error: (c) => ['Screenshot error.png', () => screen(`https://pms.eunite.example/${c.key}/reports`, ({ say, box }) => {
    box(0, 56, 220, 744, '#0a2540'); ['Dashboard', 'Employees', 'Time', 'Payroll', 'Reports'].forEach((x, i) => say(28, 116 + i * 44, x, { color: i === 4 ? '#ffffff' : '#adbdcc', bold: i === 4 }));
    say(260, 116, `Working time, ${c.monthEn} ${c.year}`, { size: 26, bold: true }); box(260, 150, 980, 590, '#ffffff', 10);
    box(300, 190, 900, 80, '#ffedd5', 8); say(324, 224, 'The report could not be made', { bold: true, color: '#5f2a00' }); say(324, 250, `Error RPT-500 · request ${c.ticket}`, { size: 14, color: '#5f2a00' });
    for (let i = 0; i < 7; i += 1) box(300, 310 + i * 56, 900, 36, '#eef2f7', 6);
  })],
  logo: (c) => ['New logo.png', () => png(900, 360, ({ g, say, box }) => {
    box(0, 0, 900, 360, '#ffffff'); box(60, 90, 180, 180, '#086570', 36); g.strokeStyle = '#ffffff'; g.lineWidth = 18; g.lineCap = 'round'; g.beginPath(); g.moveTo(105, 225); g.lineTo(105, 135); g.lineTo(195, 225); g.lineTo(195, 135); g.stroke();
    say(280, 205, c.company, { size: 64, bold: true, color: '#053d44' });
  })],
  board: () => ['Shift board.png', () => png(1200, 760, ({ say, box }) => {
    box(0, 0, 1200, 760, '#f8fafc'); say(40, 60, 'Shift plan, front office', { size: 30, bold: true });
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((d, i) => say(280 + i * 128, 120, d, { bold: true, align: 'center' }));
    const kinds = [['Morning', '#dcfce7'], ['Late', '#dbeafe'], ['Night', '#e6e2ff'], ['Off', '#e2e8f0']];
    ['Nida', 'Oscar', 'Fah', 'Miguel', 'June', 'Theo'].forEach((name, y) => { say(40, 180 + y * 92, name, { size: 20 }); for (let x = 0; x < 7; x += 1) { const [kind, color] = kinds[(x * 3 + y * 5) % 7 % 4]; box(222 + x * 128, 144 + y * 92, 116, 64, color, 8); say(280 + x * 128, 182 + y * 92, kind, { align: 'center' }); } });
  })],
  log: (c) => ['sync-error.log', () => plain(Array.from({ length: 40 }, (_, i) => `${new Date(c.at - (40 - i) * 47_000).toISOString()} ${i % 9 === 8 ? 'ERROR' : 'INFO '} [timeclock-sync] ${i % 9 === 8 ? `device TC-0${1 + (i % 4)} answered 504 after 30000 ms, retry ${1 + (i % 3)} of 3` : `device TC-0${1 + (i % 4)} sent ${3 + ((i * 7) % 19)} records`}`).join('\n'))],
  returns: (c) => ['bank-returns.txt', () => plain(`BANK RETURN FILE            ${c.dateLong}\nCompany: ${c.company}\n\nTrace     Name                    Account   Amount      Code\n${c.names.slice(0, 3).map((n, i) => `09100${i + 1}23  ${n.padEnd(22)}  ****${4821 + i * 317}  ${money(c.rate * (91 + i)).padStart(9)}   R0${3 + (i % 2)}`).join('\n')}\n\nR03: no account found\nR04: account number not valid\n`)],
  json: (c) => ['webhook-example.json', () => plain(JSON.stringify({ event: 'employee.updated', id: c.ticket, sentAt: new Date(c.at).toISOString(), employee: { id: 1007, name: c.e1Latin, department: 'Operations', basePay: { amount: c.rate * 90, currency: c.currency }, manager: null } }, null, 2))],
  code: () => ['verify-webhook.js', () => plain("import { createHmac, timingSafeEqual } from 'node:crypto';\n\n// Our check of the signature. It fails for about 1 in 50 calls.\nexport function isFromEunite(body, signature, secret) {\n  const expected = createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');\n  const a = Buffer.from(expected);\n  const b = Buffer.from(signature);\n  return a.length === b.length && timingSafeEqual(a, b);\n}\n")],
  receipts: (c) => ['Receipts.zip', () => zip(c.names.slice(0, 3).map((n, i) => [`Receipt ${i + 1} ${n}.txt`, `Receipt ${i + 1}\n${n}\nTaxi to the client: ${money(c.rate * (1 + i))} ${c.currency}\n`]))],
};
const TYPES = { xlsx: XLSX, docx: DOCX, pdf: 'application/pdf', png: 'image/png', csv: 'text/csv', zip: 'application/zip' };

/** An attachment by its key; its content is made when it is first asked for. */
export function sampleFile(key, c) {
  const [name, make] = MAKERS[key](c);
  let blob = null;
  return { name, type: TYPES[name.split('.').at(-1)] ?? 'text/plain', get blob() { blob ??= make(); return blob; } };
}

const PREVIEWS = { png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', pdf: 'pdf', xlsx: 'sheet', csv: 'table', tsv: 'table', docx: 'document' };
/** What the server's previewOf() (src/mail/preview.js) says about a file, by its name alone. */
export const previewKind = (name) => { const ending = name.split('.').at(-1).toLowerCase(); return PREVIEWS[ending] ?? (/^(txt|log|json|js|ts|html|css|xml|sql|md|yaml|yml|py|java|sh|ini)$/.test(ending) ? 'text' : null); };
