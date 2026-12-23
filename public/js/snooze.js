// Choosing a time: when a snoozed conversation comes back, and when a scheduled mail goes out.
import { h, toast } from './util.js';
import { openDialog, openMenu } from './ui.js';
import { t, dateLocale } from './i18n.js';

const at = (date, hour) => { const d = new Date(date); d.setHours(hour, 0, 0, 0); return d; };
const addDays = (date, days) => { const d = new Date(date); d.setDate(d.getDate() + days); return d; };
export const wakeText = (time) => new Date(time).toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The usual choices: later today, tomorrow morning, next Monday morning, or a time of one's own. */
export function snoozeChoices(now = new Date()) {
  const choices = [];
  const later = new Date(now.getTime() + 3 * 3600_000);
  later.setMinutes(0, 0, 0);
  if (later.getDate() === now.getDate() && later.getHours() <= 20) choices.push([t('Later today'), later]);
  choices.push([t('Tomorrow'), at(addDays(now, 1), 9)]);
  const monday = at(addDays(now, ((8 - now.getDay()) % 7) || 7), 9);
  if (monday.getTime() - now.getTime() > 2 * 86400_000) choices.push([t('Next week'), monday]);
  return choices;
}

/** The date and time field for a mail that is to go out later starts at the next 9:00: written at 1:00, that is this morning. */
export const nextMorning = (now = new Date()) => (at(now, 9) > now ? at(now, 9) : at(addDays(now, 1), 9));

/** Opens the snooze menu under `anchor`, the last choice opening a date and time field; `onPick(time)` gets the chosen moment in ms. */
export function snoozeMenu(anchor, onPick) {
  const words = { title: t('Snooze until'), submit: t('Snooze'), hint: t('It comes back to Waiting then, or sooner if the client writes.') };
  openMenu(anchor, words.title, [
    ...snoozeChoices().map(([label, time]) => ({ label: `${label} · ${wakeText(time)}`, icon: 'snooze', run: () => onPick(time.getTime()) })),
    { label: t('Choose a date and time…'), icon: 'calendar', run: () => pickTime(words, at(addDays(new Date(), 1), 9), onPick) },
  ]);
}

/** Schedule send has no quick choices, only the date and time field. `current`: the time a scheduled mail has now, to change it. */
export function pickSendTime(onPick, current = null) {
  const title = current ? t('Change time') : t('Schedule send');
  pickTime({ title, submit: title, hint: t('The mail server sends it then, even when this app is closed and the computer is off.') }, current > Date.now() ? new Date(current) : nextMorning(), onPick);
}

function pickTime({ title, submit, hint }, start, onPick) {
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const input = h('input', { id: 'chosen-time', type: 'datetime-local', min: local(new Date()), value: local(start) });
  openDialog({
    title, submit,
    body: [h('label', { for: 'chosen-time' }, t('Date and time')), input, h('p', { class: 'hint' }, hint)],
    async onSubmit() {
      const time = new Date(input.value).getTime();
      if (!(time > Date.now())) throw new Error(t('Choose a time in the future.'));
      onPick(time);
    },
  });
  input.focus();
}
