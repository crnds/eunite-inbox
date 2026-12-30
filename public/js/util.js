import { t, dateLocale, serverText } from './i18n.js';
import { placesOf } from './keywords.js';

/** Creates an element. Text is always set as text, never parsed as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// Words and keys that differ between Windows and a Mac.
export const MAC = /Mac/i.test(globalThis.navigator?.platform ?? '');
export const SYSTEM = MAC ? 'macOS' : 'Windows';
export const MOD = MAC ? 'Cmd' : 'Ctrl';

/** A turning ring for a wait. Say in words what is happening next to it. */
export const spinner = () => h('span', { class: 'spinner', 'aria-hidden': 'true' });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function shortSpan(ms) {
  if (ms < HOUR) return t('{n}m', { n: Math.max(1, Math.floor(ms / MINUTE)) });
  if (ms < 2 * DAY) return t('{n}h', { n: Math.floor(ms / HOUR) });
  return t('{n}d', { n: Math.floor(ms / DAY) });
}

export function longSpan(ms) {
  if (ms < HOUR) return t('{n} minutes', { n: Math.max(1, Math.floor(ms / MINUTE)) });
  if (ms < 2 * DAY) return t('{n} hours', { n: Math.floor(ms / HOUR) });
  return t('{n} days', { n: Math.floor(ms / DAY) });
}

/** How urgent a wait looks: 0 fresh, 1 same day, 2 over a day, 3 over three days. */
export const heat = (ms) => (ms > 3 * DAY ? 3 : ms > DAY ? 2 : ms > 4 * HOUR ? 1 : 0);

const formats = new Map();
/** As toLocaleString(), which makes a formatter of its own each time: far too slow for a list of thousands. */
function written(date, options) {
  const key = `${dateLocale()} ${date.getTimezoneOffset()} ${Object.keys(options)}`; // the offset: a laptop may travel
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(dateLocale(), options));
  return formats.get(key).format(date);
}
const CLOCK = { hour: '2-digit', minute: '2-digit' };
const DAY_MONTH = { day: 'numeric', month: 'short' };
const YEAR = { year: 'numeric' };
const yearOf = (d) => (d.getFullYear() === new Date().getFullYear() ? {} : YEAR); // only when it is not this year

export const sameDay = (a, b) => a.toDateString() === b.toDateString();
export function shortDate(time) {
  const d = new Date(time);
  return sameDay(d, new Date()) ? written(d, CLOCK) : written(d, { ...DAY_MONTH, ...yearOf(d) });
}
/** 17 Dec 2026, 21:05: the date a waiting client wrote, always in full. */
export const sentDate = (time) => written(new Date(time), { ...DAY_MONTH, ...YEAR, ...CLOCK });
/** 21 Dec, 14:57: the same moment in a short form for the one-line list (the year only when it is not this year). */
export const sentShort = (time) => {
  const d = new Date(time);
  return written(d, { ...DAY_MONTH, ...yearOf(d), ...CLOCK });
};
/** For the rows of a list: 14:57 today, 21 Dec, 14:57 before. */
export const listDate = (time) => (sameDay(new Date(time), new Date()) ? shortDate(time) : sentShort(time));
export const fullDate = (time) => new Date(time).toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** With the seconds: when a scheduled mail really went out. */
export const exactDate = (time) => new Date(time).toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const fileSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const personName = (p) => p?.name || p?.address || t('Unknown sender');
export const peopleNames = (list) => (list.length > 2 ? t('{names} and {n} more', { names: list.slice(0, 2).map(personName).join(', '), n: list.length - 2 }) : list.map(personName).join(', '));
export const subjectOf = (subject) => subject?.trim() || t('(no subject)');

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
/** `signal`: aborts the request, for an answer nobody waits for any more. */
export async function api(method, path, body, { signal } = {}) {
  let response;
  try {
    const form = body instanceof FormData;
    response = await fetch(`/api/${path}`, { method, signal, body: form ? body : body && JSON.stringify(body), headers: body && !form ? { 'Content-Type': 'application/json' } : {} });
  } catch { throw new ApiError(0, t('No connection to eUnite Inbox. Check your network, then try again.')); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('session')) window.dispatchEvent(new Event('signed-out'));
    throw new ApiError(response.status, data.error ? serverText(data.error) : t('The server did not answer properly. Try again.'));
  }
  return data;
}
/** Where mail bodies and attachments come from. The demo page replaces these two. */
export const source = {
  showBody(frame, ref, images) { frame.src = `/api/mail/body?${ref}${images ? '&images=true' : ''}`; },
  attachmentUrl: (ref, index) => `/api/mail/attachment?${ref}&index=${index}`,
  previewUrl: (ref, index) => `/api/mail/attachment?${ref}&index=${index}&view=true`,
  documentFrame: '/api/preview/frame', // an empty page that a Word file is drawn into
  zipUrl: (ref) => `/api/mail/attachments?${ref}`, // null: no Download all
  library: (path) => import(new URL(path, document.baseURI).href), // what the previews need, loaded with the first one
  sheetWorker: async () => new Worker(new URL('js/sheet-worker.js', document.baseURI), { type: 'module' }),
};

/**
 * Puts text on the clipboard; only from a click or a key. Not through navigator.clipboard: that asks for a permission, and the
 * desktop app's window may have none but notifications.
 */
export function copyText(text) {
  const give = (e) => { e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData.setData('text/plain', text); };
  document.addEventListener('copy', give, { capture: true });
  try { return document.execCommand('copy'); } finally { document.removeEventListener('copy', give, { capture: true }); }
}

/** A marked piece of text. Thai tone marks stand higher than the box behind a Latin word: `tall` makes room (app.css), or they vanish on a dark page. */
const markOf = (text) => h('mark', /[\u0e01-\u0e4e]/.test(text) ? { class: 'tall' } : {}, text);
/** Text with each search term marked, for search results. */
export function marked(text, terms = []) {
  const wanted = terms.filter(Boolean).map((t) => t.toLowerCase());
  if (!wanted.length || !text) return text;
  const parts = [];
  const lower = text.toLowerCase();
  let at = 0;
  while (at < text.length) {
    let best = null;
    for (const t of wanted) { const i = lower.indexOf(t, at); if (i >= 0 && (!best || i < best.i || (i === best.i && t.length > best.t.length))) best = { i, t }; }
    if (!best) break;
    if (best.i > at) parts.push(text.slice(at, best.i));
    parts.push(markOf(text.slice(best.i, best.i + best.t.length)));
    at = best.i + best.t.length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}
/** Text with the places of a keyword pattern marked (public/js/keywords.js). */
export function markedBy(text, pattern) {
  const places = placesOf(pattern, text);
  return places.length ? [...places.flatMap(([start, end], i) => [text.slice(places[i - 1]?.[1] ?? 0, start), markOf(text.slice(start, end))]), text.slice(places.at(-1)[1])] : text;
}
export const mailRef = (m) => `folder=${encodeURIComponent(m.folder)}&uid=${m.uid}`;

let timer;
/** A short message at the bottom. It rises from the edge and sinks back into it (app.css); a new text in an open one just replaces the old. */
export function toast(text, action, ms) {
  const box = document.getElementById('toast');
  clearTimeout(timer);
  const hide = () => {
    clearTimeout(timer);
    delete box.dataset.show;
    timer = setTimeout(() => box.replaceChildren(), 250); // after it has left
  };
  box.replaceChildren(h('span', {}, text), action ? h('button', { type: 'button', onclick: () => { if ('show' in box.dataset) { hide(); action.run(); } } }, action.label) : '');
  box.dataset.show = '';
  timer = setTimeout(hide, ms ?? (action ? 8000 : 5000));
}
