// Builds, sends and files outgoing mail.
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import addressparser from 'nodemailer/lib/addressparser/index.js';
import { escapeHtml, quoteOriginal } from './render.js';
import { isEmptySignature, signatureParts } from './signature.js';
import { UNFINISHED } from './saved-draft.js';
import { TEXT_SIZES } from './text-sizes.js';
import { tlsOptions } from '../config.js';

export class SendError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+$/;

export function parseRecipients(text) {
  return addressparser(text ?? '', { flatten: true }).map((p) => {
    if (!ADDRESS.test(p.address ?? '')) throw new SendError(`“${p.address || p.name}” is not a valid email address.`);
    return { name: p.name, address: p.address };
  });
}

/** For a draft: the addresses that are complete, and what is still being typed. */
function draftRecipients(text) {
  const typed = addressparser(text ?? '', { flatten: true });
  const whole = (p) => ADDRESS.test(p.address ?? '');
  return { list: typed.filter(whole).map(({ name, address }) => ({ name, address })), rest: typed.filter((p) => !whole(p)).map((p) => [p.name, p.address].filter(Boolean).join(' ')).filter(Boolean) };
}

/**
 * @param {object} draft {mode:'new'|'reply'|'forward', to, cc, bcc, subject, text or html, files, signature}
 *   html: the message as cleaned HTML (pictures as data: URLs); it wins over text
 *   signature: the agent's stored signature HTML, already cleaned, or empty for none
 *   saved: the draft from the Drafts folder being finished (openDraft()): its quoted original and the mail it answers go on
 *   incomplete: a draft to save, not a mail to send: recipients may be missing or half typed
 * @param {object|null} original parsed source mail for a reply or forward
 */
export async function buildMail({ address, senderName }, draft, original) {
  const typed = Object.fromEntries(['to', 'cc', 'bcc'].map((f) => [f, draft.incomplete ? draftRecipients(draft[f]) : { list: parseRecipients(draft[f]), rest: [] }]));
  const [to, cc, bcc] = [typed.to.list, typed.cc.list, typed.bcc.list];
  const unfinished = Object.fromEntries(Object.entries(typed).filter(([, v]) => v.rest.length).map(([f, v]) => [f, v.rest]));
  if (!draft.incomplete && !to.length && !cc.length && !bcc.length) throw new SendError('Add at least one recipient.');

  // quote 'false': the agent left the original out, or edited it into the message themselves.
  const quote = (draft.quote !== 'false' && (original ? quoteOriginal(original, draft.mode) : draft.saved?.quote)) || { text: '', html: '' };
  const domain = address.split('@')[1];
  // Below what the agent wrote, above the quoted or forwarded mail.
  const signature = draft.signature && !isEmptySignature(draft.signature) ? signatureParts(draft.signature, domain) : { html: '', text: '', attachments: [] };
  // The message: rich (cleaned HTML, pasted pictures sent inline) or, from older callers, plain text.
  const written = draft.html ? signatureParts(draft.html, domain, 'image') : null;
  const body = written ? written.text : draft.text ?? '';
  const bodyHtml = written ? `<div class="mail-text" style="font-size:${TEXT_SIZES.standard}pt">${written.html}</div>` : `<div style="white-space:pre-wrap">${escapeHtml(body)}</div>`;
  const mail = {
    messageId: `<${randomUUID()}@${domain}>`,
    from: senderName ? { name: senderName, address } : address,
    to, cc, bcc,
    subject: (draft.subject ?? '').replace(/[\r\n]+/g, ' '),
    text: body + (signature.text ? `\n\n${signature.text}` : '') + quote.text,
    html: `${bodyHtml}${signature.html ? `<br><div class="signature">${signature.html}</div>` : ''}${quote.html && `<div class="mail-quote">${quote.html}</div>`}`, // both classes: openDraft() finds the parts again
    attachments: [...draft.files.map((f) => ({ filename: f.name, content: f.content, contentType: f.type, contentDisposition: 'attachment' })), ...(written?.attachments ?? []), ...signature.attachments,
      ...(quote.attachments ?? []).map((a) => ({ filename: a.filename || 'picture', content: a.content, contentType: a.contentType, cid: a.cid, contentDisposition: 'inline' }))],
    ...Object.keys(unfinished).length && { headers: { [UNFINISHED]: encodeURIComponent(JSON.stringify(unfinished)) } },
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  if (original && draft.mode === 'forward') {
    mail.attachments.push(...original.attachments.map((a) => ({ filename: a.filename || 'attachment', content: a.content, contentType: a.contentType, cid: a.cid,
      ...a.contentType === 'message/rfc822' && { contentDisposition: 'attachment' } }))); // a mail in the mail stays a file
  }
  if (original?.messageId && draft.mode === 'reply') {
    mail.inReplyTo = original.messageId;
    mail.references = [...[].concat(original.references ?? []), original.messageId];
  } else if (draft.saved?.inReplyTo) {
    mail.inReplyTo = draft.saved.inReplyTo;
    mail.references = draft.saved.references.length ? draft.saved.references : [draft.saved.inReplyTo];
  }

  const node = new MailComposer(mail).compile();
  const envelope = node.getEnvelope();
  const raw = await node.build();
  node.keepBcc = true; // only the copy in Sent shows Bcc
  const copy = await node.build();
  return { messageId: mail.messageId, envelope, raw, copy };
}

export async function transmit(config, credentials, { envelope, raw }) {
  const { host, port, security } = config.smtp;
  const transport = nodemailer.createTransport({
    host, port, secure: security === 'tls', requireTLS: security === 'starttls', ignoreTLS: security === 'none',
    auth: credentials, tls: tlsOptions(config), connectionTimeout: 15_000,
  });
  try {
    const result = await transport.sendMail({ envelope, raw });
    return result.rejected ?? [];
  } catch (error) {
    const reason = error.response ?? error.message;
    if (error.code === 'EAUTH') throw new SendError('The mail server refused to send with your account. Ask your administrator to check sending (SMTP) access.', 502);
    throw new SendError(`Not sent. The mail server said: ${reason}`, 502);
  } finally {
    transport.close();
  }
}
