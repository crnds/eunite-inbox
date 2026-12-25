// High contrast (Settings → Appearance): every colour pair the app uses is far enough apart, in the light and the dark theme.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { TEXT_COLORS } from '../../src/mail/text-colors.js';

const css = readFileSync(path.join(import.meta.dirname, '../../public/css/app.css'), 'utf8');

/** The tokens of the block that starts with this selector. */
function tokens(selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `${selector} is in app.css`);
  const block = css.slice(start, css.indexOf('\n}', start)).replace(/\/\*[\s\S]*?\*\//g, '');
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\s*;/g)].map((m) => [m[1], m[2]]));
}
const light = { ...tokens(':root, [data-theme="light"]'), ...tokens(':root[data-contrast="on"]') };
const dark = { ...light, ...tokens('[data-theme="dark"]'), ...tokens(':root[data-contrast="on"]'), ...tokens(':root[data-contrast="on"][data-theme="dark"]') };

const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test('highlight colours: the text on each is 7:1 or more, and Settings, theme.js and app.css know the same ones', () => {
  const marks = Object.fromEntries([...css.matchAll(/^\[data-mark="(\w+)"\] \{ --mark: (#[0-9a-f]{6}); \}$/gm)].map((m) => [m[1], m[2]]));
  const read = (file) => readFileSync(path.join(import.meta.dirname, '../../public/js', file), 'utf8');
  const listed = (text) => [...text.matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(listed(/mark: \['eunite-inbox-mark', \[([^\]]*)\]/.exec(read('settings.js'))[1]), Object.keys(marks));
  assert.deepEqual(['yellow', ...listed(/\[([^\]]*)\]\.includes\(mark\)/.exec(read('theme.js'))[1])], Object.keys(marks));
  assert.deepEqual(Object.entries(marks).filter(([, back]) => ratio('#0a2540', back) < 7), []);
});

test('colours in a message: black goes with every pale and medium background, white with every dark one, 4.5:1 or more', () => {
  const low = [];
  const check = (text, back, what) => { if (ratio(text, back) < 4.5) low.push(`${what}: ${ratio(text, back).toFixed(2)}`); };
  const { text, background } = TEXT_COLORS;
  for (const [name, back] of Object.entries(background)) {
    if (/-(pale|medium)$/.test(name)) for (const [which, black] of [['black', text.black], ['the default colour', '#0a2540']]) check(black, back, `${which} on ${name}`);
    else check(text.white, back, `white on ${name}`);
  }
  for (const [name, color] of Object.entries(text)) if (/-(dark|deep)$|^black$/.test(name)) check(color, '#ffffff', `${name} on the paper`);
  assert.equal(Object.keys(background).length, 37);
  assert.deepEqual(low, []);
});

for (const [name, theme, onPrimary] of [['light', light, 7], ['dark', dark, 6]]) { // dark: the blue must also stand out on black, so white on it stops short of 7
  test(`high contrast, ${name}: text is 7:1 or more, lines and marks 3:1 or more`, () => {
    const low = [];
    const check = (front, back, least) => {
      const [a, b] = [front, back].map((c) => (c.startsWith('--') ? theme[c] : c));
      assert.ok(a && b, `${front} and ${back} have a colour`);
      const r = ratio(a, b);
      if (r < least) low.push(`${front} on ${back}: ${r.toFixed(2)}, needs ${least}`);
    };
    const panes = ['--bg', '--surface', '--surface-alt', '--reading-bg'];
    for (const back of [...panes, '--tint', '--tint-strong']) for (const text of ['--text', '--text-2', '--text-3', '--primary-text']) check(text, back, 7);
    for (const back of panes) check('--danger-text', back, 7);
    check('#ffffff', '--viewer-bg', 7); // behind the pages of a file
    for (const back of ['--bg', '--surface', '--reading-bg']) {
      for (const line of ['--border', '--border-strong', '--border-field', '--primary', '--scroll-thumb', ...Object.keys(theme).filter((k) => k.startsWith('--tag-'))]) check(line, back, 3);
    }
    for (const fill of ['--primary', '--primary-hover', '--primary-press']) check('#ffffff', fill, onPrimary);
    for (const fill of ['--danger', '--danger-hover']) check('#ffffff', fill, onPrimary);
    check('#0a2540', '--warning', 7);
    check('--heat-1-text', '--warning-tint', 7);
    check('--text', '--warning-tint', 7);
    check('--toast-text', '--toast-bg', 7);
    check('--toast-link', '--toast-bg', 7);
    assert.deepEqual(low, []);
  });
}
