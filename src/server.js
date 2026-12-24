import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import { loadConfig, isAllowed } from './config.js';
import { openDatabase, DuplicateTag, DuplicateGroup, FolderRefused, FOLDER_DEPTH, TAG_COLORS } from './db.js';
import { normalizeMember, isTeamMember } from './mail/groups.js';
import { AttemptLimiter, Sessions } from './auth.js';
import { Mailbox, NotFound } from './mail/sync.js';
import { SCHEDULED_FOLDER } from './mail/schedule.js';
import { ALL, VIEWS, listArrivals, listConversations, listTagged, listGrouped, listFiled, searchConversations, showConversation } from './mail/view.js';
import { parseQuery, localOnly } from './mail/query.js';
import { zip } from './mail/zip.js';
import { frameDocument, framePolicy, listAttachments, quoteOriginal } from './mail/render.js';
import { buildMail, transmit } from './mail/send.js';
import { isSavedKey, openDraft } from './mail/saved-draft.js';
import { MAX_MAILS, mailFileNames, mailList, withoutBcc } from './mail/forward.js';
import { cleanMessage, cleanSignature, isEmptySignature, MAX_SIGNATURE_BYTES } from './mail/signature.js';
import { TEXT_SIZES } from './mail/text-sizes.js';
import { TEXT_COLORS } from './mail/text-colors.js';
import { replyRecipients } from './mail/recipients.js';

const APP_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'",
  "frame-src 'self'", "manifest-src 'self'", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'",
].join('; ');
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const QUARTER_HOUR = 15 * 60 * 1000;

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

const LOG_DEFAULTS = { redact: ['req.headers.cookie'], serializers: { req: (r) => ({ method: r.method, path: r.url.split('?')[0], ip: r.ip }) } };

/** logger: true, false, or pino options such as { file } added to the defaults. */
/** remember: the desktop app's Remember me store (desktop/remember.js); none on a shared server. */
/** updater: the desktop app's Update Version (desktop/updater.js); none on a shared server. */
export async function createServer(config, { logger = true, remember = null, updater = null } = {}) {
  const app = Fastify({
    logger: logger && { ...LOG_DEFAULTS, ...(logger === true ? {} : logger) },
    trustProxy: ['127.0.0.1', '::1'],
    bodyLimit: 64 * 1024,
  });
  const db = openDatabase(config.dataDir);
  const mailboxes = new Map(); // address -> Mailbox shared by all of an agent's devices
  const sessions = new Sessions({
    onEmpty: (mailbox) => {
      if (mailboxes.get(mailbox.address) === mailbox) mailboxes.delete(mailbox.address);
      mailbox.close();
    },
  });
  const byIp = new AttemptLimiter({ limit: 20, windowMs: QUARTER_HOUR });
  const byAccount = new AttemptLimiter({ limit: 8, windowMs: QUARTER_HOUR });
  const sweeper = setInterval(() => {
    sessions.sweep(); byIp.sweep(); byAccount.sweep();
  }, 60_000);
  sweeper.unref();

  const cookieName = config.secureCookie ? '__Host-inbox' : 'inbox';
  const cookie = (value, maxAge) => `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.secureCookie ? '; Secure' : ''}`;
  const sessionId = (req) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);

  // The message's HTML carries its pictures as data: URLs (base64: a third bigger), kept as pasted; they count toward
  // the attachment limit in the page, so the HTML may be as big as all attachments together, plus room for text.
  const htmlLimit = Math.ceil(config.maxAttachmentBytes * 4 / 3) + 2 * 1024 * 1024;
  await app.register(fastifyMultipart, {
    limits: { fileSize: config.maxAttachmentBytes, files: 30, fields: 20, fieldSize: htmlLimit },
  });
  await app.register(fastifyStatic, { root: path.join(import.meta.dirname, '../public'), cacheControl: false });

  app.decorateRequest('mailbox', null);

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'Content-Security-Policy': APP_POLICY, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cache-Control': req.url.startsWith('/api/') ? 'no-store' : 'no-cache',
    });
    if (config.hostCheck && req.headers.host !== new URL(config.origin).host) throw new HttpError(421, 'This address does not belong to eUnite Inbox.');
    if (config.secureCookie) reply.header('Strict-Transport-Security', 'max-age=31536000');
    if (!req.url.startsWith('/api/')) return;
    if (req.method !== 'GET' && req.headers.origin !== config.origin) throw new HttpError(403, 'This request did not come from eUnite Inbox.');
    if (req.routeOptions.config.open) return;
    const session = sessions.get(sessionId(req));
    if (!session) throw new HttpError(401, 'Sign in to continue.');
    req.mailbox = session.mailbox;
  });

  app.setErrorHandler((error, req, reply) => {
    const status = error instanceof NotFound ? 404 : error.validation ? 400 : error.statusCode ?? 500;
    if (status >= 500) req.log.error({ code: error.code, reason: error.message, stack: status === 500 ? error.stack : undefined }, 'request failed');
    const tooBig = error.code === 'FST_REQ_FILE_TOO_LARGE';
    reply.code(status).send({
      error: tooBig ? `Attachments can be up to ${config.maxAttachmentBytes / 1024 / 1024} MB in total.`
        : status === 500 ? 'Something went wrong on the server. Try again.' : error.message,
    });
  });

  // ---- sign-in ----

  const tooMany = () => new HttpError(429, 'Too many sign-in attempts. Wait 15 minutes, then try again.');
  const refuse = (req) => {
    // Written for fail2ban; see deploy/INSTALL.md.
    req.log.warn({ ip: req.ip }, 'sign-in refused');
    return Object.assign(new HttpError(401, 'Email or password is wrong, or this account has no access to eUnite Inbox.'), { refused: true });
  };

  /** Opens (or reuses) the agent's mailbox and starts a session. The password is never logged. */
  async function signIn(req, reply, address, password) {
    if (!byIp.take(req.ip)) throw tooMany();
    if (!byAccount.take(address)) throw tooMany();
    if (!/^[^\s@]+@[^\s@]+$/.test(address) || !isAllowed(config, address)) throw refuse(req);

    let mailbox = mailboxes.get(address);
    try {
      if (mailbox) await Mailbox.verify(config, address, password);
      else {
        const opened = new Mailbox({ config, db, address, password, log: app.log });
        try { await opened.open(); } catch (error) { opened.close(); throw error; }
        mailbox = mailboxes.get(address);
        if (mailbox) opened.close(); // signed in on two devices at the same moment
        else {
          mailbox = opened;
          mailboxes.set(address, mailbox);
          mailbox.on('locked-out', () => sessions.removeMailbox(opened));
        }
      }
    } catch (error) {
      if (error.authenticationFailed) throw refuse(req);
      byIp.refund(req.ip);
      byAccount.refund(address);
      req.log.error({ code: error.code, reason: error.message }, 'mail server not reachable');
      throw new HttpError(502, 'The mail server is not reachable. Try again in a minute.');
    }
    byIp.refund(req.ip);
    byAccount.clear(address);
    const id = sessions.create(mailbox);
    mailbox.sync().catch((error) => app.log.warn({ reason: error.message }, 'first sync failed'));
    reply.header('Set-Cookie', cookie(id, SESSION_SECONDS));
    return { email: address };
  }

  app.post('/api/session', {
    config: { open: true },
    schema: { body: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', maxLength: 254 }, password: { type: 'string', minLength: 1, maxLength: 1024 }, remember: { type: 'boolean' } } } },
  }, async (req, reply) => {
    const address = req.body.email.trim().toLowerCase();
    const result = await signIn(req, reply, address, req.body.password);
    // Remember me (desktop app only): ticked keeps the password encrypted on this PC, unticked forgets it.
    if (remember?.available()) {
      if (req.body.remember) remember.save(address, req.body.password);
      else remember.forget();
    }
    return result;
  });

  // Signs in without the form: first after an update (the hand-over), else with Remember me.
  app.post('/api/session/resume', { config: { open: true } }, async (req, reply) => {
    const handed = remember?.available() ? remember.loadHandoff() : null;
    const saved = handed ?? (remember?.available() ? remember.load() : null);
    if (!saved) throw new HttpError(404, 'No password is remembered on this PC.');
    try {
      const result = await signIn(req, reply, saved.address, saved.password);
      if (handed) remember.forgetHandoff(); // used once
      return result;
    } catch (error) {
      if (error.refused) { if (handed) remember.forgetHandoff(); else remember.forget(); } // the password was changed on the mail server
      throw error;
    }
  });

  app.delete('/api/session', { config: { open: true } }, async (req, reply) => {
    sessions.remove(sessionId(req));
    remember?.forget();
    remember?.forgetHandoff();
    reply.header('Set-Cookie', cookie('', 0));
    return { ok: true };
  });

  app.get('/api/remember', { config: { open: true } }, async () => (remember?.available() ? { available: true, ...remember.status() } : { available: false }));

  app.delete('/api/remember', async () => {
    remember?.forget();
    return { available: Boolean(remember?.available()), ...(remember?.available() ? remember.status() : {}) };
  });

  // ---- Update Version (desktop app only) ----

  app.get('/api/update', async (req) => {
    if (!updater) return { available: false };
    try { return { available: true, ...(await updater.check(req.query.check === '1')) }; } catch (error) {
      return { available: true, current: updater.current, error: error.message };
    }
  });

  // Downloads and checks the new version, keeps the agent signed in across the restart, then restarts.
  app.post('/api/update', async (req) => {
    if (!updater) throw new HttpError(404, 'Updates work only in the installed app.');
    let ready;
    try { ready = await updater.install(); } catch (error) {
      req.log.warn({ reason: error.message }, 'update failed');
      throw new HttpError(502, error.message);
    }
    if (remember?.available()) remember.handoff(req.mailbox.address, req.mailbox.credentials.pass);
    req.log.info({ version: ready.version }, 'updating');
    setTimeout(ready.restart, 300); // after this answer reached the page
    return { restarting: true, version: ready.version };
  });

  // The mailbox numbers (Settings → Mailbox): per folder, mails on the mail server and mails in the app; conversations.
  app.get('/api/mailbox', async (req) => ({
    folders: req.mailbox.counts(),
    conversations: listConversations(config, db, req.mailbox, ALL, 1, Date.now()).total,
    loadingOlder: req.mailbox.loadingOlder,
  }));

  app.get('/api/session', async (req) => ({
    email: req.mailbox.address,
    name: db.senderName(req.mailbox.account.id),
    autoDoneDays: config.autoDoneDays,
    historyDays: config.historyDays,
    maxAttachmentBytes: config.maxAttachmentBytes,
    textSizes: TEXT_SIZES,
    textColors: TEXT_COLORS,
    canSchedule: Boolean(config.zimbraUrl),
    lastSync: req.mailbox.lastSync,
    online: req.mailbox.online,
    version: updater?.current ?? null, // only where the app can update itself (Settings → Version)
  }));

  // The agent's Fetch button: read the mail server now instead of waiting for the next round.
  app.post('/api/sync', async (req) => {
    await req.mailbox.sync();
    return { lastSync: req.mailbox.lastSync };
  });

  // ---- conversations ----

  const idParams = { type: 'object', properties: { id: { type: 'integer' } } };
  const mailQuery = { type: 'object', required: ['folder', 'uid'], properties: { folder: { type: 'string' }, uid: { type: 'integer', minimum: 1 }, images: { type: 'boolean' }, index: { type: 'integer', minimum: 0 } } };

  app.get('/api/conversations', {
    schema: { querystring: { type: 'object', properties: {
      category: { enum: [...VIEWS, ALL] }, tag: { type: 'integer' }, group: { type: 'integer' }, userFolder: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 5000, default: 100 },
      unread: { type: 'boolean' }, attachments: { type: 'boolean' }, reverse: { type: 'boolean' }, plain: { type: 'boolean' },
    } } },
  }, async (req) => {
    const { category, tag, group, userFolder, limit, unread, attachments, reverse, plain } = req.query;
    const filters = { unread, attachments, reverse };
    if (!category && tag === undefined && group === undefined && userFolder === undefined) throw new HttpError(400, 'Choose a category, a tag or a group.');
    // On the very first visit, wait for the newest mail instead of showing an empty list.
    if (!db.folder(req.mailbox.account.id, config.incomingFolders[0])) await req.mailbox.sync();
    if (userFolder > 0 && !db.userFolders(req.mailbox.account.id).some((f) => f.id === userFolder)) throw new NotFound('This folder no longer exists.');
    const found = userFolder !== undefined ? listFiled(config, db, req.mailbox, userFolder, limit, Date.now(), filters)
      : group !== undefined ? listGrouped(config, db, req.mailbox, group, limit, Date.now(), filters, plain)
      : tag !== undefined ? listTagged(config, db, req.mailbox, tag, limit, Date.now(), filters)
        : listConversations(config, db, req.mailbox, category, limit, Date.now(), filters);
    if (!found) throw new NotFound('This group no longer exists.');
    return { ...found, loadingOlder: req.mailbox.loadingOlder };
  });

  // For noticing new mail: every unread conversation that waits for the agent, and the newest of them to show.
  app.get('/api/arrivals', { schema: { querystring: { type: 'object', properties: { plain: { type: 'boolean' } } } } }, async (req) => (
    { ...listArrivals(config, db, req.mailbox, Date.now(), req.query.plain), loadingOlder: req.mailbox.loadingOlder }));

  app.get('/api/conversations/:id', { schema: { params: idParams } }, async (req) => {
    const found = showConversation(config, db, req.mailbox, req.params.id);
    if (!found) throw new NotFound('This conversation is no longer in the mailbox.');
    return found;
  });

  app.post('/api/conversations/:id/move', {
    schema: { params: idParams, body: { type: 'object', required: ['to', 'lastId'], properties: { to: { enum: ['waiting', 'done', 'other', 'snoozed', 'auto'] }, lastId: { type: 'integer' }, until: { type: 'integer' } } } },
  }, async (req) => {
    const state = req.body.to === 'auto' ? null : req.body.to; // auto: forget the manual move, sort by the rules
    const until = state === 'snoozed' ? req.body.until : null;
    if (state === 'snoozed' && !(until > Date.now())) throw new HttpError(400, 'Choose a time in the future.');
    if (!db.move(req.mailbox.account.id, req.params.id, state, req.body.lastId, Date.now(), until)) throw new NotFound('This conversation is no longer in the mailbox.');
    req.mailbox.emit('change', 'mail');
    return { status: showConversation(config, db, req.mailbox, req.params.id).status };
  });

  // Mark conversations read or unread: on the mail server too, so Outlook and phones agree.
  app.post('/api/conversations/read', {
    schema: { body: { type: 'object', required: ['ids', 'seen'], properties: { ids: { type: 'array', maxItems: 5000, items: { type: 'integer' } }, seen: { type: 'boolean' } } } },
  }, async (req) => {
    const accountId = req.mailbox.account.id;
    const items = req.body.ids.flatMap((id) => db.conversation(accountId, id)?.messages ?? []).filter((m) => !m.mine && m.uid != null && m.seen !== req.body.seen)
      .map((m) => ({ folder: m.folder, uid: m.uid }));
    if (items.length) await req.mailbox.setSeen(items, req.body.seen);
    return { changed: items.length };
  });

  // Every mail of these conversations with its size, to forward them together.
  app.post('/api/conversations/mails', {
    schema: { body: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', maxItems: 5000, items: { type: 'integer' } } } } },
  }, async (req) => {
    const accountId = req.mailbox.account.id;
    const mails = req.body.ids.flatMap((id) => db.conversation(accountId, id)?.messages ?? []).filter((m) => m.uid != null)
      .map((m) => ({ folder: m.folder, uid: m.uid, subject: m.subject, from: { name: m.fromName, address: m.from }, date: m.receivedAt }));
    if (mails.length > MAX_MAILS) throw new HttpError(400, `Up to ${MAX_MAILS} mails can be forwarded together. These conversations have ${mails.length}.`);
    const items = await req.mailbox.withSizes(mails);
    if (!items.length) throw new NotFound('These mails are no longer in the mailbox.');
    return { items };
  });

  app.put('/api/conversations/:id/tags', {
    schema: { params: idParams, body: { type: 'object', required: ['tags'], properties: { tags: { type: 'array', maxItems: 100, items: { type: 'integer' } } } } },
  }, async (req) => {
    const tags = db.setTags(req.mailbox.account.id, req.params.id, req.body.tags);
    if (!tags) throw new NotFound('This conversation is no longer in the mailbox.');
    req.mailbox.emit('change', 'mail');
    return { tags };
  });

  // ---- the agent's folders (only in this app): a tree, one folder per conversation ----

  const folderName = { type: 'string', minLength: 1, maxLength: 200 };
  const parentFolder = { type: ['integer', 'null'] };
  const folderColor = { enum: TAG_COLORS };
  const cleanFolderName = (name) => {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean) throw new HttpError(400, 'Give the folder a name.');
    if (clean.length > 40) throw new HttpError(400, 'Folder names can be up to 40 characters.');
    return clean;
  };
  const folderWork = (req, work) => {
    try {
      const result = work(req.mailbox.account.id);
      if (result === null || result === false) throw new NotFound('This folder no longer exists.');
      req.mailbox.emit('change', 'folders');
      return result;
    } catch (error) {
      if (error instanceof FolderRefused) throw new HttpError(409, error.message);
      throw error;
    }
  };

  app.get('/api/user-folders', async (req) => ({ items: db.userFolders(req.mailbox.account.id) }));

  app.post('/api/user-folders', { schema: { body: { type: 'object', required: ['name'], properties: { name: folderName, parent: parentFolder, color: folderColor } } } },
    async (req) => folderWork(req, (account) => db.createUserFolder(account, cleanFolderName(req.body.name), req.body.parent ?? null, req.body.color)));

  app.put('/api/user-folders/order', { schema: { body: { type: 'object', required: ['parent', 'ids'], additionalProperties: false, properties: { parent: parentFolder, ids: { type: 'array', maxItems: 1000, items: { type: 'integer' } } } } } }, async (req) => {
    db.setUserFolderOrder(req.mailbox.account.id, req.body.parent, req.body.ids);
    req.mailbox.emit('change', 'folders');
    return { items: db.userFolders(req.mailbox.account.id) };
  });

  app.patch('/api/user-folders/:id', { schema: { params: idParams, body: { type: 'object', properties: { name: folderName, parent: parentFolder, color: folderColor } } } },
    async (req) => folderWork(req, (account) => db.updateUserFolder(account, req.params.id, { name: req.body.name === undefined ? undefined : cleanFolderName(req.body.name), parent: req.body.parent, color: req.body.color })));

  app.delete('/api/user-folders/:id', { schema: { params: idParams } },
    async (req) => folderWork(req, (account) => db.deleteUserFolder(account, req.params.id) && { ok: true }));

  app.put('/api/conversations/folder', {
    schema: { body: { type: 'object', required: ['ids', 'folder'], properties: { ids: { type: 'array', maxItems: 5000, items: { type: 'integer' } }, folder: parentFolder } } },
  }, async (req) => folderWork(req, (account) => {
    const changed = db.fileConversations(account, req.body.ids, req.body.folder);
    return changed === null ? null : { changed };
  }));

  // ---- tags ----

  const tagName = { type: 'string', minLength: 1, maxLength: 200 };
  const tagColor = { enum: TAG_COLORS };
  const cleanName = (name, kind = 'tag') => {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean) throw new HttpError(400, `Give the ${kind} a name.`);
    if (clean.length > 40) throw new HttpError(400, `${kind === 'tag' ? 'Tag' : 'Group'} names can be up to 40 characters.`);
    return clean;
  };
  const tagWork = (work) => {
    try { return work(); } catch (error) {
      if (error instanceof DuplicateTag) throw new HttpError(409, 'You already have a tag with this name.');
      throw error;
    }
  };

  app.get('/api/tags', async (req) => ({ items: db.tags(req.mailbox.account.id), colors: TAG_COLORS }));

  app.post('/api/tags', {
    schema: { body: { type: 'object', required: ['name', 'color'], properties: { name: tagName, color: tagColor } } },
  }, async (req) => {
    const tag = tagWork(() => db.createTag(req.mailbox.account.id, cleanName(req.body.name), req.body.color));
    req.mailbox.emit('change', 'tags');
    return tag;
  });

  // The order the agent dragged their tags to in the sidebar.
  app.put('/api/tags/order', { schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: { type: 'array', maxItems: 1000, items: { type: 'integer' } } } } } }, async (req) => {
    db.setTagOrder(req.mailbox.account.id, req.body.ids);
    return { items: db.tags(req.mailbox.account.id) };
  });

  app.patch('/api/tags/:id', {
    schema: { params: idParams, body: { type: 'object', properties: { name: tagName, color: tagColor } } },
  }, async (req) => {
    const { name, color } = req.body;
    const tag = tagWork(() => db.updateTag(req.mailbox.account.id, req.params.id, { name: name === undefined ? undefined : cleanName(name), color }));
    if (!tag) throw new NotFound('This tag no longer exists.');
    req.mailbox.emit('change', 'tags');
    return tag;
  });

  app.delete('/api/tags/:id', { schema: { params: idParams } }, async (req) => {
    if (!db.deleteTag(req.mailbox.account.id, req.params.id)) throw new NotFound('This tag no longer exists.');
    req.mailbox.emit('change', 'tags');
    return { ok: true };
  });

  // ---- groups: conversations by client domain or address, matched on every read (src/mail/groups.js) ----

  // filter: Waiting for Respond / Responded, shown by the group only (filterLets in src/mail/view.js); never the categories.
  const groupFilter = { type: 'object', additionalProperties: false, properties: { awaiting: { type: 'boolean' }, answered: { type: 'boolean' } } };
  const groupBody = { type: 'object', properties: { name: tagName, members: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 320 } }, filter: groupFilter, color: tagColor } };
  const cleanMembers = (members) => {
    const clean = [];
    for (const text of members) {
      const member = normalizeMember(text);
      if (!member) throw new HttpError(400, `“${text.trim()}” is not a domain like @abc.com or an email address like john@abc.com.`);
      if (isTeamMember(member, config.teamDomains)) throw new HttpError(400, `${member} is your team’s own address, so it would match almost every conversation.`);
      if (!clean.includes(member)) clean.push(member);
    }
    return clean;
  };
  const groupWork = (work) => {
    try { return work(); } catch (error) {
      if (error instanceof DuplicateGroup) throw new HttpError(409, 'You already have a group with this name.');
      throw error;
    }
  };

  app.get('/api/groups', async (req) => ({ items: db.groups(req.mailbox.account.id) }));

  app.post('/api/groups', { schema: { body: { ...groupBody, required: ['name'] } } }, async (req) => {
    const group = groupWork(() => db.createGroup(req.mailbox.account.id, cleanName(req.body.name, 'group'), cleanMembers(req.body.members ?? []), req.body.filter, req.body.color));
    req.mailbox.emit('change', 'groups');
    return group;
  });

  app.put('/api/groups/order', { schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: { type: 'array', maxItems: 1000, items: { type: 'integer' } } } } } }, async (req) => {
    db.setGroupOrder(req.mailbox.account.id, req.body.ids);
    return { items: db.groups(req.mailbox.account.id) };
  });

  app.patch('/api/groups/:id', { schema: { params: idParams, body: groupBody } }, async (req) => {
    const { name, members, filter, color } = req.body;
    const group = groupWork(() => db.updateGroup(req.mailbox.account.id, req.params.id, {
      name: name === undefined ? undefined : cleanName(name, 'group'), members: members === undefined ? undefined : cleanMembers(members), filter, color,
    }));
    if (!group) throw new NotFound('This group no longer exists.');
    req.mailbox.emit('change', 'groups');
    return group;
  });

  app.delete('/api/groups/:id', { schema: { params: idParams } }, async (req) => {
    if (!db.deleteGroup(req.mailbox.account.id, req.params.id)) throw new NotFound('This group no longer exists.');
    req.mailbox.emit('change', 'groups');
    return { ok: true };
  });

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

  // ---- backup: tags, hand moves, reply templates and the signature, to take to another PC ----

  app.get('/api/backup', async (req, reply) => {
    const day = new Date().toISOString().slice(0, 10);
    reply.header('Content-Disposition', `attachment; filename="eunite-inbox-backup-${day}.json"`).type('application/json; charset=utf-8');
    return JSON.stringify({ app: 'eUnite Inbox', version: 1, account: req.mailbox.address, exportedAt: Date.now(), ...db.backup(req.mailbox.account.id) }, null, 1);
  });

  app.post('/api/backup', { bodyLimit: 40 * 1024 * 1024, schema: { body: { type: 'object', required: ['version'], properties: { version: { const: 1 } } } } }, async (req) => {
    if (req.mailbox.loadingOlder) throw new HttpError(409, 'Older mail is still loading. Restore when “Loading older mail” is gone, so every conversation can be found.');
    const body = req.body;
    const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
    const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
    const STATES = ['waiting', 'responded', 'done', 'other', 'snoozed'];
    // A folder path from the top; a name that is not usable drops the whole path.
    const path = (value) => {
      const names = list(value, FOLDER_DEPTH).map((n) => text(n, 200).replace(/\s+/g, ' ').trim().slice(0, 40));
      return names.every(Boolean) ? names : [];
    };
    const data = {
      folders: list(body.folders, 2000).map((f) => ({ path: path(f?.path), color: TAG_COLORS.includes(f?.color) ? f.color : 'gray' })).filter((f) => f.path.length),
      tags: list(body.tags, 500).map((t) => ({ name: text(t?.name, 200).replace(/\s+/g, ' ').trim().slice(0, 40), color: TAG_COLORS.includes(t?.color) ? t.color : 'gray' })).filter((t) => t.name),
      groups: list(body.groups, 500).map((g) => ({
        name: text(g?.name, 200).replace(/\s+/g, ' ').trim().slice(0, 40),
        members: list(g?.members, 200).map(normalizeMember).filter((m) => m && !isTeamMember(m, config.teamDomains)),
        color: TAG_COLORS.includes(g?.color) ? g.color : 'gray',
        filter: { awaiting: g?.filter?.awaiting === true, answered: g?.filter?.answered === true },
      })).filter((g) => g.name),
      replies: list(body.replies, 1000).map((r) => ({ name: text(r?.name, 200).replace(/\s+/g, ' ').trim().slice(0, 80), body: text(r?.body, 5000) })).filter((r) => r.name && r.body.trim()),
      signature: '',
      conversations: list(body.conversations, 200_000).map((c) => {
        const ids = (value) => list(value, 1000).filter((id) => typeof id === 'string' && id.length <= 1000);
        const m = c?.manual;
        const manual = m && STATES.includes(m.state) && Number.isFinite(m.at) && (m.state !== 'snoozed' || Number.isFinite(m.until))
          ? { state: m.state, at: m.at, until: m.state === 'snoozed' ? m.until : null, through: ids(m.through) } : null;
        return { messages: ids(c?.messages), tags: list(c?.tags, 100).filter((n) => typeof n === 'string').map((n) => n.slice(0, 40)), folder: path(c?.folder), manual };
      }).filter((c) => c.messages.length),
    };
    const signature = cleanSignature(text(body.signature, MAX_SIGNATURE_BYTES));
    if (!isEmptySignature(signature) && Buffer.byteLength(signature) <= MAX_SIGNATURE_BYTES) data.signature = signature;
    const result = db.restore(req.mailbox.account.id, data);
    req.mailbox.emit('change');
    return result;
  });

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
    const { fields, mode, original, answers, built, warnings, from } = await readMail(req);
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

  // ---- live updates ----

  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const out = reply.raw;
    out.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    out.write('retry: 3000\n\n');
    let pending = null;
    const kinds = new Set(); // what changed since the page was last told: mail, tags, groups, folders (the agent's own), or all
    // While older mail loads, a round ends every second or so: tell the page at most every 2 s, not after each one.
    const change = (kind = 'all') => {
      kinds.add(kind);
      pending ??= setTimeout(() => { pending = null; out.write(`event: change\ndata: ${[...kinds].join(',')}\n\n`); kinds.clear(); }, req.mailbox.loadingOlder ? 2000 : 100);
    };
    const closed = () => { out.write('event: signed-out\ndata: 1\n\n'); out.end(); };
    const synced = (at) => out.write(`event: synced\ndata: ${at}\n\n`);
    const connection = (online) => out.write(`event: connection\ndata: ${online ? 'online' : 'offline'}\n\n`);
    const heartbeat = setInterval(() => out.write(': \n\n'), 25_000);
    req.mailbox.on('change', change);
    req.mailbox.on('closed', closed);
    req.mailbox.on('synced', synced);
    req.mailbox.on('connection', connection);
    const { mailbox } = req;
    req.raw.on('close', () => { clearInterval(heartbeat); clearTimeout(pending); mailbox.off('change', change); mailbox.off('closed', closed); mailbox.off('synced', synced); mailbox.off('connection', connection); });
  });

  app.get('/api/health', { config: { open: true } }, async () => ({ ok: true }));

  app.addHook('preClose', async () => { for (const m of mailboxes.values()) m.close(); mailboxes.clear(); });
  app.addHook('onClose', async () => { clearInterval(sweeper); db.close(); });
  return app;
}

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

/** Creates and starts the app. With PORT=0 it takes a free port and points config.origin at it. */
export async function startServer(config, options) {
  const app = await createServer(config, options);
  await app.listen({ host: config.host, port: config.port });
  if (config.port === 0) config.origin = `http://${config.host}:${app.server.address().port}`;
  return { app, url: config.origin };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let config;
  try { config = loadConfig(); } catch (error) { console.error(error.message); process.exit(1); }
  const { app } = await startServer(config);
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.close().then(() => process.exit(0)));
}
