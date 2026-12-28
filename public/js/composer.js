import { h, api, fileSize, mailRef, personName, shortDate, subjectOf, toast, MOD } from './util.js';
import { sendDelay } from './settings.js';
import { loadSignatureSurely } from './signature.js';
import { signatureEditor } from './editor.js';
import { suggestRecipients } from './contacts.js';
import { repliesMenu } from './replies.js';
import { t, serverText } from './i18n.js';
import { icon, openDialog, openMenu } from './ui.js';
import { pickSendTime } from './snooze.js';
import { fileKind, FILE_ICONS } from './file-kind.js';

const SAVE_AFTER_MS = 600;

/** Draft saves waiting for a pause in typing, per open composer. */
const unsaved = new Set();

/** Saves every draft now, e.g. before the app restarts for an update. */
export async function flushDrafts() {
  await Promise.all([...unsaved].map((save) => save()));
}

/**
 * The writing form. The message is rich text; drafts are kept by the app, so they survive a restart.
 * @param {object} o {mode:'new'|'reply'|'forward', source, to, cc, bcc, subject, body, draft, lastId, maxBytes, canFinish, canSchedule, onSent, onScheduled, onSaved, onCancel, onHold}
 *   mails: other mails that go along as files (.eml), [{folder, uid, subject, from, date, size}]; label: the form's name
 *   saved: a draft from the Drafts folder being finished, {folder, uid, html, quoteHtml, files:[{index, name, type, size}]}; its files stay on
 *   the mail server and are named by index (`kept`), its quoted original is in `quoteHtml` or null
 *   onHold: the mail is on its way to the server, so notices at the bottom of the window (Undo) must be in reach
 */
export function composer(o) {
  let files = [];
  let mails = o.mails ?? [];
  let kept = o.saved?.files ?? [];
  const initial = { to: (o.to ?? []).join(', '), cc: (o.cc ?? []).join(', '), bcc: (o.bcc ?? []).join(', '), subject: o.subject ?? '' };
  const withSuggestions = (label, name, value) => {
    const input = h('input', { name, type: 'text', value, autocomplete: 'off', spellcheck: 'false', id: `field-${name}-${o.draft.replace(/\W/g, '')}` });
    const wrap = h('div', { class: `field${name === 'subject' ? '' : ' has-suggest'}` }, h('label', { for: input.id }, label), input);
    if (name !== 'subject') suggestRecipients(input);
    return wrap;
  };
  const copies = h('div', { class: 'copies' }, withSuggestions(t('Cc'), 'cc', initial.cc), withSuggestions(t('Bcc'), 'bcc', initial.bcc));
  copies.hidden = !initial.cc && !initial.bcc;
  const showCopies = h('button', { type: 'button', class: 'link show-copies', title: t('Add Cc or Bcc'), onclick: () => { copies.hidden = false; showCopies.hidden = true; copies.querySelector('input').focus(); } }, `${t('Cc')} / ${t('Bcc')}`);
  showCopies.hidden = !copies.hidden;
  const toRow = withSuggestions(t('To'), 'to', initial.to);
  toRow.append(showCopies); // at the right end, no row of its own

  const editor = signatureEditor('', { label: t('Message'), compose: true, onFiles: (dropped) => { files.push(...dropped); drawFiles(); }, onProblem: (text) => { problem.textContent = text; } }); // in the form: a notice would be behind it in full screen
  if (o.body) editor.area.append(...o.body.split('\n').flatMap((line, i) => (i ? [h('br'), line] : [line]))); // not insertText: the box is not on screen yet
  // The signature is part of the text, put in once: the agent changes or deletes it there, and a draft remembers that it was put in.
  let signed = false;
  let untouched = ''; // what the box holds before anyone writes
  const unsignedNote = h('p', { class: 'problem', role: 'status', hidden: true }, t('Your signature could not be loaded here. It is still added when you send.'), ' ',
    h('button', { type: 'button', class: 'link', onclick: () => { prepared = sign(); } }, t('Try again')));
  async function sign() {
    if (o.saved) return; // it was put in before the draft was saved, or written elsewhere
    unsignedNote.hidden = true;
    let html;
    try { html = await loadSignatureSurely(); } catch { unsignedNote.hidden = signed; return; }
    if (!html) return;
    untouched = editor.signatureIs(html);
    if (signed) return;
    editor.addSignature(html);
    signed = true;
    checkSize();
    if (dirty) changed();
  }
  const fileList = h('ul', { class: 'files' });
  const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { files.push(...picker.files); picker.value = ''; drawFiles(); } });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const total = () => [...files, ...mails, ...kept].reduce((sum, f) => sum + f.size, 0) + editor.pictureBytes(); // pictures in the text go out as attachments too
  // The same icon and colour as the attachment cards in a mail, smaller.
  const fileChip = (f) => {
    const { kind, label } = fileKind(f.name, f.type);
    return h('span', { class: 'file-chip' }, h('span', { class: `file-icon file-kind-${kind}` }, icon(FILE_ICONS[kind])),
      h('span', { class: 'file-chip-name' }, f.name), h('small', {}, [label, fileSize(f.size)].filter(Boolean).join(' · ')));
  };
  const mailChip = (m) => h('span', { class: 'file-chip', title: subjectOf(m.subject) }, h('span', { class: 'file-icon file-kind-text' }, icon('new')),
    h('span', { class: 'file-chip-name' }, subjectOf(m.subject)), h('small', {}, [personName(m.from), shortDate(m.date), fileSize(m.size)].join(' · ')));
  function drawFiles() {
    fileList.replaceChildren(...mails.map((m) => h('li', {}, mailChip(m),
      h('button', { type: 'button', class: 'link', 'aria-label': t('Remove {name}', { name: subjectOf(m.subject) }), onclick: () => { mails = mails.filter((x) => x !== m); drawFiles(); changed(); } }, t('Remove')))),
    ...kept.map((f) => h('li', {}, fileChip(f),
      h('button', { type: 'button', class: 'link', 'aria-label': t('Remove {name}', { name: f.name }), onclick: () => { kept = kept.filter((x) => x !== f); drawFiles(); changed(); } }, t('Remove')))),
    ...files.map((f) => h('li', {}, fileChip(f),
      h('button', { type: 'button', class: 'link', 'aria-label': t('Remove {name}', { name: f.name }), onclick: () => { files = files.filter((x) => x !== f); drawFiles(); } }, t('Remove')))));
    checkSize();
  }
  function checkSize() {
    problem.textContent = total() > o.maxBytes ? t('Attachments and pictures are {size}. The limit is {limit} in total.', { size: fileSize(total()), limit: fileSize(o.maxBytes) }) : '';
  }
  editor.area.addEventListener('input', checkSize);

  // The original mail: quoted by the server below the message, edited into the message by the agent, or left out.
  const quoted = o.saved ? o.saved.quoteHtml !== null : o.mode !== 'new';
  let quote = quoted ? 'kept' : 'none';
  const quoteLine = quoted ? h('p', { class: 'hint quote-line' }) : null;
  function drawQuote() {
    if (!quoteLine) return;
    const action = (label, run) => h('button', { type: 'button', class: 'link', onclick: run }, label);
    const forward = o.mode === 'forward';
    if (quote === 'kept') {
      quoteLine.replaceChildren(`${forward ? t('The original mail and its attachments are included below.') : o.saved ? t('The original mail is included below your message.') : t('The original mail is quoted below your reply.')} `,
        action(t('Edit quoted text'), editQuote), ' · ', action(t('Leave it out'), () => { quote = 'none'; drawQuote(); changed(); }));
    } else if (quote === 'edited') quoteLine.replaceChildren(`${t('The quoted text is in your message above, to change as you like.')}${forward ? ` ${t('Attachments are still included.')}` : ''}`);
    else quoteLine.replaceChildren(`${forward ? t('The original text is left out; its attachments are still included.') : t('The original mail is left out.')} `, action(t('Put it back'), () => { quote = 'kept'; drawQuote(); changed(); }));
  }
  async function editQuote() {
    try {
      const html = o.saved ? o.saved.quoteHtml : (await api('GET', `mail/quote?${mailRef(o.source)}&mode=${o.mode}`)).html;
      editor.appendHtml(html);
      quote = 'edited';
      drawQuote();
      changed();
    } catch (error) { problem.textContent = error.message; }
  }

  const repliesButton = h('button', { type: 'button', 'aria-haspopup': 'true', onclick: () => repliesMenu(repliesButton, { insert: (text) => editor.insertText(text), currentText: editor.ownText }) }, t('Reply Templates'));
  const undoButton = h('button', { type: 'button', class: 'undo-send', hidden: true }, t('Undo'));
  const sendButton = h('button', { type: 'submit', class: 'primary', title: `${MOD}+S` }, icon('send'), t('Send'));
  const laterButton = o.canSchedule && h('button', { type: 'button', class: 'primary send-later', title: t('Schedule send'), 'aria-label': t('Schedule send'), 'aria-haspopup': 'true',
    onclick: () => openMenu(laterButton, t('Schedule send'), [{ label: t('Schedule Mail'), icon: 'schedule', run: () => pickSendTime(schedule) }]) }, icon('chevron'));
  const draftButton = h('button', { type: 'button', title: t('Save in the Drafts folder on the mail server'), onclick: () => keepOnServer() }, t('Save draft'));
  const buttons = h('div', { class: 'send-row' },
    laterButton ? h('span', { class: 'send-split' }, sendButton, laterButton) : sendButton, undoButton,
    o.canFinish && h('button', { type: 'submit', value: 'done' }, icon('send'), t('Send and mark done')),
    draftButton,
    h('button', { type: 'button', class: 'link discard', onclick: () => leave({ discard: true }) }, t('Discard')));

  // Above the text: what goes into the mail, with the files chosen right under the buttons. The row below is what happens to it.
  const attachRow = h('div', { class: 'attach-row' },
    h('button', { type: 'button', onclick: () => picker.click() }, icon('attach'), t('Attach files')), repliesButton);

  const form = h('form', { class: 'composer', novalidate: true, 'aria-label': o.label ?? { new: t('Compose mail'), reply: t('Reply'), forward: t('Forward') }[o.mode] },
    toRow, copies,
    o.mode === 'reply' ? h('input', { type: 'hidden', name: 'subject', value: o.subject }) : withSuggestions(t('Subject'), 'subject', initial.subject),
    attachRow, fileList, picker,
    editor.element, unsignedNote,
    quoteLine, problem, buttons);

  // ---- files dropped anywhere on the form ----
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  form.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); form.classList.add('dropping'); } });
  form.addEventListener('dragleave', (e) => { if (!form.contains(e.relatedTarget)) form.classList.remove('dropping'); });
  form.addEventListener('drop', (e) => {
    form.classList.remove('dropping');
    if (!hasFiles(e) || e.defaultPrevented) return;
    e.preventDefault();
    files.push(...e.dataTransfer.files);
    drawFiles();
  });
  form.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') /* the key itself, so a Thai layout sends too */ { e.preventDefault(); form.requestSubmit(form.querySelector('button[type="submit"].primary')); }
  });

  // ---- the draft: kept by the app after a short pause in typing ----
  const draftPath = `draft?key=${encodeURIComponent(o.draft)}`;
  let timer = 0;
  let dirty = false;
  let ready = false;
  let closed = false;
  let held = false; // on its way to the server
  let asking = false;
  const values = () => Object.fromEntries(['to', 'cc', 'bcc', 'subject'].map((n) => [n, form.elements[n].value]));
  /** Is there something here that is not in the form by itself? */
  function written() {
    if (!ready) return dirty;
    const now = values();
    return editor.html() !== untouched || quote !== (quoted ? 'kept' : 'none') || kept.length !== (o.saved?.files.length ?? 0) || now.to !== initial.to || now.cc !== initial.cc || now.bcc !== initial.bcc || (o.mode !== 'reply' && now.subject !== initial.subject);
  }
  function saveDraft() {
    timer = 0;
    unsaved.delete(saveDraft);
    if (closed || !ready) return Promise.resolve();
    return (written() ? api('PUT', 'draft', { key: o.draft, data: { ...values(), html: editor.html(), quote, signature: signed, mails, ...o.saved && { kept: kept.map((f) => f.index) } } }) : api('DELETE', draftPath)).catch(() => {});
  }
  function stopSaving() { closed = true; clearTimeout(timer); unsaved.delete(saveDraft); }
  function changed() { dirty = true; if (ready) { clearTimeout(timer); timer = setTimeout(saveDraft, SAVE_AFTER_MS); unsaved.add(saveDraft); } }
  form.addEventListener('input', changed);
  if (o.saved) { editor.setHtml(o.saved.html); signed = true; untouched = editor.html(); }
  let prepared = api('GET', draftPath).then(({ data }) => {
    if (data && !dirty && !closed) {
      for (const name of ['to', 'cc', 'bcc', 'subject']) if (data[name] !== undefined) form.elements[name].value = data[name];
      editor.setHtml(data.html ?? '');
      signed = data.signature === true; // a draft from before the signature was in the text gets it now
      if (!o.mails && data.mails?.length) { mails = data.mails; drawFiles(); } // back from Cancel; otherwise what was ticked now counts
      if (o.saved && data.kept) { kept = kept.filter((f) => data.kept.includes(f.index)); drawFiles(); }
      if (data.cc || data.bcc) { copies.hidden = false; showCopies.hidden = true; }
      if (quoteLine && ['kept', 'edited', 'none'].includes(data.quote)) { quote = data.quote; drawQuote(); }
    }
  }, () => {}).finally(() => { ready = true; if (dirty) saveDraft(); }).then(sign);

  /** What the server needs to build the mail, to send now or later. */
  function mailData() {
    const data = new FormData();
    for (const name of ['to', 'cc', 'bcc', 'subject']) data.append(name, form.elements[name].value);
    data.append('text', editor.text());
    data.append('html', editor.html());
    data.append('quote', String(quote === 'kept'));
    data.append('mode', o.mode);
    if (o.source) { data.append('folder', o.source.folder); data.append('uid', o.source.uid); }
    if (o.saved) { data.append('savedFolder', o.saved.folder); data.append('savedUid', o.saved.uid); data.append('kept', JSON.stringify(kept.map((f) => f.index))); }
    if (mails.length) data.append('mails', JSON.stringify(mails));
    if (o.lastId) data.append('lastId', o.lastId);
    data.append('signature', String(!unsignedNote.hidden));
    return data;
  }
  const addFiles = (data) => { for (const f of files) data.append('files', f, f.name); }; // last: the server reads the fields first

  /** Turns the form off while the mail is on its way; the answer turns it on again. */
  function hold(button, label) {
    const controls = [...form.querySelectorAll('button')];
    const before = button && [...button.childNodes];
    controls.forEach((b) => { b.disabled = true; });
    held = true;
    o.onHold?.();
    problem.textContent = '';
    if (button) button.textContent = label;
    return () => {
      closed = false;
      held = false;
      controls.forEach((b) => { b.disabled = false; });
      button?.replaceChildren(...before);
    };
  }

  /** Schedule send: the mail server keeps the mail and sends it at `at`. The draft goes with it, for Cancel. */
  async function schedule(at) {
    if (total() > o.maxBytes) { checkSize(); return; }
    const restore = hold(sendButton, t('Scheduling…'));
    await prepared;
    const data = mailData();
    data.append('at', at);
    data.append('draftKey', o.draft);
    data.append('quoteState', quote);
    data.append('signed', String(signed));
    addFiles(data);
    if (timer) { clearTimeout(timer); await saveDraft(); } // kept if it fails after leaving this mail
    stopSaving();
    try {
      const result = await api('POST', 'schedule', data);
      o.onScheduled(result, form.isConnected);
    } catch (error) {
      restore();
      problem.textContent = error.message;
      if (!form.isConnected) toast(t('Not scheduled: {reason} Your draft is kept.', { reason: error.message }));
    }
  }

  /** Save draft: into the Drafts folder on the mail server, files included. The form closes; the draft is opened there to go on. */
  async function saveToServer() {
    if (total() > o.maxBytes) { checkSize(); throw new Error(problem.textContent); }
    const restore = hold(draftButton, t('Saving…'));
    await prepared;
    const data = mailData();
    data.append('draftKey', o.draft);
    addFiles(data);
    if (timer) { clearTimeout(timer); await saveDraft(); } // kept here if it fails after leaving this mail
    stopSaving();
    try {
      const result = await api('POST', 'drafts', data);
      o.onSaved(result, form.isConnected);
    } catch (error) { restore(); throw error; }
  }
  const keepOnServer = () => saveToServer().catch((error) => {
    problem.textContent = error.message;
    if (!form.isConnected) toast(t('The draft was not saved in Drafts: {reason} Your text is kept.', { reason: error.message }));
  });

  /** Would closing the form now lose something? Not while the mail is being sent or saved: that goes on without the form. */
  const asks = () => !closed && !held && (written() || files.length > 0);

  /**
   * Before the form goes: asks whether to save what was written, when there is something. `discard`: the Discard button.
   * @returns {Promise<false|'saved'|'gone'>} false: stay; 'saved': it is in Drafts and onSaved has closed the form
   */
  async function leave({ discard = false } = {}) {
    if (asking) return false;
    const ask = asks();
    if (ask) {
      asking = true;
      const choice = await askToKeep(saveToServer, !!o.saved && !discard);
      asking = false;
      if (choice === 'stay') { editor.area.focus(); return false; }
      if (choice === 'saved') return 'saved';
    }
    if (ask || discard) {
      stopSaving();
      await api('DELETE', draftPath).catch(() => {});
    }
    if (discard) o.onCancel();
    return 'gone';
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (total() > o.maxBytes) { checkSize(); return; }
    const restore = hold(event.submitter, t('Sending…'));
    await prepared; // the draft and the signature are in the text
    const data = mailData();
    const finish = event.submitter?.value === 'done';
    data.append('markDone', String(finish));
    addFiles(data);
    if (timer) { clearTimeout(timer); saveDraft(); } // kept if the agent undoes the send after leaving this mail
    stopSaving();
    if (!(await waitToSend(sendDelay(), undoButton))) {
      restore();
      toast(form.isConnected ? t('Not sent. You can go on writing.') : t('Not sent. Your draft is kept: open the mail again to go on writing.'));
      return;
    }
    try {
      const result = await api('POST', 'send', data);
      api('DELETE', draftPath).catch(() => {});
      if (form.isConnected) o.onSent(result, finish);
      else toast(result.warnings.length ? result.warnings.map(serverText).join(' ') : t('Sent'));
    } catch (error) {
      restore();
      problem.textContent = error.message;
      if (!form.isConnected) toast(t('Not sent: {reason} Your draft is kept.', { reason: error.message }));
    }
  });
  drawQuote();
  drawFiles();
  return { element: form, area: editor.area, asks, leave, focus: () => (form.elements.to.value ? editor.area : form.elements.to).focus() };
}

/**
 * Save draft, Discard or Cancel. Saving happens while the question is open, so a failure is read there and nothing is lost.
 * @param changes the mail is a draft from the Drafts folder: Discard drops only what was changed in it
 * @returns {Promise<'stay'|'saved'|'discard'>}
 */
function askToKeep(save, changes) {
  return new Promise((resolve) => {
    let choice = 'stay';
    let saving = null;
    const { element } = openDialog({
      title: changes ? t('Save your changes to this draft?') : t('Save this mail as a draft?'),
      body: h('p', {}, changes ? t('Without saving, the draft stays in Drafts as it was before.') : t('It has not been sent. Save it in Drafts to go on later, or discard it.')),
      submit: t('Save draft'),
      other: { label: changes ? t('Discard changes') : t('Discard'), run: () => { choice = 'discard'; } },
      async onSubmit() {
        saving = save();
        try { await saving; } catch (error) { saving = null; throw error; }
        choice = 'saved';
      },
      onClose: () => resolve(saving ? saving.then(() => 'saved', () => 'stay') : choice), // Cancel pressed while it is being saved: too late
    });
    element.classList.add('ask-draft');
    element.querySelector('[type="submit"]').focus(); // not Discard, the first button
  });
}

/**
 * Undo send: waits `seconds` before the mail goes to the server. Resolves false when the agent clicks Undo
 * (in the composer or in the notice at the bottom), true when the time is up.
 */
function waitToSend(seconds, undoButton) {
  if (!seconds) return Promise.resolve(true);
  return new Promise((resolve) => {
    let left = seconds;
    let over = false;
    const finish = (send) => { if (over) return; over = true; undoButton.hidden = true; resolve(send); };
    undoButton.onclick = () => { finish(false); };
    undoButton.hidden = false;
    undoButton.disabled = false;
    const tick = () => {
      if (over) return;
      if (left === 0) { toast(t('Sending…')); finish(true); return; }
      toast(t('Sending in {n} s', { n: left }), { label: t('Undo'), run: () => finish(false) }, 1500);
      left -= 1;
      setTimeout(tick, 1000);
    };
    tick();
  });
}

/** Mail to clients stays English, so Fwd: whatever the app's language. */
export const forwarded = (subject) => (/^\s*(fwd?|ส่งต่อ)\s*:/i.test(subject) ? subject : `Fwd: ${subject}`);

/** Builds a reply, reply-all or forward for one opened mail. */
export function answer(kind, mail, rest) {
  const prefixed = (prefix, test) => (test.test(mail.subject) ? mail.subject : `${prefix}: ${mail.subject}`);
  const common = { ...rest, source: mail, draft: `${kind === 'forward' ? 'forward' : 'reply'}:${mailRef(mail)}` };
  if (kind === 'forward') return composer({ ...common, mode: 'forward', subject: forwarded(mail.subject), canFinish: false });
  const { to, cc } = kind === 'all' ? mail.reply.all : { to: mail.reply.to, cc: [] };
  return composer({ ...common, mode: 'reply', to, cc, subject: prefixed('Re', /^\s*(re|ตอบ)\s*:/i) });
}
