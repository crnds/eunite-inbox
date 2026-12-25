// Which attachments the page may show, and as what. Everything else is a download: opening a client's HTML or SVG file as
// such on our address could run its scripts.
import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);
const SHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCUMENT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ZIP = ['application/zip', 'application/x-zip-compressed'];

/** By the file name's extension: how it is shown, the type it is served as, and other types a mail may declare for it. */
const KINDS = {
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'], webp: ['image', 'image/webp'], bmp: ['image', 'image/bmp', ['image/x-ms-bmp']],
  pdf: ['pdf', 'application/pdf'],
  xlsx: ['sheet', SHEET, ['application/vnd.ms-excel', ...ZIP]], docx: ['document', DOCUMENT, ['application/msword', ...ZIP]],
};
/**
 * Text and code, always served as plain text and put in the page as text, so HTML or a script here is only read, never run.
 * The declared type does not count: mails give code any type (.ts is often a video).
 */
const TEXT = new Set(('txt log html htm xhtml css scss less js mjs cjs jsx ts tsx vue json jsonl xml xsd xsl xslt md yaml yml toml ini cfg conf properties env sql sh bat cmd ps1 py rb php java jsp kt swift go rs c h cpp hpp cs vb gradle diff patch').split(' '));
/** Shown as a grid. Text too, and served as such; Excel also saves it as UTF-16, which has zero bytes but starts with a mark. */
const TABLE = new Set(['csv', 'tsv']);
/** A file with a password is not a zip, so it stays a download. */
const STARTS = { pdf: '%PDF-', sheet: 'PK\x03\x04', document: 'PK\x03\x04' };

/**
 * { kind, type } when the file may be shown, else null. Except for text, the declared type and the file name must agree, so an HTML file called
 * x.png stays a download, and a PDF or Office file must also start as one.
 */
export function previewOf(file) {
  const extension = /\.([^.]+)$/.exec((file.filename ?? '').toLowerCase())?.[1];
  // A zero byte: not text after all, whatever its name.
  const table = TABLE.has(extension);
  if (table || TEXT.has(extension)) {
    const marked = table && ['fffe', 'feff'].includes(file.content?.subarray(0, 2).toString('hex'));
    return !marked && file.content?.subarray(0, 8192).includes(0) ? null : { kind: table ? 'table' : 'text', type: 'text/plain; charset=utf-8' };
  }
  const [kind, type, others = []] = KINDS[extension] ?? [];
  const declared = (file.contentType ?? '').toLowerCase();
  if (!kind || ![type, 'application/octet-stream', ...others].includes(declared)) return null;
  const start = STARTS[kind];
  if (start && file.content?.subarray(0, start.length).toString('latin1') !== start) return null;
  return { kind, type };
}

const MAX_PARTS = 5000;
const MAX_UNPACKED = 100 * 1024 * 1024;
const MAX_WORD_TEXT = 20 * 1024 * 1024; // of the XML: Word files are drawn in the page itself, which would stand still
const refuse = (message) => Object.assign(new Error(message), { statusCode: 422 });
const tooLarge = () => refuse('This file is too large to preview. Download it to open it.');
const damaged = () => refuse('This file is damaged and cannot be previewed. Download it to open it.');

/**
 * Throws when an Excel or Word file (a zip) is damaged, or would unpack to more than the page can take. The parts are really
 * unpacked, each up to what is left of the limit: a file made to harm says it is small.
 */
export async function checkOffice(content, kind) {
  const end = content.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0 || end + 22 > content.length) throw damaged();
  const count = content.readUInt16LE(end + 10);
  let at = content.readUInt32LE(end + 16);
  if (count > MAX_PARTS) throw tooLarge();
  const folder = kind === 'sheet' ? 'xl/' : 'word/';
  let found = false;
  let left = MAX_UNPACKED;
  let text = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > content.length || content.readUInt32LE(at) !== 0x02014b50) throw damaged();
    const [flags, method] = [content.readUInt16LE(at + 8), content.readUInt16LE(at + 10)];
    const packed = content.readUInt32LE(at + 20);
    const nameLength = content.readUInt16LE(at + 28);
    const local = content.readUInt32LE(at + 42);
    const name = content.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + content.readUInt16LE(at + 30) + content.readUInt16LE(at + 32);
    if (local + 30 > content.length || content.readUInt32LE(local) !== 0x04034b50 || flags & 1 || (method !== 0 && method !== 8)) throw damaged();
    const start = local + 30 + content.readUInt16LE(local + 26) + content.readUInt16LE(local + 28);
    if (start + packed > content.length) throw damaged();
    let size = packed;
    if (method === 8) {
      if (left < 1) throw tooLarge();
      try {
        size = (await inflate(content.subarray(start, start + packed), { maxOutputLength: left })).length;
      } catch (error) { throw error.code === 'ERR_BUFFER_TOO_LARGE' ? tooLarge() : damaged(); }
    }
    left -= size;
    if (/\.(xml|rels)$/i.test(name)) text += size;
    if (left < 0 || (kind === 'document' && text > MAX_WORD_TEXT)) throw tooLarge();
    found ||= name.startsWith(folder);
  }
  if (!found) throw damaged();
}
