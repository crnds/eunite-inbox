// Single mails and their attachments, search, and the folders on the mail server.

import { NotFound } from '../mail/sync.js';
import { SCHEDULED_FOLDER } from '../mail/schedule.js';
import { searchConversations } from '../mail/view.js';
import { parseQuery, localOnly } from '../mail/query.js';
import { zip } from '../mail/zip.js';
import { frameDocument, framePolicy, listAttachments, quoteOriginal } from '../mail/render.js';
import { cleanSignature } from '../mail/signature.js';
import { replyRecipients } from '../mail/recipients.js';
import { mailQuery } from './shared.js';

const PREVIEW = { 'image/png': 'image/png', 'image/jpeg': 'image/jpeg', 'image/gif': 'image/gif', 'image/webp': 'image/webp', 'image/bmp': 'image/bmp', 'text/plain': 'text/plain; charset=utf-8', 'text/csv': 'text/plain; charset=utf-8', 'application/pdf': 'application/pdf' };
const PREVIEW_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', txt: 'text/plain', csv: 'text/csv', log: 'text/plain', pdf: 'application/pdf' };
/**
 * The type a preview may be served as: the declared type and the file name must agree, so an HTML file called x.png stays a download.
 * A PDF must also start as one. The page reads it with its own viewer (pdf.js, scripts in the PDF never run); served with
 * the sandbox policy, so opened on its own the browser's viewer stays off.
 */
function previewType(file) {
  const ext = PREVIEW_EXT[(file.filename ?? '').toLowerCase().split('.').pop()];
  const declared = (file.contentType ?? '').toLowerCase();
  const same = ext && (declared === ext || declared === 'application/octet-stream' || (ext === 'text/csv' && declared === 'text/plain') || (ext === 'image/bmp' && declared === 'image/x-ms-bmp'));
  if (same && ext === 'application/pdf' && file.content?.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
  return same ? PREVIEW[ext] : null;
}

export function mailRoutes(app, { config, db }) {
  // ---- single mails ----

  const addresses = (field) => [].concat(field ?? []).flatMap((f) => f.value).flatMap((v) => v.group ?? [v]).filter((v) => v.address)
    .map((v) => ({ name: v.name ?? '', address: v.address.toLowerCase() }));

  app.get('/api/mail', { schema: { querystring: mailQuery } }, async (req) => {
    const { folder, uid } = req.query;
    const parsed = await req.mailbox.read(folder, uid);
    req.mailbox.markSeen(folder, uid).catch(() => {});
    const self = req.mailbox.address;
    const from = addresses(parsed.from)[0] ?? { name: '', address: '' };
    const to = addresses(parsed.to);
    const cc = addresses(parsed.cc);
    const plain = (list) => list.map((p) => p.address);
    const marker = parsed.headers.get('content-type')?.params?.boundary; // as markerOf() reads it
    return {
      folder, uid, from, to, cc, bcc: addresses(parsed.bcc),
      subject: parsed.subject ?? '',
      date: parsed.date?.getTime() ?? null,
      scheduledFor: marker && folder !== SCHEDULED_FOLDER ? db.scheduledTime(req.mailbox.account.id, marker) : null, // the time the agent chose, once Schedule send has sent it
      attachments: listAttachments(parsed).map((a) => ({ ...a, preview: !!previewType(parsed.attachments[a.index]) })),
      hasBlockedImages: frameDocument(parsed).blocked,
      reply: replyRecipients({ mine: folder === req.mailbox.sentPath || from.address === self, from: from.address, replyTo: plain(addresses(parsed.replyTo)), to: plain(to), cc: plain(cc) }, self),
    };
  });

  app.get('/api/mail/body', { schema: { querystring: mailQuery } }, async (req, reply) => {
    const { folder, uid, images = false } = req.query;
    const parsed = await req.mailbox.read(folder, uid);
    reply.header('Content-Security-Policy', framePolicy(images)).type('text/html; charset=utf-8');
    return frameDocument(parsed, { allowImages: images }).html;
  });

  const attachmentQuery = { querystring: { ...mailQuery, required: ['folder', 'uid', 'index'], properties: { ...mailQuery.properties, view: { type: 'boolean' } } } };
  const fileName = (name) => encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  app.get('/api/mail/attachment', { schema: attachmentQuery }, async (req, reply) => {
    const { folder, uid, index, view = false } = req.query;
    const file = (await req.mailbox.read(folder, uid)).attachments[index];
    if (!file) throw new NotFound('Attachment not found.');
    const name = fileName(file.filename || `attachment-${index + 1}`);
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    // A preview only for pictures, plain text and PDFs (read by pdf.js in the page). Everything else is a download: opening a client's HTML or SVG
    // file on our address could run its scripts.
    const preview = view && previewType(file);
    if (preview) return reply.headers({ 'Content-Disposition': `inline; filename*=UTF-8''${name}` }).type(preview).send(file.content);
    reply.header('Content-Disposition', `attachment; filename*=UTF-8''${name}`).type('application/octet-stream');
    return file.content;
  });

  app.get('/api/mail/attachments', { schema: { querystring: mailQuery } }, async (req, reply) => {
    const parsed = await req.mailbox.read(req.query.folder, req.query.uid);
    const files = listAttachments(parsed).map((a) => ({ name: a.name, content: parsed.attachments[a.index].content }));
    if (!files.length) throw new NotFound('This mail has no attachments.');
    const base = (parsed.subject ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'attachments';
    reply.headers({ 'Content-Disposition': `attachment; filename*=UTF-8''${fileName(`${base} - attachments.zip`)}`, 'Content-Security-Policy': "default-src 'none'; sandbox" }).type('application/zip');
    return zip(files);
  });

  // The quoted original, so the agent can see and change it in the message before sending.
  app.get('/api/mail/quote', {
    schema: { querystring: { ...mailQuery, properties: { ...mailQuery.properties, mode: { enum: ['reply', 'forward'] } } } },
  }, async (req) => {
    const { html } = quoteOriginal(await req.mailbox.read(req.query.folder, req.query.uid), req.query.mode ?? 'reply');
    return { html: cleanSignature(html) };
  });

  const searchQuery = { querystring: { type: 'object', required: ['q'], properties: { q: { type: 'string', minLength: 2, maxLength: 200 } } } };
  const localSearchQuery = { querystring: { type: 'object', required: ['q'], properties: {
    q: { type: 'string', minLength: 2, maxLength: 200 }, unread: { type: 'boolean' }, attachments: { type: 'boolean' }, reverse: { type: 'boolean' },
  } } };
  // Instant: the headers already in the app, with tags, groups and categories, and the list's own filters.
  app.get('/api/search/local', { schema: localSearchQuery }, async (req) => {
    const { q, unread, attachments, reverse } = req.query;
    return searchConversations(config, db, req.mailbox, q, 200, Date.now(), { unread, attachments, reverse });
  });
  /** Aborts when the page stops waiting for this answer. */
  const whileWanted = (reply) => {
    const gone = new AbortController();
    reply.raw.once('close', () => { if (!reply.raw.writableEnded) gone.abort(); });
    return gone.signal;
  };
  // Slower: the mail text, on the mail server.
  app.get('/api/search', { schema: searchQuery }, async (req, reply) => {
    const q = parseQuery(req.query.q);
    const found = localOnly(q) ? { items: [], limited: false } : await req.mailbox.search(q, whileWanted(reply));
    return { ...found, terms: q.terms };
  });
  // After the results: a piece of the text of the newest ones. A POST only because it names many mails.
  app.post('/api/search/excerpts', { schema: { body: { type: 'object', required: ['q', 'items'], properties: { q: { type: 'string', minLength: 2, maxLength: 200 }, items: { type: 'array', maxItems: 100, items: { type: 'object', required: ['folder', 'uid'], properties: { folder: { type: 'string' }, uid: { type: 'integer', minimum: 1 } } } } } } } }, async (req, reply) => {
    const { words } = parseQuery(req.body.q);
    return { items: words.length ? await req.mailbox.excerpts(req.body.items, words, whileWanted(reply)) : [] };
  });

  // ---- folders as they are on the mail server ----

  app.get('/api/folders', async (req) => ({ items: await req.mailbox.listFolders({ fresh: true }) }));
  // How many mails the inbox holds on the mail server, as of the last round (shown beside Inbox in the sidebar). Asks the server nothing.
  app.get('/api/folders/counts', async (req) => ({ inbox: req.mailbox.counts().find((c) => c.path === config.incomingFolders[0])?.exists ?? null }));
  app.get('/api/folder', {
    schema: { querystring: { type: 'object', required: ['path'], properties: { path: { type: 'string', minLength: 1, maxLength: 500 }, page: { type: 'integer', minimum: 0, default: 0 } } } },
  }, async (req) => req.mailbox.browse(req.query.path, req.query.page));

  // Delete (to Trash), report spam (to Junk), back to the inbox, or delete for good. By mail or by whole conversation.
  app.post('/api/mail/move', {
    schema: { body: { type: 'object', required: ['to'], properties: {
      to: { type: 'string', minLength: 1, maxLength: 500 },
      ids: { type: 'array', maxItems: 5000, items: { type: 'integer' } },
      items: { type: 'array', maxItems: 5000, items: { type: 'object', required: ['folder', 'uid'], properties: { folder: { type: 'string' }, uid: { type: 'integer', minimum: 1 } } } },
    } } },
  }, async (req) => {
    const { to } = req.body;
    // Spam: the client's mail only; the agent's own replies are not spam.
    const fromConversations = (req.body.ids ?? []).flatMap((id) => db.conversation(req.mailbox.account.id, id)?.messages ?? [])
      .filter((m) => m.uid != null && (to !== 'junk' || !m.mine)).map((m) => ({ folder: m.folder, uid: m.uid }));
    const items = [...fromConversations, ...(req.body.items ?? [])];
    if (!items.length) throw new NotFound('These mails are no longer in the mailbox.');
    return req.mailbox.moveMail(items, to);
  });
}
