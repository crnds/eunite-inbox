import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '../..');

test('the PDF viewer serves the pdf.js that package.json names (if not: npm run vendor:pdfjs)', () => {
  const wanted = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).devDependencies['pdfjs-dist'].replace(/^[\^~]/, '');
  assert.equal(readFileSync(path.join(root, 'public/vendor/pdfjs/VERSION'), 'utf8').trim(), wanted);
  for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'LICENSE', 'standard_fonts/LICENSE_LIBERATION', 'wasm/openjpeg_nowasm_fallback.js']) {
    assert.ok(existsSync(path.join(root, 'public/vendor/pdfjs', file)), file);
  }
});
