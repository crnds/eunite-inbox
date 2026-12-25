// Small real Excel and Word files for tests, written from their XML.
import JSZip from 'jszip';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
export const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function pack(parts) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(parts)) zip.file(name, content);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
const relations = (list) => `${XML}<Relationships xmlns="${PACKAGE}/relationships">${list.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${escape(target)}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`;
const types = (list) => `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${list.map(([part, type]) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}</Types>`;

/** A cell: text, or a number with the index of a format in `formats`; `fill` 1 is the coloured fill. */
export const cell = (ref, value, { format = 0, fill = 0 } = {}) => {
  const style = ` s="${format * 2 + fill}"`;
  return typeof value === 'number' ? `<c r="${ref}"${style}><v>${value}</v></c>` : value === null ? `<c r="${ref}"${style}/>` : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
};
/** sheets: [{ name, hidden, before (cols), rows: inner XML of sheetData, after (mergeCells) }]; formats: Excel number formats, or the number of a built-in one. */
export function xlsx(sheets, { formats = [0], fill = 'FF1F3A5F' } = {}) {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const own = formats.map((f, i) => (typeof f === 'number' ? '' : `<numFmt numFmtId="${200 + i}" formatCode="${escape(f)}"/>`)).join('');
  return pack({
    '[Content_Types].xml': types([['xl/workbook.xml', 'spreadsheetml.sheet.main'], ['xl/styles.xml', 'spreadsheetml.styles'], ...sheets.map((_, i) => [`xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet'])]),
    '_rels/.rels': relations([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `${XML}<workbook xmlns="${main}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relations([...sheets.map((_, i) => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['rId900', 'styles', 'styles.xml']]),
    'xl/styles.xml': `${XML}<styleSheet xmlns="${main}">${own && `<numFmts>${own}</numFmts>`}<fonts><font><sz val="11"/><name val="Calibri"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="${fill}"/></patternFill></fill></fills><borders><border/></borders><cellStyleXfs><xf/></cellStyleXfs><cellXfs>${formats.flatMap((f, i) => [0, 2].map((id) => `<xf numFmtId="${typeof f === 'number' ? f : 200 + i}" fontId="0" fillId="${id}" borderId="0" applyNumberFormat="1" applyFill="1"/>`)).join('')}</cellXfs></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${XML}<worksheet xmlns="${main}">${s.before ?? ''}<sheetData>${s.rows}</sheetData>${s.after ?? ''}</worksheet>`])),
  });
}

/** body: inner XML of w:body; header: text; links: [[id, type, target, mode]]; parts: more files. */
export function docx(body, { header = '', links = [], parts = {} } = {}) {
  const spaces = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
  return pack({
    '[Content_Types].xml': types([['word/document.xml', 'wordprocessingml.document.main'], ['word/header1.xml', 'wordprocessingml.header']]),
    '_rels/.rels': relations([['rId1', 'officeDocument', 'word/document.xml']]),
    'word/document.xml': `${XML}<w:document ${spaces}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708"/></w:sectPr></w:body></w:document>`,
    'word/header1.xml': `${XML}<w:hdr ${spaces}>${paragraph(header)}</w:hdr>`,
    'word/_rels/document.xml.rels': relations([['rIdHeader', 'header', 'header1.xml'], ...links]),
    ...parts,
  });
}
export const paragraph = (text, run = '') => `<w:p><w:r>${run && `<w:rPr>${run}</w:rPr>`}<w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`;
export const link = (id, text) => `<w:p><w:hyperlink r:id="${id}"><w:r><w:t>${escape(text)}</w:t></w:r></w:hyperlink></w:p>`;
/** `attribute`: r:embed for a picture in the file, r:link for one elsewhere. */
export const picture = (id, attribute = 'r:embed') => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip ${attribute}="${id}"/></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="952500"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
