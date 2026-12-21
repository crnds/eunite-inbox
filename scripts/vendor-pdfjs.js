// Copies the parts of pdf.js (Mozilla, Apache-2.0) that the PDF preview needs from node_modules/pdfjs-dist into
// public/vendor/pdfjs, so the app serves them itself and installers stay small. Run after updating pdfjs-dist:
//   npm run vendor:pdfjs
// Left out: the WebAssembly decoders (the page's policy allows no WebAssembly; the plain-JS fallbacks are copied),
// scripting (PDF JavaScript is never run), CJK character maps and colour profiles.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const from = path.join(import.meta.dirname, '../node_modules/pdfjs-dist');
const to = path.join(import.meta.dirname, '../public/vendor/pdfjs');
const { version } = JSON.parse(readFileSync(path.join(from, 'package.json'), 'utf8'));

rmSync(to, { recursive: true, force: true });
mkdirSync(path.join(to, 'wasm'), { recursive: true });
for (const file of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs']) cpSync(path.join(from, file), path.join(to, path.basename(file)));
cpSync(path.join(from, 'LICENSE'), path.join(to, 'LICENSE'));
cpSync(path.join(from, 'standard_fonts'), path.join(to, 'standard_fonts'), { recursive: true });
for (const file of ['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js', 'LICENSE_JBIG2', 'LICENSE_OPENJPEG', 'LICENSE_PDFJS_JBIG2', 'LICENSE_PDFJS_OPENJPEG']) {
  cpSync(path.join(from, 'wasm', file), path.join(to, 'wasm', file));
}
writeFileSync(path.join(to, 'VERSION'), `${version}\n`);
console.log(`pdf.js ${version} copied to public/vendor/pdfjs`);
