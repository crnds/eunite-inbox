// Makes the two files that the Excel and Word previews need, in public/vendor/office, so the app serves them itself and
// installers stay small. Run after updating xlsx, docx-preview or jszip:
//   npm run vendor:office
// sheetjs.mjs: the reading part of SheetJS (Apache-2.0). It comes from cdn.sheetjs.com, its maker's site: the copy on npm is old and has known holes.
// docx.mjs: docx-preview (Apache-2.0) with JSZip (MIT) inside.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const to = path.join(root, 'public/vendor/office');
const from = (...parts) => path.join(root, 'node_modules', ...parts);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });

const bundle = (name, contents) => build({
  stdin: { contents, resolveDir: root }, outfile: path.join(to, name),
  bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'es2022', charset: 'utf8', legalComments: 'none', logLevel: 'warning',
});
await bundle('sheetjs.mjs', "export { read, utils, SSF } from 'xlsx';");
await bundle('docx.mjs', "export { renderAsync } from 'docx-preview';");
cpSync(from('xlsx/LICENSE'), path.join(to, 'LICENSE-sheetjs'));
cpSync(from('docx-preview/LICENSE'), path.join(to, 'LICENSE-docx-preview'));
cpSync(from('jszip/LICENSE.markdown'), path.join(to, 'LICENSE-jszip.md'));
const versions = ['xlsx', 'docx-preview', 'jszip'].map((name) => `${name} ${JSON.parse(readFileSync(from(name, 'package.json'), 'utf8')).version}`);
writeFileSync(path.join(to, 'VERSION'), `${versions.join('\n')}\n`);
console.log(`${versions.join(', ')} put in public/vendor/office`);
