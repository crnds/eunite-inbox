// Sign-in, staying signed in, Update Version, the mailbox numbers and Fetch.

import { isAllowed } from '../config.js';
import { Mailbox, POLL_CHOICES } from '../mail/sync.js';
import { ALL, listConversations } from '../mail/view.js';
import { TEXT_SIZES } from '../mail/text-sizes.js';
import { TEXT_COLORS } from '../mail/text-colors.js';
import { HttpError } from './shared.js';

const SESSION_SECONDS = 7 * 24 * 60 * 60;

export function sessionRoutes(app, { config, db, remember, updater, mailboxes, sessions, sessionId, cookie, byIp, byAccount }) {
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

  // Asked again and again while the download below runs, so it stays out of the log.
  app.get('/api/update/progress', { logLevel: 'warn' }, async () => ({ percent: updater?.progress() ?? null }));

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
    pollSeconds: req.mailbox.pollSeconds,
    version: updater?.current ?? null, // only where the app can update itself (Settings → Version)
  }));

  // Retry. Answers at once, so quitting never waits for an attempt; /api/events tells how it goes.
  app.post('/api/reconnect', async (req) => {
    req.mailbox.reconnect().catch((error) => req.log.warn({ reason: error.message }, 'reconnect failed'));
    return {};
  });

  // Settings, General: how often the mail server is checked.
  app.put('/api/fetch-every', {
    schema: { body: { type: 'object', required: ['seconds'], properties: { seconds: { type: 'integer', enum: POLL_CHOICES } } } },
  }, async (req) => {
    req.mailbox.setPollSeconds(req.body.seconds);
    return { seconds: req.mailbox.pollSeconds };
  });

  // The agent's Fetch button: read the mail server now instead of waiting for the next round.
  app.post('/api/sync', async (req) => {
    await req.mailbox.sync();
    return { lastSync: req.mailbox.lastSync };
  });
}
