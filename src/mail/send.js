// Builds, sends and files outgoing mail.
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import addressparser from 'nodemailer/lib/addressparser/index.js';
import { escapeHtml, quoteOriginal } from './render.js';
import { isEmptySignature, signatureParts } from './signature.js';
import { TEXT_SIZES } from './text-sizes.js';
import { tlsOptions } from '../config.js';

export class SendError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

export function parseRecipients(text) {
  return addressparser(text ?? '', { flatten: true }).map((p) => {
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(p.address ?? '')) throw new SendError(`“${p.address || p.name}” is not a valid email address.`);
    return { name: p.name, address: p.address };
  });
}

/**
 * @param {object} draft {mode:'new'|'reply'|'forward', to, cc, bcc, subject, text or html, files, signature}
 *   html: the message as cleaned HTML (pictures as data: URLs); it wins over text
 *   signature: the agent's stored signature HTML, already cleaned, or empty for none
 * @param {object|null} original parsed source mail for a reply or forward
 */
export async function buildMail({ address, senderName }, draft, original) {
  const to = parseRecipients(draft.to);
  const cc = parseRecipients(draft.cc);
  const bcc = parseRecipients(draft.bcc);
  if (!to.length && !cc.length && !bcc.length) throw new SendError('Add at least one recipient.');

  // quote 'false': the agent left the original out, or edited it into the message themselves.
  const quote = original && draft.quote !== 'false' ? quoteOriginal(original, draft.mode) : { text: '', html: '' };
  const domain = address.split('@')[1];
  // Below what the agent wrote, above the quoted or forwarded mail.
  const signature = draft.signature && !isEmptySignature(draft.signature) ? signatureParts(draft.signature, domain) : { html: '', text: '', attachments: [] };
  // The message: rich (cleaned HTML, pasted pictures sent inline) or, from older callers, plain text.
  const written = draft.html ? signatureParts(draft.html, domain, 'image') : null;
  const body = written ? written.text : draft.text ?? '';
  const bodyHtml = written ? `<div style="font-size:${TEXT_SIZES.standard}pt">${written.html}</div>` : `<div style="white-space:pre-wrap">${escapeHtml(body)}</div>`;
  const mail = {
    messageId: `<${randomUUID()}@${domain}>`,
    from: senderName ? { name: senderName, address } : address,
    to, cc, bcc,
    subject: (draft.subject ?? '').replace(/[\r\n]+/g, ' '),
    text: body + (signature.text ? `\n\n${signature.text}` : '') + quote.text,
    html: `${bodyHtml}${signature.html ? `<br><div class="signature">${signature.html}</div>` : ''}${quote.html}`,
    attachments: [...draft.files.map((f) => ({ filename: f.name, content: f.content, contentType: f.type, contentDisposition: 'attachment' })), ...(written?.attachments ?? []), ...signature.attachments],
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
