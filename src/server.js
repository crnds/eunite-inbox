import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { AttemptLimiter, Sessions } from './auth.js';
import { NotFound } from './mail/sync.js';
import { HttpError } from './routes/shared.js';
import { sessionRoutes } from './routes/session.js';
import { conversationRoutes } from './routes/conversations.js';
import { organizeRoutes } from './routes/organize.js';
import { mailRoutes } from './routes/mail.js';
import { composeRoutes } from './routes/compose.js';
import { backupRoutes } from './routes/backup.js';

const APP_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'",
  "frame-src 'self'", "manifest-src 'self'", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'",
].join('; ');
const QUARTER_HOUR = 15 * 60 * 1000;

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

  // Requests that change something, a mail being sent for one: closing waits for these, and only these.
  let working = 0;
  app.addHook('onRequest', async (req, reply) => {
    if (req.method !== 'GET') { working += 1; reply.raw.once('close', () => { working -= 1; }); }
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

  const context = { config, db, htmlLimit, remember, updater, mailboxes, sessions, sessionId, cookie, byIp, byAccount };
  sessionRoutes(app, context);
  conversationRoutes(app, context);
  organizeRoutes(app, context);
  mailRoutes(app, context);
  composeRoutes(app, context);
  backupRoutes(app, context);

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
    const connection = () => out.write(`event: connection\ndata: ${req.mailbox.connection}\n\n`);
    if (!req.mailbox.online) connection(); // the page takes it for online until it hears otherwise
    const heartbeat = setInterval(() => out.write(': \n\n'), 25_000);
    req.mailbox.on('change', change);
    req.mailbox.on('closed', closed);
    req.mailbox.on('synced', synced);
    req.mailbox.on('connection', connection);
    const { mailbox } = req;
    req.raw.on('close', () => { clearInterval(heartbeat); clearTimeout(pending); mailbox.off('change', change); mailbox.off('closed', closed); mailbox.off('synced', synced); mailbox.off('connection', connection); });
  });

  app.get('/api/health', { config: { open: true } }, async () => ({ ok: true }));

  // Without the cut, quitting waited for every open question (an update check GitHub does not answer: 15 s) and then for its idle connection (72 s).
  let cutter = null;
  app.addHook('preClose', async () => {
    for (const m of mailboxes.values()) m.close();
    mailboxes.clear();
    cutter = setInterval(() => { if (!working) app.server.closeAllConnections(); }, 100);
  });
  app.addHook('onClose', async () => { clearInterval(cutter); clearInterval(sweeper); db.close(); });
  return app;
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
