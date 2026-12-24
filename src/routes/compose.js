// Writing: reply templates, drafts, the signature, sending and Schedule send.

import { NotFound } from '../mail/sync.js';
import { SCHEDULED_FOLDER } from '../mail/schedule.js';
import { buildMail, transmit } from '../mail/send.js';
import { isSavedKey, openDraft } from '../mail/saved-draft.js';
import { MAX_MAILS, mailFileNames, mailList, withoutBcc } from '../mail/forward.js';
import { cleanMessage, cleanSignature, isEmptySignature, MAX_SIGNATURE_BYTES } from '../mail/signature.js';
import { HttpError, idParams, mailQuery } from './shared.js';

export function composeRoutes(app, { config, db, htmlLimit }) {
  // ---- reply templates, drafts, people to suggest ----

  const replyBody = { type: 'object', required: ['name', 'body'], properties: { name: { type: 'string', minLength: 1, maxLength: 200 }, body: { type: 'string', minLength: 1, maxLength: 5000 } } };
  const replyName = (name) => {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean) throw new HttpError(400, 'Give the template a name.');
    return clean.slice(0, 80);
  };
  app.get('/api/replies', async (req) => ({ items: db.replies(req.mailbox.account.id) }));
  app.post('/api/replies', { schema: { body: replyBody } }, async (req) => db.addReply(req.mailbox.account.id, replyName(req.body.name), req.body.body));
  app.put('/api/replies/:id', { schema: { params: idParams, body: replyBody } }, async (req) => {
    const saved = db.updateReply(req.mailbox.account.id, req.params.id, replyName(req.body.name), req.body.body);
    if (!saved) throw new NotFound('This reply template no longer exists.');
    return saved;
  });
  app.delete('/api/replies/:id', { schema: { params: idParams } }, async (req) => {
    if (!db.deleteReply(req.mailbox.account.id, req.params.id)) throw new NotFound('This reply template no longer exists.');
    return { ok: true };
  });

  const draftKey = { type: 'object', required: ['key'], properties: { key: { type: 'string', minLength: 1, maxLength: 500 } } };
  const field = (value, max) => String(value ?? '').slice(0, max);
  // The page's own text, cleaned when saved and cleaned again when sent.
  const cleanDraft = (data) => ({ to: field(data.to, 2000), cc: field(data.cc, 2000), bcc: field(data.bcc, 2000), subject: field(data.subject, 1000), quote: ['kept', 'edited', 'none'].includes(data.quote) ? data.quote : 'kept', signature: data.signature === true, html: cleanMessage(field(data.html, htmlLimit)),
    ...mailList(data.mails).length && { mails: mailList(data.mails).slice(0, MAX_MAILS) }, // the mails forwarded together: only which ones
    ...Array.isArray(data.kept) && { kept: data.kept.filter((i) => Number.isInteger(i) && i >= 0).slice(0, 1000) } }); // of a reopened draft: which of its files stay
  app.get('/api/draft', { schema: { querystring: draftKey } }, async (req) => ({ data: db.draft(req.mailbox.account.id, req.query.key) }));
  app.put('/api/draft', {
    bodyLimit: htmlLimit + 1024 * 1024,
    schema: { body: { type: 'object', required: ['key', 'data'], properties: { key: draftKey.properties.key, data: { type: 'object' } } } },
  }, async (req) => {
    const { data } = req.body;
    // Never cut: half a picture is worse than no draft.
    if (typeof data.html === 'string' && data.html.length > htmlLimit) throw new HttpError(413, 'The message is too big to send. Remove or shrink a picture.');
    db.saveDraft(req.mailbox.account.id, req.body.key, cleanDraft(data), Date.now());
    return { ok: true };
  });
  app.delete('/api/draft', { schema: { querystring: draftKey } }, async (req) => ({ ok: db.deleteDraft(req.mailbox.account.id, req.query.key) }));

  app.get('/api/contacts', {
    schema: { querystring: { type: 'object', required: ['q'], properties: { q: { type: 'string', minLength: 1, maxLength: 100 } } } },
  }, async (req) => ({ items: db.contacts(req.mailbox.account.id, req.query.q.trim(), req.mailbox.address) }));

  // ---- signature ----

  app.get('/api/signature', async (req) => ({ html: db.signature(req.mailbox.account.id) }));

  app.put('/api/signature', {
    bodyLimit: MAX_SIGNATURE_BYTES * 1.5,
    schema: { body: { type: 'object', required: ['html'], properties: { html: { type: 'string' } } } },
  }, async (req) => {
    const html = cleanSignature(req.body.html);
    if (Buffer.byteLength(html) > MAX_SIGNATURE_BYTES) throw new HttpError(413, 'The signature is too big. Use a smaller image.');
    db.setSignature(req.mailbox.account.id, isEmptySignature(html) ? '' : html);
    return { html: db.signature(req.mailbox.account.id) };
  });

  // ---- sending ----

  const mailLimit = config.maxAttachmentBytes + htmlLimit + 12 * 1024 * 1024;

  /** Reads the writing form and builds the mail, to send now, to schedule or (`incomplete`) to save as a draft. */
  async function readMail(req, { incomplete = false } = {}) {
    const fields = {};
    const files = [];
    let size = 0;
    for await (const part of req.parts()) {
      if (part.type !== 'file') {
        // The parser cuts a field over its limit without saying so: refuse it rather than send a broken picture.
        if (part.valueTruncated) throw new HttpError(413, 'The message is too big to send. Remove or shrink a picture.');
        fields[part.fieldname] = String(part.value);
        continue;
      }
      const content = await part.toBuffer();
      size += content.length;
      if (size > config.maxAttachmentBytes) throw new HttpError(413, `Attachments can be up to ${config.maxAttachmentBytes / 1024 / 1024} MB in total.`);
      files.push({ name: part.filename, type: part.mimetype, content });
    }
    const mode = ['reply', 'forward'].includes(fields.mode) ? fields.mode : 'new';
    const { mailbox } = req;
    const uploaded = files.length;
    // Mails forwarded together: each one a file. One that is gone stops the sending, so the agent knows it would be missing.
    const mails = mailList(fields.mails);
    if (mails.length > MAX_MAILS) throw new HttpError(400, `Up to ${MAX_MAILS} mails can be forwarded together. These conversations have ${mails.length}.`);
    const names = mailFileNames(mails.map((m) => m.subject));
    for (const [i, m] of mails.entries()) {
      let source;
      try { source = await mailbox.source(m.folder, m.uid); } catch (error) {
        if (error instanceof NotFound) throw new HttpError(409, `“${m.subject || '(no subject)'}” is no longer in the mailbox. Remove it from this mail, then send again.`);
        throw error;
      }
      const content = withoutBcc(source);
      size += content.length;
      if (size > config.maxAttachmentBytes) throw new HttpError(413, `Attachments can be up to ${config.maxAttachmentBytes / 1024 / 1024} MB in total.`);
      files.push({ name: names[i], type: 'message/rfc822', content });
    }
    const accountId = mailbox.account.id;
    // Finishing a draft from the Drafts folder: its files, its quoted original and the mail it answers are taken from there.
    const from = fields.savedUid ? { folder: field(fields.savedFolder, 500), uid: Number(fields.savedUid) } : null;
    let saved = null;
    if (from) {
      const parsed = await mailbox.savedDraft(from.folder, from.uid);
      saved = openDraft(parsed);
      let kept = [];
      try { kept = [].concat(JSON.parse(fields.kept ?? '[]')); } catch { /* none */ }
      const again = saved.files.filter((f) => kept.includes(f.index)).map((f) => ({ name: f.name, type: f.type, content: parsed.attachments[f.index].content }));
      size += again.reduce((sum, f) => sum + f.content.length, 0);
      if (size > config.maxAttachmentBytes) throw new HttpError(413, `Attachments can be up to ${config.maxAttachmentBytes / 1024 / 1024} MB in total.`);
      files.unshift(...again);
    }
    const original = mode === 'new' ? null : await mailbox.read(fields.folder, Number(fields.uid));
    // The signature is part of the message. 'true' only when the page could not load it: then the stored one goes below the message.
    const signature = fields.signature === 'true' ? db.signature(accountId) : '';
    const built = await buildMail({ address: mailbox.address, senderName: db.senderName(accountId) }, { ...fields, html: fields.html ? cleanMessage(fields.html) : '', mode, files, signature, saved, incomplete }, original);
    const warnings = fields.signature === 'true' && !signature ? ['Your signature is not saved on this account, so none was added.'] : [];
    const answers = mode === 'reply' ? original?.messageId ?? null : saved?.inReplyTo ?? null; // the mail this one replies to
    return { fields, mode, original, answers, built, warnings, files: uploaded, from };
  }

  /** The draft has become a mail (or a newer draft): takes it out of Drafts. That it stayed is worth a warning, never an error. */
  async function dropDraft(req, from, warnings, text) {
    if (!from) return;
    try { await req.mailbox.dropDraft(from); } catch (error) {
      req.log.error({ reason: error.message }, 'removing a draft failed');
      warnings.push(text);
    }
  }

  // ---- Save draft: a draft in the Drafts folder on the mail server, for this app, the webmail, Outlook and phones ----

  app.get('/api/drafts', { schema: { querystring: mailQuery } }, async (req) => {
    const { mailbox } = req;
    const { folder, uid } = req.query;
    const parsed = await mailbox.savedDraft(folder, uid);
    if (await mailbox.schedule?.holds(await mailbox.source(folder, uid), parsed.subject)) throw new HttpError(409, 'This mail is scheduled. Open it under Scheduled to change its time or to cancel it.');
    const { quote, inReplyTo, references, ...draft } = openDraft(parsed);
    return { ...draft, quoteHtml: quote?.editable ?? null };
  });

  app.post('/api/drafts', { bodyLimit: mailLimit }, async (req) => {
    const { mailbox } = req;
    const { fields, built, warnings, from } = await readMail(req, { incomplete: true });
    const saved = await mailbox.saveDraft(built.copy, built.messageId).catch((error) => {
      req.log.error({ reason: error.message }, 'saving a draft failed');
      throw error.statusCode ? error : new HttpError(502, 'The mail server did not accept the draft.');
    }); // the new one first: if this fails, the one before is still there
    await dropDraft(req, from, warnings, 'An older version of this draft is still in the Drafts folder. Delete it there.');
    const key = field(fields.draftKey, 500);
    if (key) db.deleteDraft(mailbox.account.id, key); // it is on the mail server now
    mailbox.emit('change', 'mail');
    return { ...saved, warnings };
  });

  app.post('/api/send', { bodyLimit: mailLimit }, async (req) => {
    const { mailbox } = req;
    const accountId = mailbox.account.id;
    const { fields, original, answers, built, warnings, from } = await readMail(req);
    const rejected = await transmit(config, mailbox.credentials, built);

    // From here on the mail is out. Problems become warnings, never an error that invites sending twice.
    if (rejected.length) warnings.push(`The mail server refused these recipients: ${rejected.join(', ')}.`);
    await dropDraft(req, from, warnings, 'Sent, but the draft is still in the Drafts folder. Delete it there, so nobody sends it again.');
    let saved = true;
    try {
      if (config.saveSent) await mailbox.saveSent(built.copy);
      await mailbox.sync();
      for (let i = 0; !config.saveSent && i < 5 && !db.findMessage(accountId, built.messageId); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        await mailbox.sync();
      }
    } catch (error) {
      req.log.error({ reason: error.message }, 'saving to Sent failed');
      saved = false;
      warnings.push('Sent, but no copy was saved in the Sent folder.');
    }

    const sent = db.findMessage(accountId, built.messageId);
    const about = original?.messageId ?? answers;
    const source = about ? db.findMessage(accountId, about) : null;
    const conversationId = sent?.conversationId ?? source?.conversationId ?? null;
    const markDone = fields.markDone === 'true';
    if (conversationId && (markDone || (!saved && answers))) {
      const through = sent?.id ?? Math.max(Number(fields.lastId) || 0, source?.id ?? 0);
      db.move(accountId, conversationId, markDone ? 'done' : 'responded', through, Date.now());
      mailbox.emit('change');
    }
    return { conversationId, warnings };
  });

  // ---- schedule send: the mail server keeps the mail and sends it itself (src/mail/zimbra.js) ----

  const YEAR = 366 * 24 * 60 * 60 * 1000;
  const scheduleOf = (req) => {
    if (!req.mailbox.schedule) throw new HttpError(404, 'This mail server cannot schedule mail.');
    return req.mailbox.schedule;
  };
  const sendTime = (value) => {
    const at = Math.round(Number(value));
    if (!(at > Date.now())) throw new HttpError(400, 'Choose a time in the future.');
    if (at > Date.now() + YEAR) throw new HttpError(400, 'Choose a time within a year.');
    return at;
  };
  const scheduledId = { type: 'object', properties: { id: { type: 'string', pattern: '^[\\w:-]{1,80}$' } } };

  app.get('/api/scheduled', { schema: { querystring: { type: 'object', properties: { fresh: { type: 'boolean' } } } } }, async (req) => {
    if (!req.mailbox.schedule) return { available: false, items: [] };
    return { available: true, items: await req.mailbox.schedule.list({ fresh: req.query.fresh }) };
  });

  app.post('/api/schedule', { bodyLimit: mailLimit }, async (req) => {
    const schedule = scheduleOf(req);
    const { fields, answers, built, warnings, files, from } = await readMail(req);
    const at = sendTime(fields.at); // after the upload, so a slow one cannot end in the past
    const own = { source: answers, key: field(fields.draftKey, 500) || null,
      draft: cleanDraft({ ...fields, quote: fields.quoteState, signature: fields.signed === 'true' }), files };
    const id = await schedule.add(built, at, own);
    // From here on the mail is scheduled: warnings only, as for a sent mail.
    if (own.key) db.deleteDraft(req.mailbox.account.id, own.key); // kept with the scheduled mail now
    await dropDraft(req, from, warnings, 'The draft is still in the Drafts folder. Delete it there, so nobody sends it again.');
    if (!schedule.zimbra.savesSent) warnings.push('Your mail account does not save sent mail, so this reply will not show as Responded. Turn on “Save a copy to Sent” in the webmail.');
    req.mailbox.emit('change');
    return { id, at, warnings };
  });

  app.post('/api/scheduled/:id/time', {
    schema: { params: scheduledId, body: { type: 'object', properties: { at: { type: 'integer' }, now: { type: 'boolean' } } } },
  }, async (req) => {
    const at = req.body.now ? Date.now() : sendTime(req.body.at);
    try { await scheduleOf(req).move(req.params.id, at, { now: req.body.now }); } finally { req.mailbox.emit('change'); }
    if (req.body.now) req.mailbox.syncSoon();
    return { at };
  });

  // The mail goes to Trash on the mail server; the agent's text comes back as a draft, unless another one is there already.
  app.delete('/api/scheduled/:id', { schema: { params: scheduledId } }, async (req) => {
    const { mailbox } = req;
    const accountId = mailbox.account.id;
    const schedule = scheduleOf(req);
    // One that came out of Drafts goes back there, whole: read it before it is cancelled.
    const whole = isSavedKey(db.scheduled(accountId, req.params.id)?.key) ? await mailbox.source(SCHEDULED_FOLDER, req.params.id) : null;
    let own;
    try { own = await schedule.cancel(req.params.id); } finally { mailbox.emit('change'); }
    if (whole) {
      const saved = await mailbox.saveDraft(whole, null).catch((error) => { req.log.error({ reason: error.message }, 'putting a cancelled mail back into Drafts failed'); return null; });
      mailbox.emit('change');
      return { key: null, kept: false, files: 0, saved };
    }
    if (!own) return { key: null, kept: false, files: 0 };
    if (db.draft(accountId, own.key)) return { key: own.key, kept: false, files: own.files };
    db.saveDraft(accountId, own.key, own.draft, Date.now());
    return { key: own.key, kept: true, files: own.files };
  });
}
