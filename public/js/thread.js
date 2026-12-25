import { copyText, h, api, markedBy, source, mailRef, longSpan, fullDate, fileSize, personName, peopleNames, subjectOf, toast, exactDate } from './util.js';
import { keywordPattern } from './keywords.js';
import { markFrame } from './mark-frame.js';
import { MOVES, FOLDER_ROLES, unanswered } from './labels.js';
import { answer } from './composer.js';
import { icon, openDialog, openMenu } from './ui.js';
import { tagChip } from './tags.js';
import { scheduledNote, SCHEDULED_FOLDER } from './scheduled.js';
import { snoozeMenu, wakeText } from './snooze.js';
import { t } from './i18n.js';
import { pdfViewer } from './pdf-viewer.js';
import { sheetViewer } from './sheet-viewer.js';
import { documentViewer } from './document-viewer.js';
import { imageViewer } from './image-viewer.js';
import { fileKind, FILE_ICONS } from './file-kind.js';
import { parseMailto } from './mailto.js';
import { folderIcon } from './user-folders.js';

const DAY = 86_400_000;

const IMAGE_TYPE = /^data:(image\/(?:png|jpe?g|gif|webp));base64,/i;

/**
 * Right-click on a picture inside a mail: a small menu to save it. The frame is sandboxed without scripts,
 * so the page listens from outside. Pictures that came inside the mail (data:) are saved from here; one still
 * on a web server opens in the browser, because the page may not fetch from other sites.
 */
function pictureMenu(frame, event, img) {
  const src = img.getAttribute('src') || '';
  const inline = IMAGE_TYPE.exec(src);
  const remote = /^https?:\/\//i.test(src);
  if (!inline && !remote) return;
  event.preventDefault();
  const zoom = parseFloat(getComputedStyle(frame).zoom) || 1;
  const box = frame.getBoundingClientRect();
  const anchor = h('span', { class: 'menu-anchor', 'aria-hidden': 'true' });
  anchor.style.left = `${box.left + event.clientX * zoom}px`;
  anchor.style.top = `${box.top + event.clientY * zoom}px`;
  document.body.append(anchor);
  const save = () => {
    const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) => c.charCodeAt(0)); // fetch() of a data: address is not allowed by the page policy
    const blob = new Blob([bytes], { type: inline[1] });
    const url = URL.createObjectURL(blob);
    const name = (img.getAttribute('alt') || img.getAttribute('title') || t('Picture')).replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 60) || t('Picture');
    const ext = inline[1].split('/')[1].replace('jpeg', 'jpg');
    const link = h('a', { href: url, download: /\.(png|jpe?g|gif|webp)$/i.test(name) ? name : `${name}.${ext}` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const items = inline
    ? [{ icon: 'download', label: t('Save image'), run: () => { try { save(); } catch { toast(t('The picture could not be saved.')); } } }]
    : [{ icon: 'download', label: t('Open image in browser'), run: () => { frame.contentWindow?.open(src, '_blank', 'noopener,noreferrer'); } }];
  const menu = openMenu(anchor, t('Picture'), items);
  menu.element.addEventListener('toggle', (e) => { if (e.newState === 'closed') anchor.remove(); });
}
const PREVIEW_TEXT_BYTES = 512 * 1024;

function standing(c, autoDoneDays) {
  const ago = Math.max(0, Date.now() - c.since);
  const who = personName(c.people[0]);
  const time = longSpan(ago);
  if (c.status === 'waiting' && c.reason === 'snooze-ended') return t('Back from snooze. {who} has waited {time} for a reply.', { who, time });
  if (c.status === 'new') return t('New request. {who} has waited {time} for a first reply.', { who, time });
  if (c.status === 'waiting') return t('{who} has waited {time} for a reply.', { who, time });
  if (c.status === 'snoozed') return t('Snoozed until {when}. It comes back to Waiting then, or sooner if {who} writes.', { when: wakeText(c.since), who });
  if (c.status === 'responded') {
    const left = Math.max(1, Math.ceil(autoDoneDays - ago / DAY));
    return t('Answered {time} ago. Moves to Done in {n} days unless {who} writes again.', { time, n: left, who });
  }
  if (c.status === 'done' && c.reason === 'history') return t('Older mail from before you started using eUnite Inbox. Reopen it if it still needs a reply.');
  if (c.status === 'done') return c.reason === 'auto-closed' ? t('Closed automatically after {days} days without a reply from {who}.', { days: autoDoneDays, who }) : t('Marked done {time} ago.', { time });
  return c.reason === 'manual' ? t('Moved here by you. No reply expected.') : t('Automated mail. No reply expected.');
}

/** The viewer for each kind the server names in `preview` (src/mail/preview.js); 'text' is shown as it is. */
const VIEWERS = { pdf: pdfViewer, image: imageViewer, sheet: sheetViewer, table: sheetViewer, document: documentViewer };
/** Copy, for a text or CSV preview: `ready(text)` turns it on once the file is there. It copies the whole file, also when only its start is shown. */
function copyButton() {
  let text = '';
  let timer = null;
  const said = h('span', { class: 'sr', role: 'status' });
  const show = (name, label) => button.replaceChildren(icon(name), label);
  const button = h('button', { type: 'button', class: 'preview-copy', disabled: true, onclick: () => {
    const done = copyText(text);
    show(done ? 'done' : 'copy', done ? t('Copied') : t('Could not copy'));
    said.textContent = button.textContent;
    clearTimeout(timer);
    timer = setTimeout(() => { show('copy', t('Copy')); said.textContent = ''; }, 2000);
  } });
  show('copy', t('Copy'));
  return { elements: [said, button], ready(all) { text = all; button.disabled = !all; } };
}

/** An attachment shown in a dialog instead of downloaded. */
async function preview(ref, a) {
  const url = source.previewUrl(ref, a.index);
  let body;
  const copy = a.preview === 'text' || a.preview === 'table' ? copyButton() : null;
  const viewer = VIEWERS[a.preview]?.(url, a.name, copy?.ready);
  if (viewer) body = viewer.element;
  else {
    body = h('pre', { class: 'preview-text' }, t('Loading…'));
    fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(t('This file cannot be shown.')))))
      .then((text) => { body.textContent = text.length > PREVIEW_TEXT_BYTES ? `${text.slice(0, PREVIEW_TEXT_BYTES)}\n…` : text; copy.ready(text); }, (e) => { body.textContent = e.message; });
  }
  openDialog({ title: a.name, wide: true, kind: viewer ? `viewer-preview ${a.preview === 'table' ? 'sheet' : a.preview}-preview` : '', onClose: () => viewer?.close(), body,
    notice: ['sheet', 'table', 'document'].includes(a.preview) ? t('This is only a preview. Layout and content may look different; open the real file for accuracy.') : null,
    tools: [...copy?.elements ?? [], h('a', { class: 'preview-download', href: source.attachmentUrl(ref, a.index), download: a.name }, icon('download'), t('Download ({size})', { size: fileSize(a.size) }))] });
}

/** One attachment: a square with its type's icon (or, for a picture that may be previewed, the picture itself), its name and size, and Download. */
function attachmentCard(ref, a, pattern) {
  const { kind, label } = fileKind(a.name, a.type);
  const typeIcon = () => h('span', { class: `file-icon file-kind-${kind}` }, icon(FILE_ICONS[kind]));
  const square = a.preview === 'image'
    ? h('span', { class: 'file-thumb' }, h('img', { src: source.previewUrl(ref, a.index), alt: '', loading: 'lazy', decoding: 'async', onerror: () => square.replaceWith(typeIcon()) }))
    : typeIcon();
  const what = [square, h('span', { class: 'attachment-text' }, h('span', { class: 'attachment-name' }, markedBy(a.name, pattern)), h('small', {}, [label, fileSize(a.size)].filter(Boolean).join(' · ')))];
  const file = { href: source.attachmentUrl(ref, a.index), download: a.name, title: t('Download {name}', { name: a.name }), 'aria-label': t('Download {name}', { name: a.name }) };
  // The card opens the preview and Download saves the file; without a preview the whole card is the download.
  return h('li', { class: 'attachment' }, a.preview
    ? [h('button', { type: 'button', class: 'attachment-main', title: t('Preview {name}', { name: a.name }), 'aria-label': t('Preview {name}', { name: a.name }), onclick: () => preview(ref, a) }, what), h('a', { ...file, class: 'attachment-get' }, t('Download'))]
    : h('a', { ...file, class: 'attachment-main only' }, what, h('span', { class: 'attachment-get' }, t('Download'))));
}

/**
 * The open conversation, or one mail from a folder or from search. update() keeps opened mails and any reply being written in place.
 * onAction(kind, data): 'delete', 'spam', 'notspam', 'restore', 'forever'. `role` is the folder's job when a single mail is shown;
 * 'scheduled': a mail waiting to go out, which can be read, moved to another time or cancelled, but not answered;
 * 'drafts': a draft, to read, go on writing or delete.
 */
export class ThreadView {
  #words = null;    // the keywords marked, and their patterns
  #patterns = null;
  #messages = new Map();
  #composer = null;

  constructor({ settings, onMove, onBack, onSent, tagById, onPickTags, onSetTags, onUnread, onAction, onMailto, userFolder, onPickFolder, onScheduled, onScheduledAction, onSaved, onContinue, role = null }) {
    Object.assign(this, { settings, onMove, onBack, onSent, onScheduled, onScheduledAction, onSaved, onContinue, tagById, onPickTags, onSetTags, onUnread, onAction, onMailto, userFolder, onPickFolder, role });
    this.title = h('h1', { tabindex: '-1' });
    this.chips = h('span', { class: 'thread-tags' });
    this.standing = h('p', { class: 'standing' });
    this.moves = h('div', { class: 'moves' });
    this.snoozeButton = h('button', { type: 'button', 'aria-haspopup': 'true', onclick: () => snoozeMenu(this.snoozeButton, (until) => this.onMove(this.data, 'snoozed', until)) }, icon('snooze'), t('Snooze'));
    this.tagButton = h('button', { type: 'button', class: 'tag-button', 'aria-haspopup': 'dialog', onclick: () => this.onPickTags(this.tagButton, this.data) }, icon('tag'), t('Tags'));
    this.folderButton = h('button', { type: 'button', class: 'tag-button folder-button', 'aria-haspopup': 'dialog', title: t('Move to a folder'), onclick: () => this.onPickFolder(this.folderButton, this.data) });
    this.moreButton = h('button', { type: 'button', class: 'more-actions', title: t('More actions'), 'aria-label': t('More actions'), 'aria-haspopup': 'true', onclick: () => this.#more() }, icon('more'));
    this.scheduled = h('div', { class: 'scheduled-notes', role: 'status', hidden: true }); // replies waiting to go out
    this.list = h('ol', { class: 'turns' });
    this.answerArea = h('div', { class: 'answer' }); // Reply, Reply all, Forward: pinned at the bottom of the pane
    this.composeArea = h('div', { class: 'answer compose-top', hidden: true }); // the reply box, above the newest mail
    this.element = h('article', { class: 'thread' },
      // The header stays at the top of the pane; in a small window only its first part, .thread-top, does (app.css).
      h('header', {}, h('div', { class: 'thread-top' }, h('button', { type: 'button', class: 'back', title: t('Back to list'), 'aria-label': t('Back to list'), onclick: onBack }, icon('back')),
        h('div', { class: 'thread-title' }, this.title, this.chips)), this.standing,
        h('div', { class: 'thread-actions' }, this.moves, this.snoozeButton, this.tagButton, this.folderButton, this.moreButton)),
      this.scheduled, this.composeArea, this.list, this.answerArea);
  }

  #more() {
    const act = (kind) => () => this.onAction(kind, this.data);
    const where = this.role === 'trash' ? [{ label: t('Move to Inbox'), icon: 'inbox', run: act('restore') }, { label: t('Delete for good'), icon: 'trash', danger: true, run: act('forever') }]
      : this.role === 'junk' ? [{ label: t('Not spam'), icon: 'inbox', run: act('notspam') }, { label: t('Delete'), icon: 'trash', danger: true, run: act('delete') }]
        : [this.role !== 'drafts' && { label: t('Report spam'), icon: 'spam', run: act('spam') }, { label: t('Delete'), icon: 'trash', danger: true, run: act('delete') }].filter(Boolean);
    if (this.role === 'scheduled') { openMenu(this.moreButton, t('More actions'), [{ label: t('Print'), icon: 'print', run: () => this.print() }]); return; }
    const { unread } = this.data; // as the label says, also when the mail just opened becomes read meanwhile
    openMenu(this.moreButton, t('More actions'), [
      this.data.status && { label: unread ? t('Mark read') : t('Mark unread'), icon: 'new', run: () => this.onUnread({ ...this.data, unread }) },
      { label: t('Expand all'), icon: 'expand', run: () => this.expandAll(true) },
      { label: t('Collapse all'), icon: 'collapse', run: () => this.expandAll(false) },
      { label: t('Print'), icon: 'print', run: () => this.print() },
      ...where,
    ].filter(Boolean));
  }

  /** Opens or collapses every mail; the newest one stays open. */
  expandAll(open) {
    const newest = this.data?.messages.length ? mailRef(this.data.messages.at(-1)) : null;
    for (const [key, view] of this.#messages) view.setOpen(open || key === newest);
    const views = [...this.#messages.values()];
    return Promise.all(views.map((v) => v.ready));
  }

  /** When the open mails can be shown: the newest is complete, and the others are too or had a moment more. */
  async ready() {
    const views = [...this.#messages.values()]; // newest first
    await views[0]?.ready;
    await Promise.race([Promise.all(views.map((v) => v.ready)), new Promise((r) => setTimeout(r, 150))]);
  }

  /** Opens every mail, waits for them to load, then prints the conversation alone. */
  async print() {
    await Promise.race([this.expandAll(true), new Promise((r) => setTimeout(r, 5000))]);
    document.body.classList.add('printing');
    window.addEventListener('afterprint', () => document.body.classList.remove('printing'), { once: true });
    window.print();
  }

  #drawTags(conversation) {
    const ids = conversation.tags ?? [];
    this.folderButton.hidden = !conversation.status;
    const folder = this.userFolder(conversation.userFolder);
    this.folderButton.replaceChildren(folder ? folderIcon(folder) : icon('folder'), h('span', { class: 'chip-name' }, folder?.name ?? t('Folder')));
    this.tagButton.hidden = !conversation.status; // a mail found by search is not a sorted conversation
    this.snoozeButton.hidden = this.settings.support === false || !['new', 'waiting', 'responded', 'other'].includes(conversation.status);
    const focused = this.chips.contains(document.activeElement);
    this.chips.replaceChildren(...ids.map(this.tagById).filter(Boolean).map((tg) =>
      tagChip(tg, () => this.onSetTags(conversation.id, ids.filter((x) => x !== tg.id)).then(() => this.tagButton.focus(), () => {}))));
    if (focused && !this.chips.contains(document.activeElement)) this.tagButton.focus();
  }

  /** @param conversation from the API, or {messages:[one]} for a mail from a folder or found by search */
  update(conversation) {
    const first = !this.data;
    this.data = conversation;
    this.title.title = subjectOf(conversation.subject); // two lines at most on the screen, so all of it is in the tooltip
    // The keywords of the groups this conversation is in. Mails that are open are marked again only when they changed.
    const words = (conversation.keywords ?? []).join('\n');
    if (words !== this.#words) { this.#words = words; this.#patterns = { text: keywordPattern(conversation.keywords), file: keywordPattern(conversation.keywords, { file: true }) }; }
    this.title.replaceChildren(...[markedBy(this.title.title, this.#patterns.text)].flat());
    this.#drawTags(conversation);
    if (conversation.status) {
      this.element.dataset.status = conversation.status;
      this.standing.textContent = this.settings.support === false ? '' : standing(conversation, this.settings.autoDoneDays);
      this.standing.hidden = this.settings.support === false;
      const focused = this.moves.contains(document.activeElement) && document.activeElement.value;
      // Until the mail is answered, Reply (the bar below) is the main button, not Mark done.
      this.moves.replaceChildren(...(this.settings.support === false ? [] : MOVES[conversation.status]).map(([to, label], i) =>
        h('button', { type: 'button', value: to, class: i === 0 && !unanswered(conversation.status) ? 'primary' : '', onclick: () => this.onMove(this.data, to) }, label)));
      if (focused) this.moves.querySelector(`[value="${focused}"]`)?.focus();
    } else if (this.role === 'scheduled') {
      this.standing.hidden = true; // the notice below says it all
    } else this.standing.textContent = this.role ? t('In {folder} on the mail server.', { folder: FOLDER_ROLES[this.role] ?? t('this folder') }) : t('From the mail server. This mail is not in a sorted conversation.');

    // Newest first. Open: the newest mail and any unread one from someone else; the rest collapsed, a click away.
    const keys = new Set();
    [...conversation.messages].reverse().forEach((m, at) => {
      const key = mailRef(m);
      keys.add(key);
      if (!this.#messages.has(key)) this.#messages.set(key, new MessageView(m, at === 0 || (!m.seen && !m.mine), this.role === 'scheduled' || this.role === 'drafts' ? null : (kind) => this.write(kind, m), this.onMailto, this.#patterns));
      this.#messages.get(key).mark(this.#patterns);
      const { element } = this.#messages.get(key);
      if (this.list.children[at] !== element) this.list.insertBefore(element, this.list.children[at] ?? null);
    });
    for (const [key, view] of this.#messages) if (!keys.has(key)) { view.element.remove(); this.#messages.delete(key); }
    if (this.role === 'drafts') {
      if (first) this.moves.replaceChildren(h('button', { type: 'button', class: 'primary', onclick: (e) => this.onContinue(conversation.messages[0], e.currentTarget) }, icon('edit'), t('Continue writing')));
    } else if (first && this.role !== 'scheduled') this.#offerAnswer();
  }

  /** The replies of this conversation that the mail server sends later. */
  showScheduled(items) {
    const focused = this.scheduled.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const alone = this.role === 'scheduled';
    const own = items.filter((m) => (alone ? m.id === String(this.data?.messages[0].uid) : this.data?.id && m.conversationId === this.data.id));
    if (alone && own.length && own[0].conversationId !== this.answers) {
      this.answers = own[0].conversationId; // the conversation this mail replies to; kept when the mail has gone out
      this.moves.replaceChildren(...(this.answers ? [h('button', { type: 'button', onclick: () => { location.hash = `#/scheduled/${this.answers}`; } }, t('Open the conversation'))] : []));
    }
    this.scheduled.replaceChildren(...own.map((m) => scheduledNote(m, this.onScheduledAction, alone)));
    this.scheduled.hidden = !own.length;
    if (focused) this.scheduled.querySelector(`[data-focus="${focused}"]`)?.focus();
  }

  /** Opens the reply box again for a mail whose scheduled reply was cancelled; its draft is back under the same key. */
  resumeReply(key) {
    const message = this.data?.messages.find((m) => key === `reply:${mailRef(m)}`);
    if (message) this.write('reply', message);
    return !!message;
  }

  #offerAnswer() {
    this.#composer = null;
    this.composeArea.replaceChildren();
    this.composeArea.hidden = true;
    this.answerArea.hidden = false;
    this.answerArea.className = 'answer offer'; // kept at the bottom of the pane while reading
    this.answerArea.replaceChildren(h('div', { class: 'answer-row' },
      h('button', { type: 'button', class: 'primary', onclick: () => this.#write('reply') }, icon('reply'), t('Reply')),
      h('button', { type: 'button', onclick: () => this.#write('all') }, icon('reply-all'), t('Reply all')),
      h('button', { type: 'button', onclick: () => this.#write('forward') }, icon('forward'), t('Forward'))));
  }

  /** The reply or forward being written here, or null. */
  get writing() { return this.#composer; }

  /** Starts a reply (kind 'reply' or 'all') or a forward, to `message` or to the latest client mail, unless one is being written. */
  write(kind, message = null) { if (this.data && !this.#composer) this.#write(kind, message); }

  async #write(kind, message = null) {
    const people = this.data.messages.filter((m) => m.label !== 'auto' && m.label !== 'internal');
    const target = message ?? (kind === 'forward' ? null : people.findLast((m) => m.label === 'client')) ?? people.at(-1) ?? this.data.messages.at(-1);
    try {
      const mail = await api('GET', `mail?${mailRef(target)}`);
      this.#composer = answer(kind, mail, {
        lastId: this.data.lastId, maxBytes: this.settings.maxAttachmentBytes, canFinish: !!this.data.status, canSchedule: this.settings.canSchedule,
        onCancel: () => { this.#offerAnswer(); this.answerArea.querySelector('button').focus(); },
        onScheduled: (result, here) => { if (here) this.#offerAnswer(); this.onScheduled({ ...result, conversationId: kind === 'forward' ? null : this.data.id }); },
        onSaved: (result, here) => { if (here) this.#offerAnswer(); this.onSaved(result); },
        onSent: (result, finished) => { this.#offerAnswer(); this.onSent(result, finished); },
      });
      // The reply box opens at the top, above the newest mail; the pinned buttons step aside meanwhile.
      this.answerArea.hidden = true;
      this.composeArea.replaceChildren(this.#composer.element);
      this.composeArea.hidden = false;
      this.#composer.element.scrollIntoView({ block: 'start' });
      this.#composer.focus();
    } catch (error) { toast(error.message); }
  }
}

class MessageView {
  #loaded = false;
  constructor(message, open, onWrite, onMailto, patterns) {
    this.patterns = patterns;
    this.message = message;
    this.onWrite = onWrite;
    this.onMailto = onMailto;
    this.ready = Promise.resolve();
    const side = message.mine || message.label === 'reply' || message.label === 'internal' ? 'team' : 'client';
    const note = { internal: t('Not sent to the client'), auto: t('Automatic message') }[message.label];
    const waiting = message.folder === SCHEDULED_FOLDER; // it has no sent time yet
    this.body = h('div', { class: 'turn-body' });
    this.toggle = h('button', { type: 'button', class: 'turn-head', 'aria-expanded': 'false', onclick: () => this.setOpen(this.body.hidden) },
      h('span', { class: 'who' }, message.mine ? t('You') : personName(message.from)),
      note && h('span', { class: 'note' }, note),
      waiting ? h('span', { class: 'note' }, t('Not sent yet')) : h('time', { datetime: new Date(message.receivedAt).toISOString() }, fullDate(message.receivedAt)));
    this.element = h('li', { class: `turn ${side}` }, this.toggle, this.body);
    this.setOpen(open);
  }

  setOpen(open) {
    this.body.hidden = !open;
    this.toggle.setAttribute('aria-expanded', String(open));
    if (open && !this.#loaded) this.ready = this.#load();
  }

  /** Marks the keywords in the mail and in its attachments' names; also in a mail whose frame is still loading. */
  mark(patterns) {
    if (patterns === this.patterns) return;
    this.patterns = patterns;
    const frame = this.body.querySelector('.paper iframe');
    if (frame) markFrame(frame, patterns.text);
    for (const name of this.body.querySelectorAll('.attachment-name')) name.replaceChildren(...[markedBy(name.textContent, patterns.file)].flat());
  }

  async #load() {
    this.#loaded = true;
    const loading = h('p', { class: 'hint' }, t('Loading…'));
    this.body.replaceChildren(loading);
    try {
      const mail = await api('GET', `mail?${mailRef(this.message)}`);
      const ref = mailRef(mail);
      const frame = h('iframe', { title: t('Mail from {who}', { who: personName(mail.from) }), sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' });
      const shown = new Promise((resolve) => {
        frame.addEventListener('load', () => {
          resolve();
          const root = frame.contentDocument?.documentElement;
          if (!root) return;
          markFrame(frame, this.patterns.text);
          frame.contentDocument.addEventListener('contextmenu', (e) => { const img = e.target?.closest?.('img'); if (img) pictureMenu(frame, e, img); });
          // An address in a mail is written to from here, not in the computer's mail app. The right button keeps its menu.
          const writeTo = (e) => {
            const link = e.button === 2 ? null : e.target?.closest?.('a[href^="mailto:" i]');
            if (!link) return;
            e.preventDefault();
            this.onMailto(parseMailto(link.getAttribute('href')));
          };
          frame.contentDocument.addEventListener('click', writeTo);
          frame.contentDocument.addEventListener('auxclick', writeTo);
          const fit = () => { frame.style.height = `${Math.ceil(frame.contentDocument.body.getBoundingClientRect().height) + 20}px`; };
          fit();
          new ResizeObserver(fit).observe(frame.contentDocument.body);
        });
      });
      source.showBody(frame, ref, false);
      const images = mail.hasBlockedImages && h('p', { class: 'images' }, `${t('Remote images are hidden, because loading them tells the sender you opened this mail.')} `,
        h('button', { type: 'button', class: 'link', onclick: () => { source.showBody(frame, ref, true); images.remove(); } }, t('Show images')));
      const line = (label, list) => list.length > 0 && h('div', {}, h('dt', {}, label), h('dd', {}, list.map((p) => (p.name ? `${p.name} <${p.address}>` : p.address)).join(', ')));
      const moment = (label, time, shown) => h('div', {}, h('dt', {}, label), h('dd', {}, h('time', { datetime: new Date(time).toISOString() }, shown(time))));
      const zipUrl = mail.attachments.length > 1 && source.zipUrl(ref);
      const files = mail.attachments.length > 0 && h('div', { class: 'attachment-block' },
        h('ul', { class: 'attachments' }, mail.attachments.map((a) => attachmentCard(ref, a, this.patterns.file))),
        zipUrl && h('a', { class: 'download-all', href: zipUrl, download: '' }, icon('download'), t('Download all ({n})', { n: mail.attachments.length })));
      const actions = this.onWrite && h('div', { class: 'turn-actions' },
        h('button', { type: 'button', class: 'tool', 'aria-label': t('Reply to this mail'), onclick: () => this.onWrite('reply') }, icon('reply'), t('Reply')),
        h('button', { type: 'button', class: 'tool', 'aria-label': t('Reply all to this mail'), onclick: () => this.onWrite('all') }, icon('reply-all'), t('Reply all')),
        h('button', { type: 'button', class: 'tool', 'aria-label': t('Forward this mail'), onclick: () => this.onWrite('forward') }, icon('forward'), t('Forward')));
      const content = h('div', { class: 'arriving' }, h('dl', { class: `people${mail.scheduledFor ? ' timed' : ''}` }, line(t('From'), [mail.from]), line(t('To'), mail.to), line(t('Cc'), mail.cc), line(t('Bcc'), mail.bcc),
        mail.scheduledFor && moment(t('Scheduled time'), mail.scheduledFor, fullDate), mail.scheduledFor && mail.date && moment(t('Actual sent time'), mail.date, exactDate)), images, h('div', { class: 'paper' }, frame), files, actions);
      this.body.append(content); // out of sight until the frame has its text and its height
      await Promise.race([shown, new Promise((r) => setTimeout(r, 4000))]);
      loading.remove();
      content.classList.remove('arriving');
    } catch (error) {
      this.#loaded = false;
      this.body.replaceChildren(h('p', { class: 'problem' }, error.message, ' ', h('button', { type: 'button', class: 'link', onclick: () => { this.ready = this.#load(); } }, t('Try again'))));
    }
  }
}
export { peopleNames };
