// Starts GreenMail (a throwaway in-memory mail server) and the app against it.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { ImapFlow } from 'imapflow';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { loadConfig } from '../../src/config.js';
import { createServer } from '../../src/server.js';

const JAR = path.join(import.meta.dirname, 'greenmail.jar');
export const PASSWORD = 'test-password';

const listening = (port) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});

const signsIn = async (port, user) => {
  const client = new ImapFlow({ host: '127.0.0.1', port, secure: false, doSTARTTLS: false, auth: { user, pass: PASSWORD }, logger: false, disableAutoIdle: true });
  client.on('error', () => {});
  try { await client.connect(); await client.logout(); return true; } catch { return false; }
};

export async function startMailServer({ users, offset = 0 }) {
  if (!existsSync(JAR)) throw new Error('test/tools/greenmail.jar is missing. See README.md, "Tests".');
  const smtp = 3025 + offset;
  const imap = 3143 + offset;
  if (await listening(imap)) throw new Error(`Port ${imap} is already in use`);
  const child = spawn('java', [
    `-Dgreenmail.smtp.port=${smtp}`, '-Dgreenmail.smtp.hostname=127.0.0.1', `-Dgreenmail.imap.port=${imap}`, '-Dgreenmail.imap.hostname=127.0.0.1',
    `-Dgreenmail.users=${users.map((u) => `${u.split('@')[0]}:${PASSWORD}@${u.split('@')[1]}`).join(',')}`, '-Dgreenmail.users.login=email',
    '-jar', JAR], { stdio: process.env.GREENMAIL_LOG ? 'inherit' : 'ignore' });
  process.once('exit', () => child.kill());
  for (let i = 0; !(await listening(imap)) || !(await listening(smtp)); i += 1) {
    if (i > 100) throw new Error('GreenMail did not start');
    await new Promise((r) => setTimeout(r, 200));
  }
  // GreenMail opens its ports first and makes its users after: on a busy computer the first sign-in was once refused.
  for (const user of users) {
    for (let i = 0; !(await signsIn(imap, user)); i += 1) {
      if (i > 50) throw new Error(`GreenMail does not know ${user}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return { smtp, imap, stop: () => child.kill() };
}

export async function startApp(mail, { port, allowed, dataDir = ':memory:', ...env }) {
  const config = loadConfig({
    PUBLIC_URL: `http://localhost:${port}`, PORT: String(port), ALLOWED_USERS: allowed, TEAM_DOMAINS: 'team.test', DATA_DIR: './unused',
    IMAP_PORT: String(mail.imap), IMAP_SECURITY: 'none', SMTP_PORT: String(mail.smtp), SMTP_SECURITY: 'none', POLL_SECONDS: '600', ...env,
  });
  config.dataDir = dataDir;
  const app = await createServer(config, { logger: process.env.APP_LOG ? true : false });
  await app.listen({ host: '127.0.0.1', port });
  return { app, config, url: config.origin };
}

/** Puts a mail straight into a folder, with full control over headers and received time. */
export async function deliver(mail, user, folder, message, { hoursAgo = 0, flags = [] } = {}) {
  const client = new ImapFlow({ host: '127.0.0.1', port: mail.imap, secure: false, doSTARTTLS: false, auth: { user, pass: PASSWORD }, logger: false, disableAutoIdle: true });
  await client.connect();
  try {
    if (folder !== 'INBOX') await client.mailboxCreate(folder).catch(() => {}); // may exist already
    const date = new Date(Date.now() - hoursAgo * 3600_000);
    const raw = await new MailComposer({ date, ...message }).compile().build();
    await client.append(folder, raw, flags, date);
  } finally { await client.logout(); }
}

/** Puts many mails into a folder over one connection. Each item is [message, hoursAgo]. */
export async function deliverMany(mail, user, folder, items) {
  const client = new ImapFlow({ host: '127.0.0.1', port: mail.imap, secure: false, doSTARTTLS: false, auth: { user, pass: PASSWORD }, logger: false, disableAutoIdle: true });
  await client.connect();
  try {
    for (const [message, hoursAgo] of items) {
      const date = new Date(Date.now() - hoursAgo * 3600_000);
      await client.append(folder, await new MailComposer({ date, ...message }).compile().build(), [], date);
    }
  } finally { await client.logout(); }
}

/** A browser stand-in: keeps the cookie and sends the Origin header. */
export class Agent {
  cookie = '';
  constructor(url) { this.url = url; }
  async request(method, route, body, headers = {}) {
    const form = body instanceof FormData;
    const response = await fetch(this.url + route, {
      method, body: form ? body : body && JSON.stringify(body),
      headers: { cookie: this.cookie, origin: this.url, ...(body && !form ? { 'content-type': 'application/json' } : {}), ...headers },
    });
    const set = response.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = response.headers.get('content-type') ?? '';
    return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
  }
  get(route) { return this.request('GET', route); }
  signIn(email, password = PASSWORD) { return this.request('POST', '/api/session', { email, password }); }
  async list(category) { return (await this.get(`/api/conversations?category=${category}`)).body; }
  async find(category, subject) { return (await this.list(category)).items.find((c) => c.subject === subject); }
  async until(category, subject) {
    for (let i = 0; i < 60; i += 1) {
      const hit = await this.find(category, subject);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`"${subject}" did not reach ${category}`);
  }
  send(fields, files = [], route = '/api/send') {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
    for (const f of files) form.append('files', new Blob([f.content], { type: f.type }), f.name);
    return this.request('POST', route, form);
  }
}

/** Sits between the app and the mail server, so the connection can be cut: cut() ends it and refuses new ones, until restore(). silence() keeps it open and passes nothing on. `alter` may change what the mail server says. */
export async function cuttable(mail, port = 0, alter = null) {
  const sockets = new Set();
  let silent = false;
  const proxy = net.createServer((client) => {
    const upstream = net.connect(mail.imap, '127.0.0.1');
    for (const s of [client, upstream]) { sockets.add(s); s.on('error', () => {}); s.on('close', () => { sockets.delete(s); client.destroy(); upstream.destroy(); }); }
    client.on('data', (d) => { if (!silent) upstream.write(d); });
    upstream.on('data', (d) => { if (!silent) client.write(alter ? Buffer.from(alter(d.toString('latin1')), 'latin1') : d); });
  });
  const listen = (at) => new Promise((r) => proxy.listen(at, '127.0.0.1', r));
  await listen(port);
  const imap = proxy.address().port;
  const drop = () => sockets.forEach((s) => s.destroy());
  return { imap, drop, cut: () => { proxy.close(); drop(); }, restore: () => { silent = false; return listen(imap); }, silence: () => { silent = true; }, stop: () => { proxy.close(); drop(); } };
}
