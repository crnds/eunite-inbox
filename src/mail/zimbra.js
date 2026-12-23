// Schedule send: Zimbra keeps the mail in Drafts with a send time (autoSendTime) and sends it itself, so it goes
// out with this app closed and the computer off. Spoken over Zimbra's own web interface (SOAP, written as JSON),
// because SMTP on the mail server cannot hold mail. The sign-in token stays in memory, never in the database or logs.
import { loginFor } from '../config.js';

const DRAFTS = 6;            // Zimbra's fixed id of the Drafts folder
const ANSWER_MS = 30_000;
const TRANSFER_MS = 180_000; // a mail with attachments, up or down
const RENEW_MS = 60_000;     // sign in again this long before the token ends
const PAGE = 500;

/** `code` is Zimbra's own (e.g. mail.NO_SUCH_MSG). `uncertain`: no clear answer came, so the request may have been carried out. */
export class ZimbraError extends Error {
  constructor(message, { statusCode = 502, code = null, uncertain = false } = {}) { super(message); Object.assign(this, { statusCode, code, uncertain }); }
}

const GONE = new Set(['mail.NO_SUCH_MSG', 'mail.NO_SUCH_ITEM']);
const EXPIRED = new Set(['service.AUTH_REQUIRED', 'service.AUTH_EXPIRED']);
const REFUSED = {
  'account.AUTH_FAILED': 'The mail server did not accept your password for Schedule send.',
  'mail.QUOTA_EXCEEDED': 'Your mailbox is full, so the mail could not be scheduled.',
  'mail.SEND_ABORTED_ADDRESS_FAILURE': 'The mail server refused a recipient. Check the addresses.',
};
const text = (value) => (Array.isArray(value) ? text(value[0]) : value && typeof value === 'object' ? value._content : value);

export class Zimbra {
  #credentials;
  #session = null; // { token, until, savesSent }

  /** credentials() gives { user, pass } when asked, so the password is kept in one place only (Mailbox). */
  constructor({ url, credentials }) { this.url = url; this.#credentials = credentials; }

  static for(config, address, password) {
    return new Zimbra({ url: config.zimbraUrl, credentials: () => ({ user: loginFor(config, address), pass: password() }) });
  }

  /** Whether the account keeps a copy of sent mail; without one a sent reply never shows here. Known after signing in. */
  get savesSent() { return this.#session?.savesSent ?? true; }

  async #fetch(path, options, ms) {
    try { return await fetch(this.url + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(ms) }); } catch {
      throw new ZimbraError('The mail server did not answer. Try again in a minute.', { statusCode: 503, uncertain: true });
    }
  }

  async #call(name, namespace, body, token) {
    const context = { _jsns: 'urn:zimbra', format: { type: 'js' }, ...(token ? { authToken: { _content: token } } : {}) };
    const response = await this.#fetch(`/service/soap/${name}Request`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ Header: { context }, Body: { [`${name}Request`]: { _jsns: namespace, ...body } } }),
    }, ANSWER_MS);
    let answer;
    try { answer = (await response.json()).Body; } catch { /* a page of the proxy in front, or cut off */ }
    const code = answer?.Fault?.Detail?.Error?.Code;
    if (code) throw new ZimbraError(REFUSED[code] ?? `The mail server said: ${answer.Fault.Reason?.Text ?? code}`, { code });
    if (!answer?.[`${name}Response`]) throw new ZimbraError('The mail server gave no clear answer.', { uncertain: true });
    return answer[`${name}Response`];
  }

  async #signIn() {
    if (this.#session && this.#session.until > Date.now()) return this.#session;
    const { user, pass } = this.#credentials();
    let answer;
    try {
      answer = await this.#call('Auth', 'urn:zimbraAccount', { account: { by: 'name', _content: user }, password: { _content: pass }, prefs: { pref: [{ name: 'zimbraPrefSaveToSent' }] } });
    } catch (error) { error.uncertain = false; throw error; } // nothing was asked for yet
    const token = text(answer.authToken);
    if (!token || answer.twoFactorAuthRequired) throw new ZimbraError('The mail server asks for a second sign-in step, so mail cannot be scheduled from this app.');
    const prefs = answer.prefs?._attrs ?? Object.fromEntries([].concat(answer.prefs?.pref ?? []).map((p) => [p.name, p._content]));
    this.#session = { token, until: Date.now() + (Number(text(answer.lifetime)) || 0) - RENEW_MS, savesSent: prefs.zimbraPrefSaveToSent !== 'FALSE' };
    return this.#session;
  }

  /** Runs work(token), once more with a new token when the server says the old one has ended. */
  async #signedIn(work) {
    try { return await work((await this.#signIn()).token); } catch (error) {
      if (!EXPIRED.has(error.code)) throw error;
      this.#session = null;
      return work((await this.#signIn()).token);
    }
  }

  async #upload(raw, token) {
    let response;
    try {
      response = await this.#fetch('/service/upload?fmt=raw', {
        method: 'POST', body: raw,
        headers: { Cookie: `ZM_AUTH_TOKEN=${token}`, 'Content-Type': 'message/rfc822', 'Content-Disposition': 'attachment; filename="message.eml"' },
      }, TRANSFER_MS);
    } catch (error) { error.uncertain = false; throw error; } // an upload alone sends nothing
    // 200,'null','<upload id>'
    const [, status, id] = /^\s*(\d+),'[^']*'(?:,'([^']+)')?/.exec(await response.text().catch(() => '')) ?? [];
    if (status === '413' || response.status === 413) throw new ZimbraError('The mail is too big for the mail server to schedule. Remove an attachment, or send it now.', { statusCode: 413 });
    if (status === '401' || response.status === 401) throw new ZimbraError('The mail server ended the sign-in. Try again.', { code: 'service.AUTH_REQUIRED' });
    if (!id) throw new ZimbraError('The mail server did not accept the mail for scheduling.');
    return id;
  }

  /** @returns {Promise<{id:string}>} the scheduled draft; `id` given: that one gets this mail and time instead */
  async schedule(raw, at, id = null) {
    return this.#signedIn(async (token) => {
      const aid = await this.#upload(raw, token);
      const answer = await this.#call('SaveDraft', 'urn:zimbraMail', { m: { ...(id ? { id } : {}), aid, autoSendTime: at } }, token);
      const saved = [].concat(answer.m ?? [])[0];
      if (!saved?.id) throw new ZimbraError('The mail server gave no clear answer.', { uncertain: true });
      return { id: String(saved.id) };
    });
  }

  /** Every mail waiting to go out, soonest first, whoever scheduled it (this app, another PC, the webmail). */
  async list() {
    const items = [];
    for (let offset = 0, more = true; more; offset += PAGE) {
      const answer = await this.#signedIn((token) => this.#call('Search', 'urn:zimbraMail', { types: 'message', sortBy: 'dateDesc', limit: PAGE, offset, recip: '2', query: { _content: `inid:${DRAFTS}` } }, token));
      const found = [].concat(answer.m ?? []);
      for (const m of found) {
        if (!Number(m.autoSendTime)) continue;
        const to = [].concat(m.e ?? []).filter((e) => ['t', 'c', 'b'].includes(e.t)).map((e) => ({ name: e.p ?? '', address: e.a }));
        items.push({ id: String(m.id), at: Number(m.autoSendTime), subject: m.su ?? '', to });
      }
      more = Boolean(answer.more) && found.length > 0;
    }
    return items.sort((a, b) => a.at - b.at);
  }

  /** The mail as it was scheduled, Bcc included. Throws with `gone` when it is no longer there (sent, or deleted). */
  async read(id) {
    return this.#signedIn(async (token) => {
      const response = await this.#fetch(`/service/home/~/?auth=co&id=${encodeURIComponent(id)}`, { headers: { Cookie: `ZM_AUTH_TOKEN=${token}` } }, TRANSFER_MS);
      if (response.status === 404) throw Object.assign(new ZimbraError('This mail is no longer scheduled.', { statusCode: 404 }), { gone: true });
      if (response.status === 401) throw new ZimbraError('The mail server ended the sign-in. Try again.', { code: 'service.AUTH_REQUIRED' });
      if (!response.ok) throw new ZimbraError('The mail server could not read the scheduled mail.');
      return Buffer.from(await response.arrayBuffer());
    });
  }

  /** The same mail at another time. The draft keeps its id, so the old time is replaced, never added to. */
  async reschedule(id, at) {
    const raw = await this.read(id);
    try { return await this.schedule(raw, at, id); } catch (error) { throw markGone(error); }
  }

  /** Into Trash: Zimbra does not send a draft from there, and the mail can still be found. */
  async cancel(id) {
    try { await this.#signedIn((token) => this.#call('MsgAction', 'urn:zimbraMail', { action: { id, op: 'trash' } }, token)); } catch (error) { throw markGone(error); }
  }
}

function markGone(error) {
  if (!GONE.has(error.code)) return error;
  return Object.assign(new ZimbraError('This mail is no longer scheduled.', { statusCode: 404, code: error.code }), { gone: true });
}
