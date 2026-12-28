// The libraries of the previews in one plain script, for demo.html opened by double-click: there a page may load no modules or
// workers. Loaded with the first preview (server.js). Read from a server, the demo uses the same files as the app instead.
import * as pdf from '../public/vendor/pdfjs/pdf.min.mjs';
import * as pdfWorker from '../public/vendor/pdfjs/pdf.worker.min.mjs';
import * as docx from '../public/vendor/office/docx.mjs';
import sheetWorker from 'sheet-worker';

globalThis.pdfjsWorker = pdfWorker; // pdf.js then reads the file in the page itself
globalThis.demoViewers = {
  'vendor/pdfjs/pdf.min.mjs': { ...pdf, getDocument: (o) => pdf.getDocument({ ...o, standardFontDataUrl: undefined, useSystemFonts: true }) },
  'vendor/office/docx.mjs': docx,
  sheetWorker,
};
