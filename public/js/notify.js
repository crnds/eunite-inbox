// New-mail notices: the agent's choices (kept on this computer only) and the notice itself.
import { personName, subjectOf } from './util.js';
import { t } from './i18n.js';

// name: [localStorage key, allowed values, default]
const PREFS = {
  enabled: ['eunite-inbox-notify', ['on', 'off'], 'on'],
  about: ['eunite-inbox-notify-about', ['all', 'new'], 'all'], // support mode: New and Waiting for Respond, or New only
  detail: ['eunite-inbox-notify-detail', ['full', 'sender', 'none'], 'full'],
  sound: ['eunite-inbox-notify-sound', ['on', 'off'], 'on'],
  focused: ['eunite-inbox-notify-focused', ['on', 'off'], 'off'], // also while the app is in front
  badge: ['eunite-inbox-notify-badge', ['on', 'off'], 'on'],
};

export function notifyPref(name) {
  const [key, values, fallback] = PREFS[name];
  let value = null;
  try { value = localStorage.getItem(key); } catch { /* private mode */ }
  return values.includes(value) ? value : fallback;
}

export function setNotifyPref(name, value) {
  try { localStorage.setItem(PREFS[name][0], value); } catch { /* private mode: not remembered */ }
}

/** The title and text of a notice about these conversations, showing as much as the agent allows. */
function words(fresh, detail) {
  const one = fresh.length === 1;
  const many = t('{n} new mails are waiting', { n: fresh.length });
  if (detail === 'none') return { title: 'eUnite Inbox', body: one ? t('A new mail is waiting') : many };
  const senders = fresh.slice(0, 3).map((c) => personName(c.people[0]));
  const title = one ? senders[0] : many;
  if (detail === 'sender') return { title, body: one ? t('A new mail is waiting') : senders.join('\n') };
  return { title, body: fresh.slice(0, 3).map((c) => subjectOf(c.subject)).join('\n') };
}

/** Shows one notice, if the system lets the app; says whether it did. */
export function showNotice(fresh, { detail = notifyPref('detail'), sound = notifyPref('sound') } = {}, onClick = () => {}) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    const { title, body } = words(fresh, detail);
    const note = new Notification(title, { body, silent: sound === 'off', tag: 'eunite-inbox-waiting' });
    note.onclick = () => { window.focus(); onClick(); note.close(); };
    return true;
  } catch { return false; } // notices are a convenience
}
