// A draft in the Drafts folder on the mail server, read back to go on writing. The draft is a complete mail, so Zimbra,
// Outlook or a phone can finish it too, and one written there opens here. Nothing about it is kept in the database.
import { cleanHtml, escapeHtml } from './render.js';
import { cleanMessage, cleanSignature, plainText } from './signature.js';

/** The key of what is typed in a reopened draft since it was last saved to the server (the `drafts` table). */
export const isSavedKey = (key) => typeof key === 'string' && key.startsWith('saved:');

/** Addresses still half typed cannot stand in To, Cc or Bcc: they wait in this header, which a mail that is sent never has. */
export const UNFINISHED = 'X-Inbox-Unfinished';

// buildMail() writes both. The quoted original is the last thing in a mail, and no other part keeps a class through cleaning.
const TEXT_START = /<div class="mail-text"[^>]*>/i;
const QUOTE_START = /<div\b[^>]*\bclass="(?:[^"]* )?mail-quote(?: [^"]*)?"[^>]*>/i;
const PICTURE = /^image\/(png|jpe?g|gif|webp)$/i;

const people = (field) => [].concat(field ?? []).flatMap((f) => f.value).flatMap((v) => v.group ?? [v]).filter((v) => v.address)
  .map(({ name, address }) => (!name ? address : `${/[",;<>@()\\]/.test(name) ? `"${name.replace(/["\\]/g, '')}"` : name} <${address}>`));

function unfinished(parsed) {
  try { return JSON.parse(decodeURIComponent(String(parsed.headers?.get(UNFINISHED.toLowerCase()) ?? '').replace(/\s+/g, ''))) ?? {}; } catch { return {}; }
}

/**
 * @param parsed the draft, from mailparser
 * @returns {{to:string, cc:string, bcc:string, subject:string, html:string, quote:null|{html:string, text:string, attachments:object[], editable:string},
 *   files:Array<{index:number, name:string, type:string, size:number}>, inReplyTo:string|null, references:string[]}}
 *   html: what the agent wrote, its pictures as data: URLs, as the editor wants it; quote: the original mail below it, kept as it is
 */
export function openDraft(parsed) {
  const attachments = parsed.attachments ?? [];
  const byCid = new Map(attachments.filter((a) => a.cid && PICTURE.test(a.contentType)).map((a) => [a.cid, a]));
  const inText = new Set();
  const withPictures = (html, used = new Set()) => html.replace(/(\bsrc\s*=\s*)(["'])cid:([^"']+)\2/gi, (match, start, mark, id) => {
    let cid = id;
    try { cid = decodeURIComponent(id); } catch { /* as it is */ }
    const a = byCid.get(cid);
    if (!a) return match;
    used.add(cid);
    return `${start}"data:${a.contentType.toLowerCase()};base64,${a.content.toString('base64')}"`;
  });

  let html = parsed.html || `<div>${escapeHtml((parsed.text ?? '').trimEnd()).replace(/\r?\n/g, '<br>')}</div>`;
  let quote = null;
  const from = QUOTE_START.exec(html);
  if (from) {
    const original = html.slice(from.index + from[0].length);
    html = html.slice(0, from.index);
    const { html: kept, usedCids } = cleanHtml(original, { attachments, images: 'quote', keepCid: true });
    quote = { html: kept, text: `\n\n${plainText(kept)}`, attachments: attachments.filter((a) => a.cid && usedCids.has(a.cid)), editable: cleanSignature(withPictures(original)) };
  }
  html = cleanMessage(withPictures(html.replace(TEXT_START, ''), inText)); // its closing tag has no partner now, so cleaning drops it

  const rest = unfinished(parsed);
  const field = (name) => [...people(parsed[name]), ...[].concat(rest[name] ?? []).filter((v) => typeof v === 'string')].join(', ');
  return {
    to: field('to'), cc: field('cc'), bcc: field('bcc'), subject: parsed.subject ?? '', html, quote,
    files: attachments.map((a, index) => ({ index, name: a.filename || `attachment-${index + 1}`, type: a.contentType, size: a.content.length, cid: a.cid }))
      .filter((a) => !a.cid || !(inText.has(a.cid) || quote?.attachments.some((q) => q.cid === a.cid))).map(({ cid, ...a }) => a),
    inReplyTo: parsed.inReplyTo || null, references: [].concat(parsed.references ?? []),
  };
}
