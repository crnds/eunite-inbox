// Settings: the theme, whether the sidebar is narrow and column widths are kept on this computer only;
// the signature is kept by the app for the account.
import { keywordPattern } from './keywords.js';
import { COLOR_NAMES } from './tags.js';
import { h, api, toast, spinner, MAC, SYSTEM, markedBy } from './util.js';
import { openDialog, icon } from './ui.js';
import { CATEGORIES, sortingRules } from './labels.js';
import { repliesList } from './replies.js';
import { loadSignature, saveSignature, forgetSignature } from './signature.js';
import { signatureEditor } from './editor.js';
import { t, lang, setLang, calendar, setCalendar, LANGUAGES } from './i18n.js';
import { versionSection } from './update.js';
import { notifyPref, setNotifyPref, showNotice } from './notify.js';

const THEME = 'eunite-inbox-theme'; // also read by theme.js before the page paints
const NAV = 'eunite-inbox-nav';
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode: not remembered */ } };

// Appearance: applied by theme.js (also before the page paints). Each is kept on this computer only.
const APPEARANCE = { theme: [THEME, ['light', 'dark', 'system'], 'light'], density: ['eunite-inbox-density', ['comfortable', 'compact'], 'compact'], text: ['eunite-inbox-text', ['xsmall', 'small', 'normal', 'large', 'larger'], 'small'],
  highContrast: ['eunite-inbox-contrast', ['on', 'off'], 'off'], // on top of the light or the dark theme
  mark: ['eunite-inbox-mark', ['yellow', 'orange', 'green', 'teal', 'blue', 'purple', 'pink'], 'yellow'], // behind keywords and found words; the colours are in app.css
  preview: ['eunite-inbox-preview', ['window', 'beside'], 'window'], // where an attachment is shown (preview.js)
  layout: ['eunite-inbox-layout', ['two', 'one'], 'two'],
  sidebar: ['eunite-inbox-sidebar', ['compact', 'tightest'], 'tightest'],
  showGroups: ['eunite-inbox-show-groups', ['on', 'off'], 'on'], // the sidebar sections
  showFolders: ['eunite-inbox-show-folders', ['on', 'off'], 'on'],
  showTags: ['eunite-inbox-show-tags', ['on', 'off'], 'on'],
  groupCount: ['eunite-inbox-group-count', ['all', 'waiting'], 'all'] }; // the number next to each group: all conversations, or New + Waiting
export const appearance = (name) => { const [key, values, fallback] = APPEARANCE[name]; const v = read(key); return values.includes(v) ? v : fallback; };
export function setAppearance(name, value) {
  write(APPEARANCE[name][0], value);
  window.euniteAppearance?.();
  window.dispatchEvent(new Event('eunite-appearance')); // for what the page draws itself, e.g. the group counts
}
/** Customer-support mode (the 5 categories and their tools). On unless the agent turned it off; kept on this computer, read when the page loads. */
const SUPPORT = 'eunite-inbox-support';
export const supportMode = () => read(SUPPORT) !== 'off';
export const theme = () => appearance('theme');
export const setTheme = (value) => setAppearance('theme', value);

/** Width in pixels that the agent dragged a column to, or null for the default. */
export const savedWidth = (key) => Number(read(`eunite-inbox-${key}-width`)) || null;
export function saveWidth(key, width) {
  if (width) write(`eunite-inbox-${key}-width`, String(width));
  else try { localStorage.removeItem(`eunite-inbox-${key}-width`); } catch { /* not remembered anyway */ }
}

const SEND_DELAY = 'eunite-inbox-send-delay';
const DELAYS = [0, 5, 10, 20];
/** Seconds to wait before a mail goes out, so it can be undone. */
export const sendDelay = () => { const v = Number(read(SEND_DELAY) ?? 5); return DELAYS.includes(v) ? v : 5; };

const FETCH_MINUTES = [1, 5, 10, 30]; // as POLL_CHOICES in src/mail/sync.js

export const navCollapsed = () => read(NAV) === 'collapsed';
export const setNavCollapsed = (collapsed) => write(NAV, collapsed ? 'collapsed' : 'expanded');

const choice = (value, label, hint) => h('label', { class: `theme-choice theme-${value}` },
  h('input', { type: 'radio', name: 'theme', value, checked: theme() === value, onchange: () => setTheme(value) }),
  h('span', { class: 'theme-preview', 'aria-hidden': 'true' }, h('span', {}), h('span', {}), h('span', {})),
  h('span', { class: 'theme-text' }, h('strong', {}, label), h('small', {}, hint)));

const select = (id, name, options) => h('select', { id, onchange: (e) => setAppearance(name, e.target.value) },
  options.map(([value, label]) => h('option', { value, selected: appearance(name) === value }, label)));

const onOff = (name, label) => h('label', { class: 'check-line', for: name },
  h('input', { type: 'checkbox', id: name, checked: appearance(name) === 'on', onchange: (e) => setAppearance(name, e.target.checked ? 'on' : 'off') }), label);

/** A part of Settings that needs an answer first: the window opens without waiting for it. `load` gives the element, or '' for nothing. */
function later(legend, load) {
  const waiting = h('fieldset', { class: 'notify-settings' }, h('legend', {}, legend), h('p', { class: 'hint loading-line', role: 'status' }, spinner(), t('Loading…')));
  load().then((element) => (element ? waiting.replaceWith(element) : waiting.remove()),
    (error) => waiting.querySelector('p').replaceWith(h('p', { class: 'problem', role: 'status' }, error.message)));
  return waiting;
}

const restorePicker = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: restore });
const restoreButton = () => h('button', { type: 'button', onclick: () => restorePicker.click() }, t('Restore from a file…'));

/** Adds a backup file to this PC: nothing here is removed. */
async function restore() {
  const [file] = restorePicker.files;
  restorePicker.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast(t('This is not an eUnite Inbox backup file.')); return; }
  if (data?.app !== 'eUnite Inbox') { toast(t('This is not an eUnite Inbox backup file.')); return; }
  try {
    const r = await api('POST', 'backup', data);
    forgetSignature();
    const parts = [t('{n} conversations', { n: r.conversations }), t('{n} new tags', { n: r.tags }), t('{n} new folders', { n: r.folders ?? 0 }), t('{n} reply templates', { n: r.replies })];
    if (r.signature) parts.push(t('your signature'));
    toast(`${t('Restored {parts}.', { parts: parts.join(', ') })}${r.unmatched ? ` ${t('{n} conversations are not in this mailbox.', { n: r.unmatched })}` : ''}`, undefined, 10000);
  } catch (error) { toast(error.message); }
}

/** How mail is sorted into the four categories: the same words as the sidebar tooltips. */
function rulesSection({ autoDoneDays, historyDays } = {}) {
  const r = sortingRules(autoDoneDays, historyDays);
  return h('fieldset', { class: 'rules-settings' }, h('legend', {}, t('How mail is sorted')),
    h('p', { class: 'hint' }, r.turn),
    h('ol', { class: 'rules' }, r.order.map((key) => h('li', {}, h('strong', {}, CATEGORIES[key].name), h('span', {}, r.rules[key])))),
    h('p', { class: 'rule-exception' }, h('strong', {}, t('Exception: ')), r.exception),
    h('ul', { class: 'rules-also hint' }, r.also.map((text) => h('li', {}, text))));
}

/**
 * Remember me on this PC (desktop app only): whether the password is kept (until Sign out or Forget).
 * Hidden where the system cannot encrypt it (or on a shared server).
 */
async function rememberSection() {
  let status;
  try { status = await api('GET', 'remember'); } catch { status = { available: false }; }
  if (!status.available) return '';
  const line = h('p', { class: 'hint remember-status' });
  const forgetButton = h('button', { type: 'button', hidden: !status.saved, onclick: async () => {
    try { status = await api('DELETE', 'remember'); draw(); toast(t('Your password is no longer kept on this PC.')); } catch (error) { toast(error.message); }
  } }, t('Forget my password now'));
  const draw = () => {
    line.textContent = status.saved ? t('Your password is remembered for {email}, so the app signs in by itself.', { email: status.address })
      : t('Your password is not kept on this PC. Tick Sign me in automatically when you sign in to keep it.');
    forgetButton.hidden = !status.saved;
  };
  draw();
  return h('fieldset', { class: 'notify-settings remember-settings' }, h('legend', {}, t('Sign-in on this PC')), line, forgetButton);
}

/**
 * The mailbox numbers: per folder, mails on the mail server and mails in the app, and the conversations they make.
 * For finding out why mail seems to be missing (also written to the log as "folder counted").
 */
async function mailboxSection() {
  const info = await api('GET', 'mailbox');
  const n = (value) => (value ?? 0).toLocaleString(lang());
  const name = (f) => (f.sent ? t('Sent') : f.path.toUpperCase() === 'INBOX' ? t('Inbox') : f.path);
  const lines = info.folders.map((f) => h('li', {}, `${name(f)}: `,
    f.onServer === null ? t('{app} mails in the app; the mail server has not been read yet.', { app: n(f.loaded) })
      : t('{app} of {server} mails are in the app.', { app: n(f.loaded), server: n(f.onServer) }),
    f.exists !== null && f.onServer !== null && f.exists !== f.onServer ? ` ${t('(The mail server reports {n} in this folder.)', { n: n(f.exists) })}` : ''));
  return h('fieldset', { class: 'replies-settings mailbox-settings' }, h('legend', {}, t('Mailbox')),
    h('ul', { class: 'mailbox-counts' }, lines),
    h('p', { class: 'hint' }, `${t('{n} conversations', { n: info.conversations })}. `,
      info.loadingOlder ? t('Older mail is still loading.') : t('Every mail of these folders is loaded.'), ' ',
      t('A conversation holds a mail and its replies, so there are fewer conversations than mails. Other folders are read from the mail server when you open them.')));
}

/** Notifications: nothing changes until Save, but the test notice uses what is chosen right now. */
function notificationsSection(plain) {
  const fields = {};
  const box = (name, label) => {
    fields[name] = h('input', { type: 'checkbox', id: `notify-${name}`, checked: notifyPref(name) === 'on' });
    return h('label', { class: 'check-line', for: `notify-${name}` }, fields[name], label);
  };
  const pick = (name, label, options) => {
    fields[name] = h('select', { id: `notify-${name}` }, options.map(([value, text]) => h('option', { value, selected: notifyPref(name) === value }, text)));
    return h('div', {}, h('label', { for: `notify-${name}` }, label), fields[name]);
  };
  const enabled = box('enabled', plain ? t('Tell me when new mail arrives') : t('Tell me when new mail is waiting for a reply'));
  const problem = h('p', { class: 'problem', role: 'status' });
  const test = h('button', { type: 'button', onclick: async () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission();
    const sample = { people: [{ name: t('Test sender') }], subject: t('This is a test notification') };
    const shown = showNotice([sample], { detail: fields.detail.value, sound: fields.sound.checked ? 'on' : 'off' });
    problem.textContent = shown ? '' : t('Notifications are blocked. Allow them for eUnite Inbox in the {system} settings.', { system: SYSTEM });
  } }, t('Send a test notification'));
  const details = h('fieldset', { class: 'notify-options' },
    h('div', { class: 'appearance-row' },
      !plain && pick('about', t('Notify me about'), [['all', t('New and Waiting for Respond')], ['new', t('New only')]]),
      pick('detail', t('A notice shows'), [['full', t('Sender and subject')], ['sender', t('Sender only')], ['none', t('No details')]])),
    box('sound', t('Play a sound')),
    box('focused', t('Also when this window is in front')),
    h('div', {}, test), problem);
  const enable = () => { details.disabled = !fields.enabled.checked; };
  fields.enabled.addEventListener('change', enable);
  enable();
  return {
    content: [
      h('fieldset', { class: 'notify-settings' }, h('legend', {}, t('Notifications')), enabled, details),
      h('fieldset', { class: 'notify-settings' }, h('legend', {}, MAC ? t('Dock icon') : t('Taskbar icon')),
        box('badge', plain ? t('Show the number of unread conversations') : t('Show the number of conversations waiting for a reply')),
        h('p', { class: 'hint' }, t('Saved on this computer only.'))),
    ],
    save() {
      for (const [name, field] of Object.entries(fields)) setNotifyPref(name, field.type === 'checkbox' ? (field.checked ? 'on' : 'off') : field.value);
      if (fields.enabled.checked && typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission();
      window.dispatchEvent(new Event('eunite-appearance')); // the number in the title is drawn by the page
    },
  };
}

/** The colour behind the keywords of groups and the words a search found, with a line of text to see it on. */
function highlightSection() {
  const name = (c) => (c === 'yellow' ? t('Yellow') : t(COLOR_NAMES[c]));
  return h('fieldset', { class: 'notify-settings mark-settings' }, h('legend', {}, t('Highlight colour')),
    h('div', { class: 'swatches' }, APPEARANCE.mark[1].map((c) => h('label', { class: 'swatch', 'data-mark': c, title: name(c) },
      h('input', { type: 'radio', name: 'mark-color', value: c, checked: appearance('mark') === c, onchange: () => setAppearance('mark', c) }), h('span', { class: 'sr' }, name(c))))),
    h('p', { class: 'mark-sample' }, markedBy(t('The words look like this in a mail.'), keywordPattern([t('words')]))),
    h('p', { class: 'hint' }, t('For the keywords of your groups and the words a search found. Saved on this computer only.')));
}

let lastSection = 'general'; // Settings opens again where it was left, until the app is reloaded

/**
 * Settings in sections: their names in a list on the left, one section shown at a time (tabs, up and down
 * arrows to move). Every section stays in the form, so Save keeps the changes made in all of them.
 */
function sectioned(sections) {
  const tabs = [];
  const panels = [];
  const show = (index, focus = false) => {
    tabs.forEach((tab, i) => { tab.setAttribute('aria-selected', String(i === index)); tab.tabIndex = i === index ? 0 : -1; panels[i].hidden = i !== index; });
    panels[index].scrollTop = 0;
    lastSection = sections[index].id;
    showTab(index);
    if (focus) tabs[index].focus();
  };
  // In a narrow window the sections are a strip that scrolls sideways: the chosen one is brought into view.
  const showTab = (index) => tabs[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
  const onkeydown = (event) => {
    const at = tabs.indexOf(document.activeElement);
    if (at < 0) return;
    const to = event.key in keys ? (at + keys[event.key] + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (to < 0) return;
    event.preventDefault();
    show(to, true);
  };
  for (const [i, { id, label, icon: name, content }] of sections.entries()) {
    tabs.push(h('button', { type: 'button', role: 'tab', id: `settings-tab-${id}`, class: 'settings-tab', 'aria-controls': `settings-panel-${id}`, onclick: () => show(i) }, icon(name), h('span', {}, label)));
    panels.push(h('div', { role: 'tabpanel', id: `settings-panel-${id}`, class: 'settings-panel', 'aria-labelledby': `settings-tab-${id}`, tabindex: '0' }, content.filter(Boolean)));
  }
  const first = Math.max(0, sections.findIndex((s) => s.id === lastSection));
  show(first);
  requestAnimationFrame(() => showTab(first)); // the window is open by then
  return h('div', { class: 'settings-layout' },
    h('div', { class: 'settings-nav', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('Settings'), onkeydown }, tabs),
    panels);
}

/**
 * Appearance changes at once so it can be tried; Cancel puts it back, Save keeps it and the rest. The window opens at once:
 * the signature, the sign-in, the mailbox numbers and the version fill in when their answers come.
 * `session` is /api/session: the sorting rules' numbers, and the version where the app can update itself.
 */
export function openSettings(session = {}) {
  const before = Object.fromEntries(Object.keys(APPEARANCE).map((name) => [name, appearance(name)]));
  let editor = null; // null until the signature is here: Save then leaves the stored one alone
  const signature = h('div', { class: 'signature-slot' }, h('p', { class: 'hint loading-line', role: 'status' }, spinner(), t('Loading…')));
  loadSignature().then((html) => { editor = signatureEditor(html); signature.replaceChildren(editor.element); },
    (error) => signature.replaceChildren(h('p', { class: 'problem' }, `${t('The signature cannot be loaded right now.')} ${error.message}`)));
  let saved = false;
  const language = h('select', { id: 'language' }, LANGUAGES.map(([value, label]) => h('option', { value, lang: value, selected: lang() === value }, label)));
  let yearsChosen = false; // untouched, the years follow the language: Buddhist in Thai, Gregorian in English
  const years = h('select', { id: 'calendar', onchange: () => { yearsChosen = true; } }, [['gregory', t('Gregorian (2026)')], ['buddhist', t('Buddhist (2569)')]].map(([value, label]) => h('option', { value, selected: calendar() === value }, label)));
  const delay = h('select', { id: 'send-delay' }, DELAYS.map((v) => h('option', { value: String(v), selected: v === sendDelay() }, v ? t('{n} seconds', { n: v }) : t('Off: send at once'))));
  const every = (session.pollSeconds ?? 60) / 60; // another number when the team's own setting says so: listed too
  const fetchEvery = h('select', { id: 'fetch-every' }, [...new Set([...FETCH_MINUTES, every])].sort((a, b) => a - b).map((n) => h('option', { value: String(n), selected: n === every }, t('Every {n} minutes', { n }))));
  const support = h('input', { type: 'checkbox', id: 'support-mode', checked: supportMode() });
  const plain = !supportMode();
  const notifications = notificationsSection(plain);
  openDialog({
    title: t('Settings'),
    kind: 'settings',
    submit: t('Save'),
    body: sectioned([
      { id: 'general', label: t('General'), icon: 'settings', content: [
        h('fieldset', { class: 'notify-settings language-settings' }, h('legend', {}, t('Language and dates')),
          h('div', { class: 'appearance-row' },
            h('div', {}, h('label', { for: 'language' }, t('Language')), language),
            h('div', {}, h('label', { for: 'calendar' }, t('Years in dates')), years)),
          h('p', { class: 'hint' }, t('Mail you send stays as you write it; only the app’s own words change. Saved on this computer only.'))),
        h('fieldset', { class: 'notify-settings' }, h('legend', {}, t('Fetching mail')),
          h('label', { for: 'fetch-every' }, t('Check the mail server')), fetchEvery,
          h('p', { class: 'hint' }, t('New mail in the inbox usually arrives at once, whatever you choose. This check finds the rest, such as mail you sent from another program. The Fetch button checks right away.'))),
        h('fieldset', { class: 'notify-settings' }, h('legend', {}, t('Customer support')),
          h('label', { class: 'check-line', for: 'support-mode' }, support, t('Customer-support mode: sort mail into New, Waiting for Respond, Responded, Done and Other')),
          h('p', { class: 'hint' }, t('Turn it off to use eUnite Inbox as a normal mail client: All mail is the main view, and the sorting, Mark done, Move to and Snooze tools are hidden. Groups and Tags stay. Saved on this computer only. The page reloads when you save.'))),
      ] },
      { id: 'notifications', label: t('Notifications'), icon: 'bell', content: notifications.content },
      { id: 'appearance', label: t('Appearance'), icon: 'image', content: [
        h('p', { class: 'hint' }, t('You see changes on this page at once. Save keeps them, Cancel undoes them.')),
        h('fieldset', { class: 'themes' }, h('legend', {}, t('Appearance')),
          choice('light', t('Light'), t('White and pale blue surfaces')),
          choice('dark', t('Dark'), t('Deep navy, easier on the eyes at night')),
          choice('system', t('Same as {system}', { system: SYSTEM }), t('Light or dark, following the {system} setting', { system: SYSTEM })),
          onOff('highContrast', t('High contrast')),
          h('p', { class: 'hint' }, t('Stronger text, lines and colors, in the light and the dark theme. Mails keep their own colors.')),
          h('div', { class: 'appearance-row' },
            h('div', {}, h('label', { for: 'density' }, t('List density')), select('density', 'density', [['comfortable', t('Comfortable')], ['compact', t('Compact: more on screen')]])),
            h('div', {}, h('label', { for: 'text-size' }, t('Text size')), select('text-size', 'text', [['xsmall', t('Extra small')], ['small', t('Small')], ['normal', t('Normal')], ['large', t('Large')], ['larger', t('Larger')]]))),
          h('div', { class: 'appearance-row' },
            h('div', {}, h('label', { for: 'sidebar-spacing' }, t('Sidebar spacing')), select('sidebar-spacing', 'sidebar', [['compact', t('Compact')], ['tightest', t('Tightest')]])),
            h('div', {}, h('label', { for: 'list-layout' }, t('List layout')), select('list-layout', 'layout', [['two', t('Two lines')], ['one', t('One line')]]))),
          h('div', { class: 'appearance-row' },
            h('div', {}, h('label', { for: 'open-previews' }, t('Open previews')), select('open-previews', 'preview', [['window', t('In a window')], ['beside', t('Beside the mail')]]))),
          h('p', { class: 'hint' }, t('Where a file opens when you click it in a mail. In a window too narrow for a fourth column it opens in a window.')),
          h('p', { class: 'hint' }, t('Saved on this computer only.'))),
        highlightSection(),
        h('fieldset', { class: 'notify-settings' }, h('legend', {}, t('Sidebar sections')),
          onOff('showGroups', t('Groups')), onOff('showFolders', t('Folders')), onOff('showTags', t('Tags')),
          h('p', { class: 'hint' }, t('A section you hide keeps everything in it. Saved on this computer only.'))),
        h('fieldset', { class: 'notify-settings' }, h('legend', {}, t('Groups')),
          !plain && h('label', { for: 'group-count' }, t('Number next to each group')),
          !plain && select('group-count', 'groupCount', [['all', t('All conversations')], ['waiting', t('Waiting for a reply (New and Waiting for Respond)')]]),
          h('p', { class: 'hint' }, t('Groups show every conversation with a client’s domain or address. Make and change them with + next to Groups in the sidebar. Saved on this computer only.'))),
      ] },
      !plain && { id: 'sorting', label: t('Sorting'), icon: 'inbox', content: [rulesSection(session)] },
      { id: 'writing', label: t('Writing'), icon: 'compose', content: [
        h('fieldset', { class: 'signature-settings' }, h('legend', {}, t('Signature')),
          h('p', { class: 'hint' }, t('Added below your message in new mails, replies and forwards. Paste your company logo straight into it, or choose Image.')),
          signature),
        h('fieldset', { class: 'notify-settings' }, h('legend', {}, t('Undo send')),
          h('label', { for: 'send-delay' }, t('Wait before sending')), delay,
          h('p', { class: 'hint' }, t('Time to click Undo after Send, e.g. for a wrong recipient. Saved on this computer only.'))),
      ] },
      { id: 'replies', label: t('Reply Templates'), icon: 'reply', content: [h('fieldset', { class: 'replies-settings' }, h('legend', {}, t('Reply Templates')), repliesList())] },
      { id: 'account', label: t('Account and data'), icon: 'archive', content: [
        later(t('Sign-in on this PC'), rememberSection),
        later(t('Mailbox'), mailboxSection),
        h('fieldset', { class: 'replies-settings' }, h('legend', {}, t('Backup')),
          h('p', { class: 'hint' }, t('Tags, conversations you moved or snoozed, reply templates and your signature are kept on this PC only. Save them to a file to take them to another PC. The file holds no mail, but keep it private.')),
          h('div', { class: 'backup-row' }, h('a', { class: 'button-link', href: '/api/backup', download: '' }, t('Export to a file')), restoreButton(), restorePicker)),
      ] },
      session.version && { id: 'version', label: t('Version'), icon: 'refresh', content: [versionSection(session.version)] },
    ].filter(Boolean)),
    onSubmit: async () => {
      if (editor) await saveSignature(editor.html());
      if (Number(fetchEvery.value) !== every) session.pollSeconds = (await api('PUT', 'fetch-every', { seconds: fetchEvery.value * 60 })).seconds;
      notifications.save();
      write(SEND_DELAY, delay.value);
      saved = true;
      if (support.checked !== supportMode()) { // the sidebar and every list change: draw the whole app again, at the home view
        write(SUPPORT, support.checked ? 'on' : 'off');
        location.hash = support.checked ? '#/new' : '#/all';
        location.reload();
        return;
      }
      // A new language or year style: draw the whole app again. The session stays signed in.
      if (language.value !== lang() || (yearsChosen && years.value !== calendar())) {
        setLang(language.value);
        if (yearsChosen) setCalendar(years.value);
        location.reload();
      }
    },
    onClose: () => { if (!saved) for (const [name, value] of Object.entries(before)) setAppearance(name, value); },
  });
}
