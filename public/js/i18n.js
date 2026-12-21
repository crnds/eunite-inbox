// The app's words in English or Thai, and how dates are written. Kept on this computer only.
// The English text is the key: t('Sign in') is 'Sign in' in English and its entry in i18n/th.js in Thai.
// {name} in a text is filled from `vars`; an English text that changes with a count has its forms in i18n/en.js.
import { EN } from './i18n/en.js';
import { TH, TH_SERVER, TH_SERVER_PATTERNS } from './i18n/th.js';

const LANG = 'eunite-inbox-lang';         // also read by theme.js, for <html lang> before the page paints
const CALENDAR = 'eunite-inbox-calendar';
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode: not remembered */ } };

export const LANGUAGES = [['en', 'English'], ['th', 'ไทย']];
export const lang = () => (read(LANG) === 'th' ? 'th' : 'en');
export function setLang(value) {
  write(LANG, value === 'th' ? 'th' : 'en');
  document.documentElement.lang = lang();
}

/** Buddhist (2569) or Gregorian (2026) years. Until the agent chooses, Thai uses Buddhist years. */
export const calendar = () => { const v = read(CALENDAR); return v === 'buddhist' || v === 'gregory' ? v : lang() === 'th' ? 'buddhist' : 'gregory'; };
export const setCalendar = (value) => write(CALENDAR, value === 'buddhist' ? 'buddhist' : 'gregory');
/** For toLocaleString: the language's month and day names, with the chosen years. */
export const dateLocale = () => `${lang() === 'th' ? 'th-TH' : 'en-GB'}-u-ca-${calendar()}`;

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (all, name) => (vars[name] ?? all));

/** The text in the agent's language. A count goes in vars.n and picks the singular or plural. */
export function t(text, vars = {}) {
  const found = (lang() === 'th' && TH[text]) || EN[text] || text;
  const form = typeof found === 'object' ? (vars.n === 1 ? found.one : found.other) : found;
  return fill(form, vars);
}

/** Errors and warnings from the server come in English; shown in Thai when there is an entry. */
export function serverText(message) {
  if (lang() !== 'th' || !message) return message;
  if (TH_SERVER[message]) return TH_SERVER[message];
  for (const [pattern, thai] of TH_SERVER_PATTERNS) {
    const match = pattern.exec(message);
    if (match) return fill(thai, match.groups ?? {});
  }
  return message;
}
