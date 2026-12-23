// A small stand-in for Zimbra's web interface, for Schedule send: keeps drafts with a send time and sends them itself
// through the test mail server, whether the app runs or not. Only the calls src/mail/zimbra.js makes.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import addressparser from 'nodemailer/lib/addressparser/index.js';
import { simpleParser } from 'mailparser';
import { ImapFlow } from 'imapflow';
import { PASSWORD } from './greenmail.js';

const withoutBcc = (raw) => {
  const source = raw.toString('latin1');
  const end = source.indexOf('\r\n\r\n');
  return Buffer.from(source.slice(0, end + 2).replace(/^Bcc:.*\r\n(?:[ \t].*\r\n)*/gim, '') + source.slice(end + 2), 'latin1');
};

/** As Zimbra (JavaMail's saveChanges) does on every save and again on sending: a new Message-ID and Date. The MIME boundaries stay. */
const resaved = (raw) => {
  const source = raw.toString('latin1');
  const end = source.indexOf('\r\n\r\n') + 2;
  const head = source.slice(0, end).replace(/^(?:Message-ID|Date):.*\r\n(?:[ \t].*\r\n)*/gim, '');
  return Buffer.from(`Message-ID: <${randomUUID()}@zimbra>\r\nDate: ${new Date().toUTCString().replace('GMT', '+0000')}\r\n${head}${source.slice(end)}`, 'latin1');
};

/**
 * mail: the running GreenMail, or null when nothing needs to go out.
 * `faults`: what goes wrong next: 'lost' (does the work, then cuts the connection), 'down' (cuts it before), 'expired' (forgets the tokens),
 * `stuck: true` never sends, as when Zimbra failed to.
 */
export async function startZimbra(mail = null, { savesSent = true } = {}) {
  const tokens = new Map(); const uploads = new Map(); const drafts = new Map(); const trash = new Map();
  const calls = [];
  const state = { faults: [], stuck: false, savesSent, drafts, trash, calls, sent: [] };
  let nextId = 257;

  async function send(id) {
    const draft = drafts.get(id);
    if (!draft || state.stuck) return;
    const copy = resaved(draft.raw);
    const parsed = await simpleParser(copy);
    const all = ['to', 'cc', 'bcc'].flatMap((k) => (parsed[k] ? addressparser(parsed[k].text, { flatten: true }).map((a) => a.address) : []));
    const raw = withoutBcc(copy);
    drafts.delete(id);
    state.sent.push({ id, to: all, raw });
    if (!mail) return;
    const transport = nodemailer.createTransport({ host: '127.0.0.1', port: mail.smtp, ignoreTLS: true, auth: { user: draft.user, pass: PASSWORD } });
    await transport.sendMail({ envelope: { from: draft.user, to: all }, raw });
    if (!state.savesSent) return;
    const client = new ImapFlow({ host: '127.0.0.1', port: mail.imap, secure: false, doSTARTTLS: false, auth: { user: draft.user, pass: PASSWORD }, logger: false, disableAutoIdle: true });
    await client.connect();
    try { await client.mailboxCreate('Sent').catch(() => {}); await client.append('Sent', copy, ['\\Seen']); } finally { await client.logout(); }
  }
  const plan = (id) => {
    const draft = drafts.get(id);
    clearTimeout(draft.timer);
    draft.timer = setTimeout(() => send(id).catch((e) => console.error('zimbra stand-in:', e.message)), Math.max(0, Math.min(draft.at - Date.now(), 2 ** 31 - 1))).unref(); // a failed test must not wait for it
  };
  const fault = (Code, Text) => ({ Fault: { Reason: { Text }, Detail: { Error: { Code } } } });
  const own = (user, id) => (drafts.get(id)?.user === user ? drafts.get(id) : null);

  async function soap(name, body, user) {
    if (name === 'AuthRequest') {
      if (body.password._content !== PASSWORD) return fault('account.AUTH_FAILED', 'authentication failed');
      const token = randomUUID();
      tokens.set(token, body.account._content);
      return { AuthResponse: { authToken: [{ _content: token }], lifetime: 3600_000, prefs: { _attrs: { zimbraPrefSaveToSent: state.savesSent ? 'TRUE' : 'FALSE' } } } };
    }
    if (!user) return fault('service.AUTH_REQUIRED', 'no valid authtoken present');
    if (name === 'SaveDraftRequest') {
      const { id, aid, autoSendTime } = body.m;
      if (id && !own(user, id)) return fault('mail.NO_SUCH_MSG', `no such message: ${id}`);
      const raw = uploads.get(aid);
      if (!raw) return fault('mail.NO_SUCH_UPLOAD', 'no such upload');
      const key = id ?? String((nextId += 1));
      clearTimeout(drafts.get(key)?.timer);
      drafts.set(key, { user, raw: resaved(raw), at: autoSendTime });
      plan(key);
      return { SaveDraftResponse: { m: [{ id: key }] } };
    }
    if (name === 'SearchRequest') {
      const m = await Promise.all([...drafts].filter(([, d]) => d.user === user).map(async ([id, d]) => {
        const p = await simpleParser(d.raw);
        const people = [['t', p.to], ['c', p.cc], ['b', p.bcc]].flatMap(([t, list]) => (list?.value ?? []).map((v) => ({ t, a: v.address, ...(v.name ? { p: v.name } : {}) })));
        return { id, su: p.subject, autoSendTime: d.at, e: people };
      }));
      return { SearchResponse: { m, more: false } };
    }
    if (name === 'MsgActionRequest') {
      const { id } = body.action;
      const draft = own(user, id);
      if (!draft) return fault('mail.NO_SUCH_MSG', `no such message: ${id}`);
      clearTimeout(draft.timer);
      drafts.delete(id);
      trash.set(id, draft);
      return { MsgActionResponse: { action: { id, op: 'trash' } } };
    }
    return fault('service.UNKNOWN_DOCUMENT', name);
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://zimbra');
    const cookie = /ZM_AUTH_TOKEN=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    if (url.pathname === '/service/upload') {
      calls.push('upload');
      if (!tokens.has(cookie)) { res.end("401,'null'\n"); return; }
      const id = randomUUID();
      uploads.set(id, raw);
      res.end(`200,'null','${id}'\n`);
      return;
    }
    if (url.pathname === '/service/home/~/') {
      calls.push('read');
      const draft = tokens.has(cookie) && own(tokens.get(cookie), url.searchParams.get('id'));
      res.statusCode = draft ? 200 : tokens.has(cookie) ? 404 : 401;
      res.end(draft ? draft.raw : '');
      return;
    }
    const { Header, Body } = JSON.parse(raw);
    const [name] = Object.keys(Body);
    calls.push(name);
    const wrong = name === 'AuthRequest' ? null : state.faults.shift();
    if (wrong === 'down') { req.socket.destroy(); return; }
    if (wrong === 'expired') tokens.clear();
    const answer = await soap(name, Body[name], tokens.get(Header.context.authToken?._content));
    if (wrong === 'lost') { req.socket.destroy(); return; }
    res.statusCode = answer.Fault ? 500 : 200;
    res.setHeader('Content-Type', 'text/javascript');
    res.end(JSON.stringify({ Header: {}, Body: answer }));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return Object.assign(state, {
    url: `http://127.0.0.1:${server.address().port}`,
    raw: (id) => drafts.get(id).raw, // a waiting mail as it is kept
    stop: () => { for (const d of drafts.values()) clearTimeout(d.timer); server.closeAllConnections(); server.close(); },
  });
}
