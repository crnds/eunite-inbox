import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundle, OUTFILE } from '../../demo/build.js';

test('the demo bundle matches the current code (if not: npm run build:demo)', async () => {
  assert.ok(readFileSync(OUTFILE, 'utf8') === await bundle({ write: false }), 'run: npm run build:demo');
});
