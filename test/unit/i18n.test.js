// Every word the app shows has its Thai text, with the same {names}; server messages too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { EN } from '../../public/js/i18n/en.js';
import { TH, TH_SERVER, TH_SERVER_PATTERNS } from '../../public/js/i18n/th.js';

const ROOT = path.join(import.meta.dirname, '../..');
const JS = path.join(ROOT, 'public/js');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const unquote = (s) => s.replace(/\\'/g, "'");
const literals = (text) => [...text.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => unquote(m[1]));

/** t('…') in the front end, plus texts kept in tables and translated when shown. */
function usedTexts() {
  const used = new Set();
  for (const file of readdirSync(JS).filter((f) => f.endsWith('.js') && f !== 'demo.bundle.js')) {
    const source = readFileSync(path.join(JS, file), 'utf8');
    for (const m of source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(unquote(m[1]));
  }
  const tables = [
    ['public/js/labels.js', /words\(\{([^}]*)\}\)/g],
    ['public/js/labels.js', /const MOVE_LABELS = \{([\s\S]*?)\n\};/g],
    ['public/js/labels.js', /const MOVED_LABELS = \{([^}]*)\}/g],
    ['public/js/batch.js', /const MAIL_MOVED = \{([^}]*)\}/g],
    ['public/js/batch.js', /const MOVED_MANY = \{(.*)\};/g],
    ['public/js/tags.js', /export const COLOR_NAMES = \{([^}]*)\}/g],
    ['public/js/shortcuts.js', /export const SHORTCUTS = \[([\s\S]*?)\n\];/g],
    ['public/js/editor.js', /const SIZES = (\[\[.*?\]\]);/g],
    ['public/js/editor.js', /compose \? (\[\[.*?\]\])/g],
    ['public/js/editor.js', /(tool\('Bold'.*)/g],
  ];
  for (const [file, pattern] of tables) {
    const found = [...read(file).matchAll(pattern)];
    assert.ok(found.length, `${file}: ${pattern} finds nothing; update this test`);
    for (const m of found) for (const text of literals(m[1])) if (/^[A-Z{]/.test(text) && /[a-z]{2}/.test(text)) used.add(text);
  }
  used.add('Moved'); // MAIL_MOVED's fallback
  for (const key of ['bold', 'italic', 'underline', 'B', 'I', 'U', 'Enter']) used.delete(key);
  for (const text of [...used]) if (/^(Cmd|Ctrl)\b|^\$\{/.test(text)) used.delete(text);
  return used;
}

test('every text the app shows has a Thai translation', () => {
  const missing = [...usedTexts()].filter((text) => !TH[text]);
  assert.deepEqual(missing, [], 'add these to public/js/i18n/th.js');
});

test('no Thai text is left over from words the app no longer shows', () => {
  const used = usedTexts();
  assert.deepEqual(Object.keys(TH).filter((key) => !used.has(key)), []);
});

test('translations keep the same {names}', () => {
  for (const [key, thai] of Object.entries(TH)) assert.deepEqual(names(thai), names(key), `th.js: ${key}`);
  for (const [key, forms] of Object.entries(EN)) {
    for (const form of [forms.one, forms.other]) assert.ok(names(form).every((n) => names(key).includes(n)), `en.js: ${key}`);
    assert.ok(usedTexts().has(key), `en.js: ${key} is not used`);
  }
});

test('the server’s messages have Thai too', async () => {
  const files = ['src/server.js', 'demo/server.js', 'desktop/updater.js', ...readdirSync(path.join(ROOT, 'src/routes')).map((f) => `src/routes/${f}`), ...readdirSync(path.join(ROOT, 'src/mail')).map((f) => `src/mail/${f}`)];
  const messages = new Set();
  for (const file of files) {
    const source = read(file);
    for (const m of source.matchAll(/(?:HttpError\(\d+, |NotFound\(|Refusal\(\d+, |SendError\(|ZimbraError\(|new Error\(|warnings\.push\()'((?:[^'\\]|\\.)*)'/g)) messages.add(unquote(m[1]));
  }
  for (const m of read('src/mail/zimbra.js').matchAll(/^  '[\w.]+': '((?:[^'\\]|\\.)*)'/gm)) messages.add(unquote(m[1])); // REFUSED
  messages.add('Something went wrong on the server. Try again.');
  const translated = (message) => TH_SERVER[message] || TH_SERVER_PATTERNS.some(([pattern]) => pattern.test(message));
  const ignored = ['The mail server did not accept the copy', 'The mail server did not accept the draft', 'The mail server did not delete the draft']; // logged only
  assert.deepEqual([...messages].filter((m) => !ignored.includes(m) && !translated(m)), [], 'add these to TH_SERVER in public/js/i18n/th.js');
  // Messages with a changing part, as the server writes them.
  for (const sample of ['Attachments can be up to 25 MB in total.', '“abc” is not a domain like @abc.com or an email address like john@abc.com.',
    '@eunite.com is your team’s own address, so it would match almost every conversation.', '“x@” is not a valid email address.',
    'The mail server refused these recipients: a@b.com, c@d.com.', 'Not sent. The mail server said: 550 no', 'The mail server said: no']) assert.ok(translated(sample), sample);
});

test('t() picks the language, the plural form and fills the names', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const { t, serverText, dateLocale } = await import('../../public/js/i18n.js');
  assert.equal(t('{n} mails', { n: 1 }), '1 mail');
  assert.equal(t('{n} mails', { n: 3 }), '3 mails');
  assert.equal(t('Group “{name}” created', { name: 'ABC' }), 'Group “ABC” created');
  assert.equal(dateLocale(), 'en-GB-u-ca-gregory');
  store.set('eunite-inbox-lang', 'th');
  assert.equal(t('{n} mails', { n: 3 }), '3 ฉบับ');
  assert.equal(t('Sign in'), 'เข้าสู่ระบบ');
  assert.equal(dateLocale(), 'th-TH-u-ca-buddhist', 'Thai uses Buddhist years until chosen');
  store.set('eunite-inbox-calendar', 'gregory');
  assert.equal(dateLocale(), 'th-TH-u-ca-gregory');
  assert.equal(serverText('Attachments can be up to 25 MB in total.'), 'ไฟล์แนบรวมกันได้ไม่เกิน 25 MB');
  assert.equal(serverText('Something new from the server.'), 'Something new from the server.', 'unknown texts stay as they are');
  delete globalThis.localStorage;
});
