// One live IMAP connection per signed-in agent. Copies headers into the database
// and reads bodies on demand. Emits 'change' when the sorted view may differ, and
// 'locked-out' when the mail server no longer accepts the password.
import { EventEmitter } from 'node:events';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { detectAuto, parseHeaders } from './auto.js';
import { linkedIds } from './threads.js';
import { excerpt } from './excerpt.js';
import { Zimbra } from './zimbra.js';
import { Schedule, SCHEDULED_FOLDER } from './schedule.js';
import { Reader, alive } from './reader.js';
import { KeywordScan, fileNames } from './keyword-scan.js';
import { keywordKey } from '../../public/js/keywords.js';
import { loginFor, tlsOptions } from '../config.js';

const DAY = 24 * 60 * 60 * 1000;
const FETCH_BATCH = 300;
const LOAD_BATCH = 500;     // older mail per folder and round, newest first
const LOAD_PAUSE_MS = 300;  // between rounds while older mail is loading
const FLAGS_EVERY_MS = 60 * 1000; // full read/unread check, on servers without CONDSTORE
const SEARCH_LIMIT = 100;
const SNIPPETS = 25;          // search results that bring a piece of their text
const SNIPPET_BYTES = 32_768; // how much of each mail is read for it
const PARSE_CACHE_MS = 30 * 60 * 1000; // opened mails stay in memory (never on disk), so going back to one is instant
const SHORT_CACHE_MS = 2 * 60 * 1000; // scheduled mails, which change, and folders whose rebuild the app would not notice
const PARSE_CACHE_BYTES = 40 * 1024 * 1024;
const SENT_NAMES = ['sent', 'sent items', 'sent messages', 'inbox.sent', 'inbox/sent', 'inbox.sent items'];
const FOLDERS_MS = 60 * 1000;
// Folders without a special-use flag are recognised by their usual names.
const ROLE_NAMES = {
  sent: SENT_NAMES, drafts: ['drafts', 'draft', 'inbox.drafts', 'inbox/drafts'],
  junk: ['junk', 'spam', 'junk e-mail', 'junk email', 'bulk mail', 'inbox.junk', 'inbox.spam', 'inbox/junk', 'inbox/spam'],
  trash: ['trash', 'deleted', 'deleted items', 'deleted messages', 'bin', 'inbox.trash', 'inbox/trash'],
  archive: ['archive', 'archives', 'inbox.archive', 'inbox/archive'],
};
const SPECIAL = { '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Junk': 'junk', '\\Trash': 'trash', '\\Archive': 'archive' };
const HEADERS = ['references', 'auto-submitted', 'return-path', 'x-autoreply', 'x-autorespond', 'precedence', 'list-unsubscribe', 'list-post'];

export class NotFound extends Error {}
const DRAFT_GONE = 'This draft is no longer in the Drafts folder: it was sent, changed or deleted somewhere else. Copy your text into a new mail to go on.';

const person = (p) => ({ name: p.name && p.name !== p.address ? p.name : '', address: (p.address ?? '').toLowerCase() });
const people = (list) => (list ?? []).map(person).filter((p) => p.address);

function hasAttachment(node) {
  if (!node) return false;
  if (node.childNodes) return node.childNodes.some(hasAttachment);
  if (node.disposition === 'attachment') return true;
  return !/^(text|multipart)\//.test(node.type ?? 'text/plain') && node.disposition !== 'inline' && !node.id;
}

// After a lost connection: one quick try, since most drops are short, then one a minute until it is back.
const FIRST_TRY_MS = 1000;
const TRY_EVERY_MS = 60_000;
const CONNECT_MS = 15_000; // how long one attempt may take; without it a dead line holds the next one up for 90 s
const QUIET_MS = 30_000;   // nothing heard for so long: the server is asked, and after as long again the connection counts as lost
const ANSWER_MS = 5000;    // how long a connection may take to show it still lives, when the agent or the computer asks

/** How often the agent can have the mail server checked, in seconds (Settings, General). */
export const POLL_CHOICES = [60, 300, 600, 1800];

export class Mailbox extends EventEmitter {
  #password;
  #client = null;
  #closed = false;
  #syncing = null;
  #again = false;
  #timers = new Set();
  #pollTimer = null;
  #trying = null;        // the attempt to reconnect that is running
  #retryTimer = null;
  #nextTryAt = 0;        // when the next attempt starts by itself
  #parsed = new Map();
  #folderList = null; // { at, items } from LIST, so any folder the server has can be read
  #browsed = new Map(); // folder -> { uidvalidity, headers: Map(uid -> header) }: the mails its list has shown
  #modseq = new Map();   // folder -> highest MODSEQ seen (CONDSTORE servers)
  #flagsAt = new Map();  // folder -> when all flags were last read (other servers)
  #flagsDue = new Set(); // folders the server said had flag changes
  #reader;               // a second connection for reading mails, so opening one does not wait for the sync
  #keywords;             // looks for the keywords of groups in the mail text
  #schedule = null;      // the mails waiting to go out, when the mail server can hold them
  #counted = new Map();  // folder -> the numbers last written to the log
  onServer = new Map();  // folder -> { exists, found }: the server's EXISTS and what its UID SEARCH ALL found, at the last round

  constructor({ config, db, address, password, log }) {
    super();
    this.setMaxListeners(50);
    Object.assign(this, { config, db, address, log });
    this.#password = password;
    this.sentPath = null;
    this.lastSync = null; // when the mail server was last read completely
    this.#reader = new Reader({ create: () => Mailbox.client(config, address, this.#password, { disableAutoIdle: true }), warn: (e) => this.#warn('reading connection', e) });
    this.#keywords = new KeywordScan({
      db, accountId: () => this.account.id, folders: () => this.folders, inFolder: (folder, work) => this.#inFolder(folder, work, { stay: true }), found: () => this.emit('change', 'mail'),
      // Neither the search nor the server's words about it: they would put the keyword in the log.
      warn: (error) => { if (this.online) this.log.warn({ account: this.address, code: error.code }, 'looking for keywords failed'); },
      done: (folder) => { if (!this.#syncing && folder !== this.config.incomingFolders[0]) this.#later(300, () => this.sync().catch((e) => this.#warn('sync', e))); }, // back to the inbox
    });
  }

  get credentials() { return { user: loginFor(this.config, this.address), pass: this.#password }; }
  /** Schedule send, or null when no Zimbra address is set. */
  get schedule() {
    if (!this.config.zimbraUrl) return null;
    this.#schedule ??= new Schedule({ zimbra: Zimbra.for(this.config, this.address, () => this.#password), db: this.db, accountId: this.account.id });
    return this.#schedule;
  }

  /** Looks for mail the server is sending itself: it goes to Sent a moment after it was asked. */
  syncSoon() { for (const ms of [2000, 6000, 15_000]) this.#later(ms, () => this.sync().then(() => this.emit('change')).catch((e) => this.#warn('sync', e))); }

  get online() { return !!this.#client?.usable; }
  /** What the page shows: 'online', 'connecting', or 'offline' with the milliseconds until the next attempt. */
  get connection() {
    if (this.online) return 'online';
    return this.#trying ? 'connecting' : `offline ${Math.max(0, this.#nextTryAt - Date.now())}`;
  }

  static client(config, address, password, extra = {}) {
    const { host, port, security } = config.imap;
    return new ImapFlow({
      host, port, secure: security === 'tls', doSTARTTLS: security === 'starttls' ? true : security === 'none' ? false : undefined,
      auth: { user: loginFor(config, address), pass: password },
      tls: tlsOptions(config), logger: false, maxIdleTime: 5 * 60 * 1000, autoIdleDelay: 300, ...extra,
    });
  }

  /** Throws when the mail server refuses the password (error.authenticationFailed). */
  static async verify(config, address, password) {
    const client = Mailbox.client(config, address, password, { verifyOnly: true });
    client.on('error', () => {});
    await client.connect();
  }

  async open() {
    await this.#connect();
    this.account = this.db.account(this.address, Date.now() - this.config.historyDays * DAY);
    this.db.seedGroups(this.account.id, this.config.defaultGroups ?? []);
    this.#poll();
  }

  close() {
    this.#closed = true;
    for (const t of this.#timers) clearTimeout(t);
    this.#timers.clear();
    this.#parsed.clear();
    this.#reader.close();
    this.#keywords.close();
    this.#password = '';
    this.#client?.logout().catch(() => {});
    this.emit('closed');
    this.removeAllListeners();
  }

  #warn(what, error) { this.log.warn({ account: this.address, code: error.code, reason: error.responseText ?? error.message }, `${what} failed`); }

  #later(ms, work) {
    const t = setTimeout(() => { this.#timers.delete(t); if (!this.#closed) work(); }, ms);
    t.unref();
    this.#timers.add(t);
    return t;
  }

  get pollSeconds() { return this.account?.poll_seconds ?? this.config.pollSeconds; }
  setPollSeconds(seconds) {
    this.db.setPollSeconds(this.account.id, seconds);
    this.account.poll_seconds = seconds;
    this.#poll();
  }

  /** The regular check. New mail in the inbox does not wait for it: the server announces that. */
  #poll() {
    clearTimeout(this.#pollTimer);
    this.#timers.delete(this.#pollTimer);
    this.#pollTimer = this.#later(this.pollSeconds * 1000, () => { this.sync().catch((e) => this.#warn('sync', e)); this.#poll(); });
  }

  async #connect() {
    const client = Mailbox.client(this.config, this.address, this.#password, { connectionTimeout: CONNECT_MS, socketTimeout: QUIET_MS });
    client.on('error', (e) => this.#warn('connection', e));
    await client.connect();
    if (this.#closed) { client.close(); return; }
    this.#client = client;
    this.#reader.allow();
    this.emit('connection');
    const changed = () => this.#later(150, () => this.sync().catch((e) => this.#warn('sync', e)));
    client.on('exists', changed);
    client.on('expunge', changed);
    client.on('flags', (event) => { if (event?.path) this.#flagsDue.add(event.path); changed(); });
    client.on('close', () => this.#lost(client));
    this.sentPath = await this.#findSent(client);
  }

  #lost(client) {
    if (this.#client !== client) return;
    this.#client = null;
    this.#reader.drop();
    this.#tryIn(FIRST_TRY_MS);
  }

  #tryIn(ms) {
    if (this.#closed) return;
    this.#forgetTry();
    this.#nextTryAt = Date.now() + ms;
    this.#retryTimer = this.#later(ms, () => this.#try());
    this.emit('connection');
  }

  #forgetTry() { clearTimeout(this.#retryTimer); this.#timers.delete(this.#retryTimer); this.#retryTimer = null; }

  /** One attempt at a time: the agent's Retry joins the one that is running. */
  #try() {
    this.#trying ??= (async () => {
      this.#forgetTry();
      try {
        await this.#connect();
        this.#trying = null;
        this.sync().catch((e) => this.#warn('sync', e));
      } catch (error) {
        this.#trying = null;
        if (this.#closed) return;
        if (error.authenticationFailed) { this.emit('locked-out'); return; }
        this.#warn('reconnect', error);
        if (!this.#client) this.#tryIn(TRY_EVERY_MS);
      }
    })();
    this.emit('connection');
    return this.#trying;
  }

  /** Looks at the connection now (Retry, or the computer's network came or went): one that no longer answers is replaced, a missing one is tried at once. */
  async reconnect() {
    const client = this.#client;
    if (client && await alive(client, ANSWER_MS)) { this.emit('connection'); return; }
    if (this.#closed) return;
    if (client) { this.#lost(client); client.close(); }
    if (!this.#client) await this.#try();
  }

  async #findSent(client) {
    const folders = await client.list();
    this.#folderList = { at: Date.now(), items: folders };
    if (this.config.sentFolder) return folders.find((f) => f.path === this.config.sentFolder)?.path ?? null;
    return (folders.find((f) => f.specialUse === '\\Sent') ?? folders.find((f) => SENT_NAMES.includes(f.path.toLowerCase())))?.path ?? null;
  }

  #live() {
    if (!this.#client?.usable) throw Object.assign(new Error('The mail server is not reachable right now. Trying to reconnect.'), { statusCode: 503 });
    return this.#client;
  }

  get folders() { return [...new Set([...this.config.incomingFolders, this.sentPath].filter(Boolean))]; }

  /** Every folder on the server that can hold mail, with its role (inbox, sent, drafts, junk, trash, archive) when it has one. */
  async listFolders({ fresh = false } = {}) {
    if (fresh || !this.#folderList || Date.now() - this.#folderList.at > FOLDERS_MS) this.#folderList = { at: Date.now(), items: await this.#live().list() };
    const taken = new Set();
    const items = this.#folderList.items.filter((f) => !f.flags?.has('\\Noselect') && !f.flags?.has('\\NonExistent')).map((f) => {
      let role = f.path.toUpperCase() === 'INBOX' ? 'inbox' : SPECIAL[f.specialUse] ?? null;
      if (f.path === this.sentPath) role = 'sent';
      return { path: f.path, name: f.name, delimiter: f.delimiter, role };
    });
    for (const f of items) if (f.role) taken.add(f.role);
    for (const f of items) {
      if (f.role) continue;
      const role = Object.keys(ROLE_NAMES).find((r) => !taken.has(r) && ROLE_NAMES[r].includes(f.path.toLowerCase()));
      if (role) { f.role = role; taken.add(role); }
    }
    return items;
  }

  async #folderFor(role) {
    return (await this.listFolders()).find((f) => f.role === role)?.path ?? null;
  }

  #checkFolder(folder) {
    if (!this.folders.includes(folder) && !(this.#folderList?.items ?? []).some((f) => f.path === folder)) throw new NotFound('Folder not found');
  }

  /** `stay`: more steps follow, so there is no need to go back to the inbox after each. */
  async #inFolder(folder, work, { stay = false } = {}) {
    this.#checkFolder(folder);
    const client = this.#live();
    const lock = await client.getMailboxLock(folder);
    try { return await work(client); } finally {
      lock.release();
      // The server announces new mail only for the open folder, so go back to the inbox.
      if (!stay && !this.#syncing && folder !== this.config.incomingFolders[0]) this.#later(300, () => this.sync().catch((e) => this.#warn('sync', e)));
    }
  }

  // ---- header sync ----

  /** Runs one round at a time; a request during a round triggers exactly one more. */
  sync() {
    if (this.#syncing) { this.#again = true; return this.#syncing; }
    this.#syncing = (async () => {
      try {
        do { this.#again = false; await this.#round(); } while (this.#again && !this.#closed);
      } finally { this.#syncing = null; }
    })();
    return this.#syncing;
  }

  async #round() {
    const changes = { folders: [], added: [], removed: [], seen: [] };
    // Inbox last, so the connection rests there and the server can announce new mail.
    for (const folder of [...this.folders].reverse()) {
      try {
        await this.#inFolder(folder, (client) => this.#scan(client, folder, changes));
      } catch (error) {
        if (folder === this.config.incomingFolders[0] || !this.online) throw error;
        this.#warn(`reading folder ${folder}`, error);
      }
    }
    if (this.#closed) return;
    this.lastSync = Date.now();
    this.emit('synced', this.lastSync);
    const wasLoading = this.loadingOlder;
    // Also when the last batch held nothing new, so the list stops saying "Loading older mail".
    if (this.db.applySync(this.account.id, this.address, changes) || (wasLoading && !this.loadingOlder)) this.emit('change', 'mail');
    this.#logCounts();
    this.lookForKeywords();
    if (this.loadingOlder) this.#later(LOAD_PAUSE_MS, () => this.sync().catch((e) => this.#warn('sync', e)));
  }

  /** After every round, and when a group got other keywords. Does nothing when all is looked through. */
  lookForKeywords() { if (this.online && !this.#closed) this.#keywords.run(); }
  /** Whether older mail is still being looked through for any of these keywords (as typed). */
  lookingFor(keywords) { return this.#keywords.pending(keywords.map(keywordKey)); }

  /**
   * The mailbox numbers, for Settings and for finding out why mail seems to be missing:
   * per folder, the mails on the server and the mails in the app.
   */
  counts() {
    const loaded = this.account ? this.db.mailCounts(this.account.id) : new Map();
    return this.folders.map((path) => {
      const server = this.onServer.get(path);
      return { path, sent: path === this.sentPath, exists: server?.exists ?? null, onServer: server?.found ?? null, loaded: loaded.get(path) ?? 0, loadingOlder: (this.db.folder(this.account?.id, path)?.olderThan ?? 0) > 0 };
    });
  }

  /** One log line per folder whenever its numbers change: no mail text, only counts. */
  #logCounts() {
    for (const c of this.counts()) {
      const key = `${c.exists}/${c.onServer}/${c.loaded}/${c.loadingOlder}`;
      if (this.#counted.get(c.path) === key) continue;
      this.#counted.set(c.path, key);
      this.log.info({ account: this.address, folder: c.path, exists: c.exists, onServer: c.onServer, loaded: c.loaded, loadingOlder: c.loadingOlder }, 'folder counted');
    }
  }

  /** The whole mailbox is shown, but a big one takes a while: the newest mail comes first, older mail follows in batches. */
  get loadingOlder() { return !!this.account && this.db.loadingOlder(this.account.id); }

  /**
   * One folder, one round. A single UID SEARCH gives every uid in the folder: new mail, the next batch of older
   * mail and deleted mail all come from it. Read/unread comes from CONDSTORE (only what changed) when the server
   * has it, otherwise from a full FLAGS fetch at most every FLAGS_EVERY_MS or when the server reports a change.
   */
  async #scan(client, folder, changes) {
    const { uidValidity, exists } = client.mailbox;
    const saved = this.db.folder(this.account.id, folder);
    const reset = !!saved && saved.uidvalidity !== String(uidValidity);
    let lastUid = saved && !reset ? saved.lastUid : 0;
    let olderThan = saved && !reset ? saved.olderThan : 0;
    const known = reset ? [] : this.db.knownUids(this.account.id, folder);
    const have = new Set(known.map((row) => row.uid));
    // Always ask, never uidNext: it is only refreshed when the folder is reopened, so it can be stale.
    const all = exists ? ((await client.search({ all: true }, { uid: true })) || []).sort((x, y) => x - y) : [];
    this.onServer.set(folder, { exists: exists ?? null, found: all.length });

    let fresh = [];
    let older = [];
    if (!saved) {
      // First visit: the newest mail now, the rest in the next rounds.
      fresh = all.slice(-LOAD_BATCH);
      olderThan = all.length > fresh.length ? fresh[0] : 0;
    } else if (reset) {
      // Rebuilt folder: all at once, so mail that comes back keeps its conversation and manual move.
      fresh = all;
      olderThan = 0;
    } else {
      fresh = all.filter((uid) => uid > lastUid && !have.has(uid));
      if (olderThan > 1) {
        const below = all.filter((uid) => uid < olderThan);
        older = below.slice(-LOAD_BATCH);
        olderThan = below.length > older.length ? older[0] : 0;
        older = older.filter((uid) => !have.has(uid));
      } else olderThan = 0;
    }

    const query = { uid: true, envelope: true, internalDate: true, flags: true, bodyStructure: true, headers: HEADERS };
    for (const [uids, backfilled] of [[fresh, false], [older, true]]) {
      for (let i = 0; i < uids.length; i += FETCH_BATCH) {
        for await (const item of client.fetch(uids.slice(i, i + FETCH_BATCH).join(','), query, { uid: true })) {
          changes.added.push({ ...this.#toMessage(item, folder, uidValidity), backfilled });
        }
      }
    }
    lastUid = Math.max(lastUid, fresh.at(-1) ?? 0); // only what was found: UIDNEXT may count a mail that is still on its way in

    if (!reset && known.length) {
      const present = new Set(all);
      for (const row of known) if (!present.has(row.uid)) changes.removed.push(row.id);
      const flags = await this.#seenFlags(client, folder, known[0].uid);
      for (const row of known) {
        if (present.has(row.uid) && flags.has(row.uid) && flags.get(row.uid) !== !!row.seen) changes.seen.push({ id: row.id, seen: flags.get(row.uid) });
      }
    }
    if (!saved || reset || lastUid !== saved.lastUid || olderThan !== saved.olderThan) {
      changes.folders.push({ path: folder, uidvalidity: String(uidValidity), lastUid, olderThan, reset });
    }
  }

  /** uid -> read, for the mails whose flags may have changed since the last look. */
  async #seenFlags(client, folder, firstUid) {
    const flags = new Map();
    const since = this.#modseq.get(folder);
    const serverModseq = client.mailbox.highestModseq;
    if (serverModseq && since) {
      let newest = since;
      try {
        for await (const item of client.fetch('1:*', { uid: true, flags: true }, { uid: true, changedSince: since })) {
          flags.set(item.uid, item.flags.has('\\Seen'));
          if (item.modseq && item.modseq > newest) newest = item.modseq;
        }
        this.#modseq.set(folder, newest);
        return flags;
      } catch (error) { this.#warn('reading changed flags', error); }
    }
    const last = this.#flagsAt.get(folder);
    if (!this.#flagsDue.has(folder) && last && Date.now() - last < FLAGS_EVERY_MS) return flags;
    this.#flagsDue.delete(folder);
    for await (const item of client.fetch(`${firstUid}:*`, { uid: true, flags: true }, { uid: true })) flags.set(item.uid, item.flags.has('\\Seen'));
    this.#flagsAt.set(folder, Date.now());
    if (serverModseq) this.#modseq.set(folder, serverModseq);
    return flags;
  }

  #toMessage(item, folder, uidValidity) {
    const e = item.envelope ?? {};
    const from = people(e.from)[0] ?? people(e.sender)[0] ?? { name: '', address: '' };
    const headers = parseHeaders(item.headers);
    return {
      folder,
      uid: item.uid,
      messageId: e.messageId || `<no-id-${uidValidity}-${item.uid}@${folder}>`,
      links: linkedIds(headers.get('references'), e.inReplyTo),
      mine: folder === this.sentPath || from.address === this.address,
      fromName: from.name,
      from: from.address,
      replyTo: people(e.replyTo).map((p) => p.address),
      recipients: [...people(e.to), ...people(e.cc), ...people(e.bcc)],
      subject: e.subject ?? '',
      receivedAt: new Date(item.internalDate ?? e.date ?? Date.now()).getTime(),
      auto: detectAuto(headers, from.address),
      seen: item.flags?.has('\\Seen') ?? false,
      hasAttachments: hasAttachment(item.bodyStructure),
      files: fileNames(item.bodyStructure),
    };
  }

  // ---- reading ----

  /** The mail as it is on the mail server, byte for byte. */
  async source(folder, uid) {
    if (folder === SCHEDULED_FOLDER && !this.schedule) throw new NotFound('This mail is no longer in the mailbox.');
    if (folder === SCHEDULED_FOLDER) return this.schedule.zimbra.read(String(uid));
    this.#checkFolder(folder);
    this.#live(); // not reachable: say so at once
    const read = await this.#reader.source(folder, uid);
    if (read) return read;
    const item = await this.#inFolder(folder, (client) => client.fetchOne(String(uid), { uid: true, source: true }, { uid: true }));
    if (!item?.source) throw new NotFound('This mail is no longer in the mailbox.');
    return item.source;
  }

  /** The same mails with their size in bytes; one that is no longer on the mail server is left out. items: [{folder, uid, …}]. */
  async withSizes(items) {
    const sizes = new Map();
    for (const folder of new Set(items.map((m) => m.folder))) {
      const uids = items.filter((m) => m.folder === folder).map((m) => m.uid).join(',');
      await this.#inFolder(folder, async (client) => { for await (const item of client.fetch(uids, { uid: true, size: true }, { uid: true })) sizes.set(`${folder}\n${item.uid}`, item.size); });
    }
    return items.map((m) => ({ ...m, size: sizes.get(`${m.folder}\n${m.uid}`) })).filter((m) => m.size !== undefined);
  }

  /** Parses the full mail. Kept in memory, because opening one mail needs it two or three times and agents go back to mails. */
  async read(folder, uid) {
    // With the folder's UIDVALIDITY: after a rebuild the same uid may be another mail.
    const { uidvalidity } = this.db.folder(this.account.id, folder) ?? {}; // known only for the synced folders
    const key = `${folder}\n${uid}\n${uidvalidity ?? ''}`;
    const hit = this.#parsed.get(key);
    if (hit) { // used now, so the last to go when room is needed
      this.#parsed.delete(key);
      this.#parsed.set(key, hit);
      return hit.parsed;
    }
    const source = await this.source(folder, uid);
    const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
    parsed.attachments ??= [];
    const forget = (k) => { clearTimeout(this.#parsed.get(k)?.timer); this.#timers.delete(this.#parsed.get(k)?.timer); this.#parsed.delete(k); }; // the timer too: it would hold on to the mail
    forget(key); // read twice at the same moment
    const timer = this.#later(uidvalidity && folder !== SCHEDULED_FOLDER ? PARSE_CACHE_MS : SHORT_CACHE_MS, () => forget(key));
    this.#parsed.set(key, { parsed, size: source.length, timer });
    let total = [...this.#parsed.values()].reduce((sum, e) => sum + e.size, 0);
    for (const [k, e] of this.#parsed) {
      if (total <= PARSE_CACHE_BYTES || k === key) break;
      forget(k);
      total -= e.size;
    }
    return parsed;
  }

  async markSeen(folder, uid) {
    if (!this.db.markSeen(this.account.id, folder, uid)) return;
    this.emit('change', 'mail');
    await this.#inFolder(folder, (client) => client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }));
  }

  /** Marks mails read or unread on the server and here. items: [{folder, uid}]. */
  async setSeen(items, seen) {
    const byFolder = new Map();
    for (const { folder, uid } of items) byFolder.set(folder, [...(byFolder.get(folder) ?? []), uid]);
    for (const [folder, uids] of byFolder) {
      await this.#inFolder(folder, (client) => (seen ? client.messageFlagsAdd : client.messageFlagsRemove).call(client, uids.join(','), ['\\Seen'], { uid: true }));
    }
    for (const { folder, uid } of items) this.db.setSeen(this.account.id, folder, uid, seen);
    this.emit('change', 'mail');
  }

  /**
   * The newest `limit` mails of a folder as it is on the server, newest first: for Inbox, Sent, Drafts, Junk, Trash and the agent's own folders.
   * A long list is asked for again with every change, so the server is asked only which mails there are and which are read.
   */
  async browse(folder, limit = 100) {
    await this.listFolders();
    return this.#inFolder(folder, async (client) => {
      const { exists } = client.mailbox;
      const seen = new Map();
      if (exists) for await (const item of client.fetch(`${Math.max(1, exists - limit + 1)}:${exists}`, { uid: true, flags: true })) seen.set(item.uid, item.flags?.has('\\Seen') ?? false);
      const uids = [...seen.keys()];
      const headers = await this.#headersIn(client, folder, uids);
      const conversations = this.db.conversationsByUid(this.account.id, folder, uids);
      const items = uids.filter((uid) => headers.has(uid)).map((uid) => ({ folder, ...headers.get(uid), seen: seen.get(uid), conversationId: conversations.get(uid) ?? null }));
      return { folder, total: exists, items: items.sort((a, b) => b.receivedAt - a.receivedAt || b.uid - a.uid) }; // the server's times are whole seconds
    });
  }

  /** The headers of these mails: Map(uid -> header). They never change, so only those neither in memory nor in the database come from the server. */
  async #headersIn(client, folder, uids) {
    const uidvalidity = String(client.mailbox.uidValidity); // after a rebuild the same uid may be another mail
    if (this.#browsed.get(folder)?.uidvalidity !== uidvalidity) this.#browsed.set(folder, { uidvalidity, headers: new Map() });
    const { headers } = this.#browsed.get(folder);
    const missing = () => uids.filter((uid) => !headers.has(uid));
    if (this.db.folder(this.account.id, folder)?.uidvalidity === uidvalidity) for (const [uid, header] of this.db.headersByUid(this.account.id, folder, missing())) headers.set(uid, header);
    const rest = missing();
    for (let i = 0; i < rest.length; i += FETCH_BATCH) {
      for await (const item of client.fetch(rest.slice(i, i + FETCH_BATCH).join(','), { uid: true, envelope: true, internalDate: true, bodyStructure: true }, { uid: true })) {
        if (!item.envelope) continue; // the server's own word that a flag changed, not an answer: kept, it would be a mail without a subject
        const { uid, mine, hasAttachments, fromName, from, recipients, subject, receivedAt } = this.#toMessage(item, folder, 0);
        headers.set(uid, { uid, mine, hasAttachments, from: { name: fromName, address: from }, to: recipients, subject, receivedAt });
      }
    }
    return headers;
  }

  /**
   * Moves mails to another folder: 'trash', 'junk', 'inbox', or a folder path. 'delete' removes them for good.
   * @returns {{moved: Array<{from:string, folder:string, uid:number|null}>}} where each mail went, so it can be moved back
   */
  async moveMail(items, to) {
    await this.listFolders();
    let target = null;
    if (to !== 'delete') {
      target = ['trash', 'junk', 'inbox'].includes(to) ? await this.#folderFor(to) : (await this.listFolders()).find((f) => f.path === to)?.path;
      if (!target && (to === 'trash' || to === 'junk')) {
        target = (await this.#live().mailboxCreate(to === 'trash' ? 'Trash' : 'Junk')).path;
        this.#folderList = null;
        await this.listFolders();
      }
      if (!target) throw new NotFound('That folder is not on the mail server.');
    }
    const byFolder = new Map();
    for (const { folder, uid } of items) byFolder.set(folder, [...(byFolder.get(folder) ?? []), uid]);
    const moved = [];
    for (const [folder, uids] of byFolder) {
      if (folder === target) continue;
      await this.#inFolder(folder, async (client) => {
        if (!target) { await client.messageDelete(uids.join(','), { uid: true }); return; }
        const result = await client.messageMove(uids.join(','), target, { uid: true });
        for (const uid of uids) moved.push({ from: folder, folder: target, uid: result?.uidMap?.get(uid) ?? null });
      });
    }
    await this.sync();
    return { moved };
  }

  /**
   * Searches the mail server itself, so it also finds mail that is not loaded yet or sits in other folders.
   * The newest SEARCH_LIMIT mails come back; `limited` says there were more. `signal`: once aborted (the agent searches
   * for something else, or left), the folders not looked at yet are skipped, so the connection is free sooner.
   */
  async search(q, signal) {
    const results = [];
    let limited = false;
    // IMAP searches by whole days, and imapflow writes the day of a time in UTC: send the local day, then check the exact times.
    const day = (time) => { const d = new Date(time); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); };
    const inRange = (time) => (!q.after || time >= q.after) && (!q.before || time < q.before);
    const criteria = {
      ...(q.words.length ? { text: q.words.join(' ') } : {}), ...(q.from && q.from !== 'me' ? { from: q.from } : {}), ...(q.to && q.to !== 'me' ? { to: q.to } : {}),
      ...(q.subject ? { subject: q.subject } : {}), ...(q.unread !== undefined ? { seen: !q.unread } : {}),
      ...(q.after ? { since: day(q.after) } : {}), ...(q.before ? { before: day(q.before + 86_399_999) } : {}),
    };
    if (!Object.keys(criteria).length) return { items: results, limited };
    for (const folder of [...this.folders].reverse()) {
      if (signal?.aborted) break;
      await this.#inFolder(folder, async (client) => {
        if (signal?.aborted) return; // it waited for the connection meanwhile
        const all = (await client.search(criteria, { uid: true })) || [];
        if (all.length > SEARCH_LIMIT) limited = true;
        const uids = all.slice(-SEARCH_LIMIT);
        if (!uids.length) return;
        const known = this.db.conversationsByUid(this.account.id, folder, uids);
        for await (const item of client.fetch(uids.join(','), { uid: true, envelope: true, internalDate: true, flags: true, bodyStructure: true }, { uid: true })) {
          const m = this.#toMessage(item, folder, 0);
          if (q.attachment && !m.hasAttachments) continue;
          if (!inRange(m.receivedAt)) continue;
          results.push({ folder, uid: m.uid, mine: m.mine, seen: m.seen, hasAttachments: m.hasAttachments, from: { name: m.fromName, address: m.from }, to: m.recipients, subject: m.subject, receivedAt: m.receivedAt, conversationId: known.get(m.uid) ?? null });
        }
      });
    }
    results.sort((a, b) => b.receivedAt - a.receivedAt);
    if (results.length > SEARCH_LIMIT) limited = true;
    return { items: results.slice(0, SEARCH_LIMIT), limited };
  }

  /**
   * A short piece of each mail's text around the first word searched for: [{folder, uid, excerpt}], for SNIPPETS mails at most.
   * Asked for after the results are on the screen. Fetched in part, never stored, the mail stays unread.
   */
  async excerpts(refs, words, signal) {
    const items = refs.slice(0, SNIPPETS).map(({ folder, uid }) => ({ folder, uid }));
    const byFolder = new Map();
    for (const r of items) byFolder.set(r.folder, [...(byFolder.get(r.folder) ?? []), r]);
    for (const [folder, found] of byFolder) {
      if (signal?.aborted) break;
      await this.#inFolder(folder, async (client) => {
        if (signal?.aborted) return;
        const byUid = new Map(found.map((r) => [r.uid, r]));
        for await (const item of client.fetch(found.map((r) => r.uid).join(','), { uid: true, source: { start: 0, maxLength: SNIPPET_BYTES } }, { uid: true })) {
          const r = byUid.get(item.uid);
          if (!r || !item.source) continue;
          try {
            const parsed = await simpleParser(item.source, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
            r.excerpt = excerpt(parsed.text ?? '', words);
          } catch { /* cut off mid-way: no excerpt */ }
        }
      });
    }
    return items.filter((r) => r.excerpt);
  }

  // ---- saving sent mail ----

  async saveSent(raw) {
    const client = this.#live();
    if (!this.sentPath) {
      const created = await client.mailboxCreate(this.config.sentFolder || 'Sent');
      this.sentPath = created.path;
    }
    if (!(await client.append(this.sentPath, raw, ['\\Seen']))) throw new Error('The mail server did not accept the copy');
  }

  // ---- drafts in the Drafts folder on the mail server ----

  /** Puts a draft into Drafts (made if missing). @returns {{folder:string, uid:number|null}} */
  async saveDraft(raw, messageId) {
    let folder = await this.#folderFor('drafts');
    if (!folder) {
      folder = (await this.#live().mailboxCreate('Drafts')).path;
      this.#folderList = null;
      await this.listFolders();
    }
    const saved = await this.#live().append(folder, raw, ['\\Draft', '\\Seen']);
    if (!saved) throw new Error('The mail server did not accept the draft');
    let uid = saved.uid ?? null; // most servers say it (UIDPLUS); else look for it
    if (!uid && messageId) uid = await this.#inFolder(folder, async (client) => (await client.search({ header: { 'message-id': messageId } }, { uid: true }) || []).at(-1) ?? null).catch(() => null);
    return { folder, uid };
  }

  /**
   * A draft to go on writing, parsed. Asks the mail server each time, never only the copy in memory: a draft that is
   * gone may have been sent from the webmail or a phone, and must not go out a second time from here.
   */
  async savedDraft(folder, uid) {
    if (folder !== await this.#folderFor('drafts')) throw new NotFound(DRAFT_GONE);
    const item = await this.#inFolder(folder, (client) => client.fetchOne(String(uid), { uid: true, flags: true }, { uid: true }));
    if (!item || item.flags?.has('\\Deleted')) throw new NotFound(DRAFT_GONE);
    return this.read(folder, uid);
  }

  /** Removes a draft for good, once it was sent or a newer one took its place. Only ever from the Drafts folder. */
  async dropDraft({ folder, uid }) {
    if (folder !== await this.#folderFor('drafts')) throw new NotFound(DRAFT_GONE);
    if (!(await this.#inFolder(folder, (client) => client.messageDelete(String(uid), { uid: true })))) throw new Error('The mail server did not delete the draft');
  }
}
