// The preview of an attachment: a window over the app, or a fourth column beside the mail (Settings → Appearance, and a button in the
// preview itself). It is one <dialog> inside the shell for both, opened in the one way or the other. It is never moved in the page, or
// the frame of a Word file would load again. Beside the mail it stays until × closes it, whatever is read meanwhile: files are compared with other mails.
import { copyText, h, source, fileSize, mailRef, personName, subjectOf } from './util.js';
import { icon, openDialog } from './ui.js';
import { t } from './i18n.js';
import { app } from './state.js';
import { appearance, setAppearance } from './settings.js';
import { go } from './navigation.js';
import { pdfViewer } from './pdf-viewer.js';
import { sheetViewer } from './sheet-viewer.js';
import { documentViewer } from './document-viewer.js';
import { imageViewer } from './image-viewer.js';

const PREVIEW_TEXT_BYTES = 512 * 1024;
/** The viewer for each kind the server names in `preview` (src/mail/preview.js); 'text' is shown as it is. */
const VIEWERS = { pdf: pdfViewer, image: imageViewer, sheet: sheetViewer, table: sheetViewer, document: documentViewer };
const LEAST_REM = 17.5 + 24 + 24; // list, mail and file; the same numbers are in app.css (.beside)
const STILL_MS = 500;

/** Copy, for a text or CSV preview: `ready(text)` turns it on once the file is there. It copies the whole file, also when only its start is shown. */
function copyButton() {
  let text = '';
  let timer = null;
  const said = h('span', { class: 'sr', role: 'status' });
  const show = (name, label) => { button.title = label; button.replaceChildren(icon(name), h('span', { class: 'preview-label' }, label)); };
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

/** Is there room for a fourth column? The sidebar counts as wide as it is: collapsed, the column fits in a smaller window. */
function fits() {
  const { shell } = app.ui;
  const sidebar = parseFloat(getComputedStyle(shell).gridTemplateColumns); // the first column; on a phone the only one
  return shell.clientWidth - sidebar >= LEAST_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);
}

/** The mail gets narrower or wider, so longer or shorter: what the agent clicked stays where it was on the screen, or as near as the header and the reply bar, now higher, let it. */
function holdStill(anchor) {
  const pane = app.ui?.reading;
  if (!pane?.contains(anchor)) return;
  const at = anchor.getBoundingClientRect().top;
  const keep = () => {
    if (!anchor.isConnected) return;
    const { top, height } = anchor.getBoundingClientRect();
    const from = pane.querySelector('.thread > header')?.getBoundingClientRect().bottom ?? 0;
    const to = pane.querySelector('.answer.offer')?.getBoundingClientRect().top ?? pane.getBoundingClientRect().bottom;
    pane.scrollTop += top - Math.max(from + 8, Math.min(at, to - height - 8));
  };
  const watcher = new ResizeObserver(keep);
  const stop = () => { watcher.disconnect(); for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) removeEventListener(type, stop, true); };
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) addEventListener(type, stop, { capture: true, passive: true });
  watcher.observe(pane);
  for (const el of pane.querySelectorAll('.paper, .turn, .thread > header, .answer.offer')) watcher.observe(el); // the frames of the mails find their new height a little later
  setTimeout(stop, STILL_MS);
}

let current = null; // the one open preview
export const closePreview = () => current?.close();
/** Something else is being read. A file beside the mail stays and says where it is from; a window would cover the new mail, so it closes. */
export const mailChanged = () => current?.mailChanged();

/** "From another mail: Kim Lee, Offer", with a way back, while the mail of the file (`ref`) is not the one that is open. */
function originLine(ref) {
  const { open } = app.state;
  const address = location.hash;
  const { subject, messages = [] } = app.thread?.data ?? {};
  const from = messages.find((m) => mailRef(m) === ref)?.from;
  const name = [from && personName(from), subjectOf(subject)].filter(Boolean).join(', ');
  const element = h('p', { class: 'preview-from', hidden: true }, h('span', {}, t('From another mail:')),
    h('button', { type: 'button', class: 'link', title: name, onclick: () => go(address) }, h('span', { class: 'preview-from-name' }, name)));
  const isOpen = (now) => !!now && (open?.id ? now.id === open.id : !!now.folder && mailRef(now) === ref);
  return { element, draw() { element.hidden = isOpen(app.state.open); } };
}

/** Shows an attachment instead of downloading it. `anchor`: its card in the mail. */
export function preview(ref, a, anchor) {
  closePreview();
  const url = source.previewUrl(ref, a.index);
  let body;
  const copy = a.preview === 'text' || a.preview === 'table' ? copyButton() : null;
  const viewer = VIEWERS[a.preview]?.(url, a.name, copy?.ready);
  if (viewer) body = viewer.element;
  else {
    body = h('pre', { class: 'preview-text', tabindex: '0' }, t('Loading…'));
    fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(t('This file cannot be shown.')))))
      .then((text) => { body.textContent = text.length > PREVIEW_TEXT_BYTES ? `${text.slice(0, PREVIEW_TEXT_BYTES)}\n…` : text; copy.ready(text); }, (e) => { body.textContent = e.message; });
  }

  const { shell } = app.ui;
  const size = t('Download ({size})', { size: fileSize(a.size) });
  let wanted = appearance('preview') === 'beside'; // for this file: another choice in Settings is for the next one
  let beside = wanted && fits();
  const turn = h('button', { type: 'button', class: 'icon-button small preview-turn', onclick: () => {
    wanted = !beside;
    setAppearance('preview', wanted ? 'beside' : 'window');
    look();
    turn.focus();
  } });
  const drawTurn = () => {
    const label = beside ? t('Show in a window') : t('Show beside the mail');
    turn.title = label;
    turn.setAttribute('aria-label', label);
    turn.replaceChildren(icon(beside ? 'window' : 'beside'));
    turn.hidden = !beside && !fits();
  };

  /** Beside the mail or in a window: looked at again when the window, the text size or the sidebar changes. */
  const look = () => {
    if (current !== shown) return;
    if (shell.classList.contains('resizing')) { addEventListener('pointerup', () => setTimeout(look), { once: true }); return; }
    const over = [...document.querySelectorAll('dialog:modal')].find((el) => el !== shown.element);
    if (over) { over.addEventListener('close', () => setTimeout(look), { once: true }); return; } // never on top of what is being done there
    const next = wanted && fits();
    if (next !== beside) {
      beside = next;
      holdStill(anchor);
      shown.setModal(!beside);
    }
    drawTurn();
  };
  const watcher = new ResizeObserver(look);
  if (beside) holdStill(anchor);
  drawTurn();
  const shown = openDialog({
    title: a.name, wide: true, host: shell, modal: !beside, body,
    kind: `file-preview ${viewer ? `viewer-preview ${a.preview === 'table' ? 'sheet' : a.preview}-preview` : 'text-preview'}`,
    notice: ['sheet', 'table', 'document'].includes(a.preview) ? t('This is only a preview. Layout and content may look different; open the real file for accuracy.') : null,
    tools: [...copy?.elements ?? [], h('a', { class: 'preview-download', href: source.attachmentUrl(ref, a.index), download: a.name, title: size }, icon('download'), h('span', { class: 'preview-label' }, size)), turn],
    onClose() {
      if (current === shown) current = null;
      watcher.disconnect();
      removeEventListener('eunite-appearance', look);
      viewer?.close();
    },
  });
  const origin = originLine(ref);
  shown.element.querySelector('.dialog-head').append(origin.element);
  shown.mailChanged = () => { if (beside) origin.draw(); else shown.close(); };
  const { close } = shown;
  shown.close = () => { if (current === shown) current = null; if (beside) holdStill(anchor); close(); };
  current = shown;
  watcher.observe(shell);
  watcher.observe(shell.querySelector('.sidebar'));
  addEventListener('eunite-appearance', look);
}
