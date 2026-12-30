// Looks for the keywords of groups in the text of the mails, and reads the attachment names of mail loaded by an older version.
// Only which mail has which keyword is kept (keyword_hits in src/db.js), never the text: it is read, tested and dropped.
//
// New mail is read here. For older mail the mail server's own search names the candidates, since reading a whole mailbox would
// take hours; the candidates are then read too, because servers differ in what they take for a word.
import { simpleParser } from 'mailparser';
import { INLINE, isIn, keywordPattern } from '../../public/js/keywords.js';

const FEW = 50;                 // so many new mails are read; more are searched on the mail server
const CONFIRM = 2000;           // the newest candidates of a keyword that are read; for the rest the mail server's word counts
const START_BYTES = 64 * 1024;  // how much of a mail is read: its text comes before its attachments
const MORE_BYTES = 512 * 1024;  // for a new mail whose text is longer than that
const BATCH = 50;               // mails in one step; between two steps the connection is free for others
const NAMES_BATCH = 300;

/** The attachments' names, from the mail's structure. The same parts as hasAttachment() in sync.js. */
export function fileNames(node) {
  if (!node) return [];
  if (node.childNodes) return node.childNodes.flatMap(fileNames);
  const attached = node.disposition === 'attachment' || (!/^(text|multipart)\//.test(node.type ?? 'text/plain') && node.disposition !== 'inline' && !node.id);
  const name = attached && (node.dispositionParameters?.filename || node.parameters?.name);
  return name ? [name.normalize('NFC')] : [];
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };
const INLINE_TAG = new RegExp(`</?(?:${INLINE.join('|')})(?=[\\s/>])[^>]*>`, 'gi');
/** The words of an HTML text, only for looking in it: a word that is partly bold stays one word, no phrase reaches over two blocks. */
export const wordsOf = (html) => String(html ?? '')
  .replace(/<!--[\s\S]*?-->|<(style|script|title|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  .replace(INLINE_TAG, '')
  .replace(/<br\b[^>]*>/gi, '\n')
  .replace(/<[^>]*>/g, ' \u0000 ')
  .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    return code !== null ? (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ') : ENTITIES[name.toLowerCase()] ?? whole;
  });

/** The text of a mail, or of its start. `whole`: nothing of the text is missing, as far as can be seen. */
async function textOf(source, limit) {
  const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
  // Cut off, but with an attachment begun: the text stood before it.
  return { text: (parsed.html ? wordsOf(parsed.html) : parsed.text ?? '').normalize('NFC'), // what the reading pane shows
    whole: source.length < limit || parsed.attachments.length > 0 };
}

export class KeywordScan {
  #running = null;
  #again = false;
  #closed = false;

  /**
   * @param {{db: object, accountId: () => number, folders: () => string[], inFolder: (folder: string, work: (client) => Promise) => Promise,
   *   found: () => void, warn: (error: Error) => void, done?: (folder: string) => void}} o
   *   inFolder: runs a step on the mail connection. found: a list may look different now. done: the connection is no longer needed, and this folder was the last one.
   */
  constructor(o) { Object.assign(this, o); }

  close() { this.#closed = true; }

  /** Whether any of these keywords was not looked for in all the mail yet. */
  pending(keywords) {
    return keywords.length > 0 && this.folders().some((folder) => {
      const scans = this.db.keywordScans(this.accountId(), folder);
      return keywords.some((k) => !scans.has(k));
    });
  }

  /** Looks through what was not looked through yet. One run at a time; a call during one makes it look once more. */
  run() {
    this.#again = true;
    this.#running ??= (async () => {
      try {
        while (this.#again && !this.#closed) { this.#again = false; await this.#round(); }
      } catch (error) { if (!this.#closed) this.warn(error); } finally { this.#running = null; } // the next sync tries again
    })();
    return this.#running;
  }

  async #round() {
    if (!this.db.keywords(this.accountId()).length) return;
    let last = null;
    const folders = [...this.folders()].reverse(); // the inbox last, as in a sync round: the connection should rest there
    for (const work of [(f) => this.#names(f), (f) => this.#folder(f)]) {
      for (const folder of folders) {
        if (await work(folder)) last = folder;
        if (this.#closed) return;
      }
    }
    if (last) this.done?.(last);
  }

  /** @returns whether the mail server was asked anything */
  async #folder(folder) {
    const account = this.accountId();
    const last = this.db.folder(account, folder)?.lastUid;
    if (last === undefined) return false; // not loaded yet
    const scans = this.db.keywordScans(account, folder);
    const behind = this.db.keywords(account).filter((k) => (scans.get(k) ?? -1) < last);
    if (!last) { for (const k of behind) this.db.setKeywordScan(account, folder, k, 0); return false; } // an empty folder
    let asked = false;
    // Keywords that were looked for up to the same mail are looked for together: nearly always all of them.
    for (const [through, keywords] of Map.groupBy(behind, (k) => scans.get(k) ?? null)) {
      const fresh = through === null ? null : this.db.uidsAfter(account, folder, through, FEW + 1);
      if (fresh && fresh.length <= FEW) {
        if (fresh.length) { await this.#read(folder, fresh, keywords, false); asked = true; }
        if (this.#closed) return asked;
        for (const k of keywords) this.db.setKeywordScan(account, folder, k, last);
        continue;
      }
      for (const keyword of keywords) {
        asked = true;
        await this.#search(folder, keyword, (through ?? 0) + 1, last);
        if (this.#closed) return asked;
      }
    }
    return asked;
  }

  async #search(folder, keyword, from, to) {
    const answer = await this.inFolder(folder, (client) => client.search({ uid: `${from}:${to}`, body: keyword }, { uid: true }));
    // Refused (false; a lost connection throws): then at least the newest mails are read here.
    const uids = (answer || this.db.uidsAfter(this.accountId(), folder, from - 1, -1).slice(-CONFIRM)).filter((uid) => uid >= from && uid <= to).sort((a, b) => b - a); // newest first
    await this.#read(folder, uids.slice(0, CONFIRM), [keyword], Boolean(answer));
    if (this.#closed) return;
    this.#keep(folder, uids.slice(CONFIRM).map((uid) => ({ uid, keyword })));
    this.db.setKeywordScan(this.accountId(), folder, keyword, to);
    this.found(); // also without a hit: the list stops saying that it is looking
  }

  /**
   * Reads mails and keeps which keywords they have. `named`: the mail server's search named them, so its word counts where the
   * text goes on beyond what was read; otherwise more of the mail is read.
   */
  async #read(folder, uids, keywords, named) {
    const patterns = keywords.map((keyword) => ({ keyword, pattern: keywordPattern([keyword]) }));
    const test = async (item, limit) => {
      const { text, whole } = await textOf(item.source, limit);
      return { found: patterns.filter((p) => isIn(p.pattern, text)).map((p) => p.keyword), whole };
    };
    for (let i = 0; i < uids.length && !this.#closed; i += BATCH) {
      const hits = [];
      const longer = [];
      const items = [];
      await this.inFolder(folder, async (client) => {
        for await (const item of client.fetch(uids.slice(i, i + BATCH).join(','), { uid: true, source: { start: 0, maxLength: START_BYTES } }, { uid: true })) if (item.source) items.push(item);
      });
      for (const item of items) {
        const { found, whole } = await test(item, START_BYTES).catch(() => ({ found: [], whole: false }));
        const missing = keywords.filter((k) => !found.includes(k));
        hits.push(...found.map((keyword) => ({ uid: item.uid, keyword })));
        if (whole || !missing.length) continue;
        if (named) hits.push(...missing.map((keyword) => ({ uid: item.uid, keyword }))); else longer.push(item.uid);
      }
      for (const uid of longer) {
        if (this.#closed) return;
        const item = await this.inFolder(folder, (client) => client.fetchOne(String(uid), { uid: true, source: { start: 0, maxLength: MORE_BYTES } }, { uid: true }));
        if (item?.source) hits.push(...(await test(item, MORE_BYTES).catch(() => ({ found: [] }))).found.map((keyword) => ({ uid, keyword })));
      }
      if (!this.#closed) this.#keep(folder, hits);
    }
  }

  #keep(folder, hits) { if (hits.length && this.db.addKeywordHits(this.accountId(), folder, hits)) this.found(); }

  /** Attachment names of mail that was loaded before the app kept them. */
  async #names(folder) {
    let asked = false;
    for (;;) {
      const uids = this.db.withoutFileNames(this.accountId(), folder, NAMES_BATCH);
      if (!uids.length || this.#closed) return asked;
      asked = true;
      const names = new Map(uids.map((uid) => [uid, []])); // one that is gone from the server is not asked for again
      await this.inFolder(folder, async (client) => {
        for await (const item of client.fetch(uids.join(','), { uid: true, bodyStructure: true }, { uid: true })) if (names.has(item.uid)) names.set(item.uid, fileNames(item.bodyStructure));
      });
      if (this.#closed) return asked;
      this.db.setFileNames(this.accountId(), folder, names);
      this.found();
    }
  }
}
