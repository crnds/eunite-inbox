// The reading pane, Compose mail, drafts and scheduled mails.

import { h, api, toast, mailRef } from './util.js';
import { pickSendTime, wakeText } from './snooze.js';
import { isDue, isLate, SCHEDULED_FOLDER } from './scheduled.js';
import { ThreadView } from './thread.js';
import { composer, flushDrafts } from './composer.js';
import { icon, leave, openDialog } from './ui.js';
import { t, serverText } from './i18n.js';
import { app, SUPPORT, base, tagById } from './state.js';
import { go, openNext } from './navigation.js';
import { setTags, chooseTags, loadFolders } from './sidebar.js';
import { chooseFolder } from './own-folders.js';
import { drawSelection } from './list.js';
import { moveMail, mailAction, toggleUnread, move } from './batch.js';
import { refresh } from './live.js';
import { mailChanged } from './preview.js';
import { fullScreen } from './full-screen.js';

// ---- schedule send: mails the mail server sends later ----

/** `fresh` asks the mail server itself, not the answer the app kept for half a minute. */
export async function loadScheduled(fresh = false) {
  if (!app.settings?.canSchedule) return;
  const due = app.scheduled.items.filter((m) => isDue(m));
  try { app.scheduled = { items: (await api('GET', `scheduled${fresh ? '?fresh=true' : ''}`)).items, error: null }; } catch (error) { app.scheduled = { ...app.scheduled, error }; }
  if (!app.ui) return;
  // It went out: read what it became in Sent now, since the regular check can be half an hour away.
  if (due.some((m) => !app.scheduled.items.some((x) => x.id === m.id))) api('POST', 'sync').catch(() => {});
  const { count } = app.ui.links.scheduled;
  count.textContent = app.scheduled.items.length || '';
  count.classList.toggle('alert', app.scheduled.items.some((m) => isLate(m))); // a mail that did not go out must be seen
  app.thread?.showScheduled(app.scheduled.items);
  closeGone();
}

/** The waiting mail that is being read has gone out or was cancelled: its conversation takes its place, or nothing. */
function closeGone() {
  const { open } = app.state;
  if (app.scheduled.error || open?.folder !== SCHEDULED_FOLDER || app.scheduled.items.some((m) => m.id === String(open.uid))) return;
  if (app.thread?.answers) { go(`${base()}/${app.thread.answers}`); return; }
  // Not through go(): that would close a Compose mail window that Cancel has just opened.
  history.replaceState(null, '', base());
  app.shownAddress = base();
  app.state.open = null;
  app.thread = null;
  app.ui.shell.classList.remove('is-reading');
  fill(placeholder(t('Choose a conversation to read it.')));
  drawSelection();
}

function scheduledNow({ id, at, warnings, conversationId = null }) {
  const undo = { label: t('Undo'), run: () => scheduledAction('cancel', { id, conversationId }) };
  toast(warnings.length ? `${t('Scheduled for {time}', { time: wakeText(at) })}. ${warnings.map(serverText).join(' ')}` : t('Scheduled for {time}', { time: wakeText(at) }), undo);
  refresh();
}

/** Change time, Send now and Cancel, from the Scheduled list and from the conversation. */
export async function scheduledAction(kind, m, anchor) {
  const path = `scheduled/${encodeURIComponent(m.id)}`;
  const run = async (work) => { try { await work(); } catch (error) { toast(error.message); } refresh(); };
  if (kind === 'time') {
    pickSendTime((at) => run(async () => {
      await api('POST', `${path}/time`, { at });
      toast(t('Scheduled for {time}', { time: wakeText(at) }));
    }), m.at);
  } else if (kind === 'now') run(async () => { await api('POST', `${path}/time`, { now: true }); toast(t('Sending…')); });
  else run(async () => {
    const { key, kept, files, saved } = await api('DELETE', path);
    if (saved) { toast(t('Cancelled. The mail is back in Drafts.'), { label: t('Open'), run: () => go(draftAddress(saved)) }); return; }
    toast(kept ? files ? t('Cancelled. Your text is back; attach the files again.') : t('Cancelled. Your text is back.')
      : key ? t('Cancelled. You have another draft there already, so this mail is only in Trash.') : t('Cancelled. The mail is in Trash.'));
    if (kept) resumeDraft(key, m.conversationId);
  });
}

let toResume = null; // the draft to open once its conversation is on the screen
/** Opens what was written, where it was written. */
function resumeDraft(key, conversationId) {
  if (key === 'new') { go(`${base()}/new`); return; }
  if (key.startsWith('mails:')) { showNewMail({ to: [], draft: key }); return; } // the mails to forward are in the draft
  if (key.startsWith('new:')) { showNewMail({ to: key.slice(4).split(',') }); return; }
  if (!conversationId) return; // a forward: its draft is there when the agent forwards that mail again
  if (app.thread?.data?.id === conversationId) { app.thread.resumeReply(key); return; }
  toResume = { key, conversationId };
  go(`${base()}/${conversationId}`);
}

// ---- reading pane ----

const placeholder = (text) => h('p', { class: 'placeholder' }, text);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PATIENCE_MS = 1000; // how long the pane waits for a complete mail before it shows what there is

/** Puts something in the pane at once, in place of whatever is there or on its way. */
function fill(content) {
  app.ui.reading.removeAttribute('aria-busy');
  app.ui.reading.replaceChildren(content);
}

/** Tells the pane how high the part of the header is that stays at its top, so what is scrolled to does not end up behind it. */
const headSize = new ResizeObserver(() => {
  const header = app.thread?.element.querySelector(':scope > header');
  if (header) app.ui?.reading.style.setProperty('--head', `${header.offsetHeight || header.firstChild.offsetHeight}px`); // 0: a small window, where only .thread-top stays
});

/** The new conversation takes the place of the old one. Its element is not moved: a frame that moves loads again. */
function swapIn(element) {
  const { reading } = app.ui;
  for (const el of [...reading.children]) if (el !== element) el.remove();
  element.classList.remove('arriving');
  reading.removeAttribute('aria-busy');
  reading.scrollTop = 0;
  headSize.disconnect();
  for (const part of element.querySelectorAll(':scope > header, :scope > header > .thread-top')) headSize.observe(part);
}

export async function showOpen() {
  mailChanged(); // a file beside the mail stays, to be compared with this one
  app.thread?.exitFullScreen();
  app.thread = null;
  const { open } = app.state;
  if (!open) { closeNewMail(); fill(placeholder(t('Choose a conversation to read it.'))); return; }
  if (open.compose) { fill(placeholder(t('Choose a conversation to read it.'))); showNewMail(); return; }
  closeNewMail();
  const view = new ThreadView({ settings: { ...app.settings, support: SUPPORT }, onScheduled: scheduledNow, onScheduledAction: scheduledAction, onSaved: draftSaved, onContinue: continueDraft, onMove: move, onBack: () => go(base()), onSent: sent, tagById, onPickTags: chooseTags, onSetTags: setTags, onUnread: toggleUnread, onAction: mailAction, onMailto: showNewMail, userFolder: (id) => app.userFolders.find((f) => f.id === id), onPickFolder: (anchor, c) => chooseFolder(anchor, [c]), role: open.id ? null : open.folder === SCHEDULED_FOLDER ? 'scheduled' : app.folders.find((f) => f.path === open.folder)?.role ?? null });
  app.thread = view;
  // In one step: what was read stays until the new mail is complete, built out of sight beside it. Drawn piece by piece, every
  // step from mail to mail would flicker. What stays takes no clicks meanwhile, and fades when it takes long (app.css).
  const { reading } = app.ui;
  const current = () => app.thread === view && app.ui?.reading === reading;
  for (const el of [...reading.children]) if (el.classList.contains('arriving')) el.remove(); else el.inert = true;
  reading.setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => { if (current()) fill(placeholder(t('Loading…'))); }, PATIENCE_MS);
  try {
    const data = open.id ? await api('GET', `conversations/${open.id}`) : await loadSingle(open);
    if (!current()) return;
    clearTimeout(slow);
    view.element.classList.add('arriving');
    view.update(data);
    view.showScheduled(app.scheduled.items);
    reading.append(view.element); // on the page, or its frames would not load
    await Promise.race([view.ready(), pause(PATIENCE_MS)]);
    if (!current()) return;
    swapIn(view.element);
    view.title.focus({ preventScroll: true });
    if (toResume && toResume.conversationId === open.id) view.resumeReply(toResume.key);
    toResume = null;
  } catch (error) {
    if (current()) fill(h('div', { class: 'placeholder' }, h('p', {}, error.message), h('button', { type: 'button', onclick: () => go(base()) }, t('Back to list'))));
  } finally { clearTimeout(slow); }
}

async function loadSingle(ref) {
  const mail = await api('GET', `mail?${mailRef(ref)}`);
  const mine = mail.from.address === app.settings.email;
  return { subject: mail.subject, people: [mail.from], messages: [{ ...ref, label: mine ? 'reply' : 'client', mine, seen: true, from: mail.from, to: mail.to, receivedAt: mail.date ?? Date.now() }] };
}
function closeNewMail() {
  if (!app.newMailDialog) return;
  const dialog = app.newMailDialog;
  app.newMailDialog = null;
  dialog.close();
}
/** `prefill` (from an address clicked in a mail, or mails to forward together, with a `title`) has its own draft and opens over what is being read. */
export function showNewMail(prefill = null) {
  if (app.newMailDialog) return; // already open: a refresh must not wipe what was typed
  let leaving = false;
  const finish = (hash) => { leaving = true; app.newMailDialog = null; dialog.close(); if (hash) go(hash); };
  const form = composer({
    mode: 'new', draft: 'new', maxBytes: app.settings.maxAttachmentBytes, canFinish: false, canSchedule: app.settings.canSchedule,
    onScheduled: (result, here) => { if (here) finish(prefill ? null : base()); prefill?.onGone?.(); scheduledNow(result); },
    onSaved: (result, here) => { if (here) finish(prefill ? null : base()); prefill?.onGone?.(); draftSaved(result); },
    ...prefill && { ...prefill, draft: (prefill.draft ?? `new:${prefill.to.join(',').toLowerCase()}`).slice(0, 500), label: prefill.title },
    onHold: () => full.set(false),
    onCancel: () => { finish(prefill ? null : base()); prefill?.onDiscard?.(); },
    onSent: (result) => {
      report(t('Sent'), result.warnings);
      prefill?.onGone?.();
      if (prefill) { finish(null); refresh(); } else finish(result.conversationId ? `#/responded/${result.conversationId}` : base());
    },
  });
  const titleId = 'compose-title';
  const dialog = h('dialog', { class: 'dialog compose-dialog', 'aria-labelledby': titleId });
  const full = fullScreen(dialog, { area: form.area }); // before the Escape below: in full screen it only goes back
  dialog.append(
    h('div', { class: 'dialog-form' },
      h('header', { class: 'compose-head' }, h('h2', { id: titleId }, prefill?.title ?? t('Compose mail')), full.button,
        h('button', { type: 'button', class: 'icon-button small compose-close', title: t('Close'), 'aria-label': t('Close'), onclick: () => close() }, icon('close'))),
      form.element));
  const close = async () => { if (await form.leave() === 'gone') dialog.close(); };
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || dialog.querySelector('.popover:not([data-leaving])')) return; // an open menu closes first
    e.preventDefault();
    close();
  });
  dialog.addEventListener('cancel', (e) => { if (e.target === dialog) { e.preventDefault(); close(); } }); // closed by the system in another way
  dialog.addEventListener('close', async () => {
    leave(dialog);
    if (app.newMailDialog === dialog) app.newMailDialog = null;
    if (leaving) return;
    leaving = true;
    await flushDrafts(); // still being sent: kept until it is out
    if (app.state.open?.compose) go(base());
  });
  app.newMailDialog = dialog;
  app.newMailForm = form;
  document.body.append(dialog);
  dialog.showModal();
  form.focus();
}

const draftAddress = ({ folder, uid }) => `#/folder/${encodeURIComponent(folder)}${uid ? `/m/${uid}` : ''}`;

/** After Save draft: it is in the Drafts folder now, a click away. */
function draftSaved(result) {
  toast([t('Saved in Drafts'), ...result.warnings.map(serverText)].join('. '), { label: t('Open'), run: () => go(draftAddress(result)) });
  loadFolders(); // Drafts may have just been made
  refresh();
}

/** The [i] beside the Drafts heading: what keeps a draft from going out twice. The parts about Schedule send only where there is one. */
export function aboutDrafts() {
  const rules = () => [
    [t('Sent, changed or deleted somewhere else'), t('If a draft was already sent, changed or deleted in the webmail, in Outlook or on a phone, the app does not send it again and tells you why.')],
    app.settings.canSchedule && [t('Scheduled mails'), t('The mail server keeps mails that wait for their time in this folder too. They do not open as drafts here. Change their time or cancel them under Scheduled.')],
    app.settings.canSchedule && [t('Cancelled mails'), t('If you schedule a saved draft and then cancel it, the whole mail comes back to Drafts, with its files.')],
  ].filter(Boolean);
  const label = t('How drafts are kept from being sent twice');
  return h('button', { type: 'button', class: 'icon-button small about-drafts', title: label, 'aria-label': label, 'aria-haspopup': 'dialog',
    onclick: () => openDialog({ title: label, cancel: t('Close'), body: h('ul', { class: 'facts' }, rules().map(([what, text]) => h('li', {}, h('strong', {}, what), h('span', {}, text)))) }) }, icon('info'));
}

/** Goes on writing a draft from the Drafts folder, in the Compose mail window over the folder. */
async function continueDraft({ folder, uid }, button) {
  const here = location.hash;
  const away = () => { if (location.hash === here) go(base()); }; // that draft is gone: sent, scheduled, or saved again as a new one
  button.disabled = true;
  try {
    const { to, cc, bcc, subject, ...draft } = await api('GET', `drafts?${mailRef({ folder, uid })}`);
    if (location.hash !== here) return;
    showNewMail({ to: [to], cc: [cc], bcc: [bcc], subject, title: t('Draft'), draft: `saved:${mailRef({ folder, uid })}`, saved: { folder, uid, ...draft }, onGone: away,
      onDiscard: async () => { if (await moveMail({ items: [{ folder, uid }] }, 'trash')) { away(); refresh(); } } });
  } catch (error) { toast(error.message); } finally { button.disabled = false; }
}

const report = (text, warnings) => toast(warnings.length ? warnings.map(serverText).join(' ') : text);

function sent(result, finished) {
  report(finished ? t('Sent and marked done') : t('Sent'), result.warnings);
  if (finished) openNext(result.conversationId); else refresh();
}
