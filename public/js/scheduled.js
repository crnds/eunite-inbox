// Mails waiting on the mail server to go out: how one is shown, in the Scheduled list and in its conversation.
import { h, peopleNames, subjectOf } from './util.js';
import { icon } from './ui.js';
import { wakeText } from './snooze.js';
import { t } from './i18n.js';

/** The folder name that /api/mail takes for a mail waiting to go out (src/mail/schedule.js). */
export const SCHEDULED_FOLDER = '//scheduled';
const LATE_MS = 5 * 60_000; // the mail server may need a moment after the time
/** The mail server should have sent it by now. */
export const isLate = (m, now = Date.now()) => now - m.at > LATE_MS;
export const isDue = (m, now = Date.now()) => now >= m.at;

/** act(kind, mail, anchor): 'time', 'now' or 'cancel'. */
function buttons(m, act) {
  const button = (kind, label, extra = {}) => h('button', { type: 'button', class: 'tool', 'data-focus': `${kind}-${m.id}`, ...extra, onclick: (e) => act(kind, m, e.currentTarget) }, label);
  return h('div', { class: 'scheduled-actions' }, button('time', t('Change time'), { 'aria-haspopup': 'dialog' }), button('now', [icon('send'), t('Send now')]), button('cancel', t('Cancel sending')));
}

const lateText = (m) => t('Not sent. It was due {time}. Send it now or choose another time.', { time: wakeText(m.at) });

/** A row of the Scheduled list; `href` opens the mail in the reading pane. */
export function scheduledRow(m, href, act) {
  const late = isLate(m);
  const text = h('span', { class: 'row-text' },
    h('span', { class: 'row-top' }, h('span', { class: 'row-who' }, t('To {names}', { names: peopleNames(m.to) || t('(no recipient)') })), h('time', { class: 'wake', datetime: new Date(m.at).toISOString() }, isDue(m) && !late ? t('Sending…') : wakeText(m.at))),
    h('span', { class: 'row-subject' }, subjectOf(m.subject)),
    late && h('span', { class: 'problem' }, lateText(m)));
  return h('li', { class: 'scheduled-row' }, href ? h('a', { href, class: 'row' }, text) : h('div', { class: 'row' }, text), buttons(m, act));
}

/** The notice above a conversation whose reply is waiting to go out, or (`alone`) above that mail itself. */
export function scheduledNote(m, act, alone = false) {
  const time = wakeText(m.at);
  const [due, waiting] = alone ? [t('Sending…'), t('Scheduled for {time}', { time })] : [t('Your reply is being sent…'), t('Reply scheduled for {time}', { time })];
  const late = isLate(m);
  return h('div', { class: `scheduled-note${late ? ' late' : ''}` }, icon('schedule'),
    h('p', {}, late ? lateText(m) : isDue(m) ? due : waiting), buttons(m, act));
}
