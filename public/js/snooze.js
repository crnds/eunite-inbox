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

/** For Schedule send: before work starts, this morning comes first (written at 1:00, sent at 9:00); then as for a snooze. */
export function scheduleChoices(now = new Date()) {
  const morning = at(now, 9);
  if (now.getHours() < 8) return [[t('This morning'), morning], ...snoozeChoices(now).filter(([, time]) => time > morning && time.getDate() !== now.getDate())];
  return snoozeChoices(now);
}

/** A menu of times under `anchor`, the last one opening a date and time field; `onPick(time)` gets the chosen moment in ms. */
function timeMenu(anchor, words, choices, onPick) {
  openMenu(anchor, words.title, [
    ...choices.map(([label, time]) => ({ label: `${label} · ${wakeText(time)}`, icon: words.icon, run: () => onPick(time.getTime()) })),
    { label: t('Choose a date and time…'), icon: 'calendar', run: () => pickTime(words, onPick) },
  ]);
}

/** Opens the snooze menu under `anchor`; `onPick(time)` gets the chosen moment in ms. */
export function snoozeMenu(anchor, onPick) {
  timeMenu(anchor, { title: t('Snooze until'), submit: t('Snooze'), icon: 'snooze', hint: t('It comes back to Waiting then, or sooner if the client writes.') }, snoozeChoices(), onPick);
}

/** The same for a mail that is to go out later. `submit` names the button of the date and time dialog. */
export function scheduleMenu(anchor, onPick, submit = t('Schedule send')) {
  timeMenu(anchor, { title: t('Schedule send'), submit, icon: 'schedule', hint: t('The mail server sends it then, even when this app is closed and the computer is off.') }, scheduleChoices(), onPick);
}

function pickTime({ title, submit, hint }, onPick) {
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const input = h('input', { id: 'chosen-time', type: 'datetime-local', min: local(new Date()), value: local(at(addDays(new Date(), 1), 9)) });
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
