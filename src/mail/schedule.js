// The mails waiting to go out for one agent. Zimbra's own list is the truth (another PC or the webmail may change it);
// the database only remembers which conversation a mail answers and the agent's own text, for Cancel.
import { ZimbraError } from './zimbra.js';

/** Stands for a folder in /api/mail…: the mails waiting to go out, `uid` being the draft's id. No real folder can have this name. */
export const SCHEDULED_FOLDER = '//scheduled';
const LIST_MS = 30_000; // how long the mail server's answer is reused while nothing changes
const LEAVING_MS = 5 * 60_000; // as isLate in public/js/scheduled.js
const LOOK_AGAIN_MS = 1000;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * What tells one mail from every other: its outer MIME boundary, random for each mail. Never the Message-ID:
 * Zimbra gives the mail a new one when it saves the draft and again when it sends it, but leaves the boundary.
 */
export function markerOf(raw) {
  const source = Buffer.from(raw).toString('latin1');
  const head = source.slice(0, source.search(/\r?\n\r?\n/)).replace(/\r?\n[ \t]+/g, ' ');
  return /^Content-Type:.*?\bboundary=(?:"([^"]+)"|([^\s;]+))/im.exec(head)?.slice(1).find(Boolean) ?? null;
}

export class Schedule {
  #cache = null; // { at, items }
  #changes = 0;  // a list asked for before a change must not be kept after it

  constructor({ zimbra, db, accountId }) { Object.assign(this, { zimbra, db, accountId }); }

  #changed() { this.#cache = null; this.#changes += 1; }

  /** [{ id, at, subject, to, conversationId }], soonest first. */
  async list({ fresh = false } = {}) {
    const now = Date.now();
    // Once a mail is due it leaves at any moment, so ask each time (also when the list was read just after Send now).
    // One long past its time has failed and stays: that list may be kept.
    const usable = !fresh && this.#cache && now - this.#cache.at < LIST_MS && !this.#cache.items.some((m) => m.at <= now && now - m.at < LEAVING_MS);
    let items = usable ? this.#cache.items : null;
    while (!items) {
      const asked = Date.now();
      const changes = this.#changes;
      const found = await this.zimbra.list();
      if (changes !== this.#changes) continue;
      this.db.pruneScheduled(this.accountId, found.map((m) => m.id), asked);
      // Changed in the webmail or on another PC. A time already past is Send now, or a late mail: the chosen time stays.
      for (const m of found) if (m.at > asked) this.db.moveScheduledTime(this.accountId, m.id, m.at);
      this.#cache = { at: asked, items: found };
      items = found;
    }
    return items.map((m) => {
      const source = this.db.scheduled(this.accountId, m.id)?.source;
      return { ...m, conversationId: source ? this.db.findMessage(this.accountId, source)?.conversationId ?? null : null };
    });
  }

  /**
   * Is this mail from the Drafts folder one that waits to go out? Zimbra keeps those there too, and one that is opened
   * as a draft and sent would go out twice. When in doubt (a mail without a marker), yes.
   */
  async holds(source, subject) {
    const plain = (text) => String(text ?? '').replace(/\s+/g, '').normalize();
    const marker = markerOf(source);
    for (const m of await this.zimbra.list()) {
      if (plain(m.subject) === plain(subject) && markerOf(await this.zimbra.read(m.id)) === marker) return true;
    }
    return false;
  }

  /** After a lost answer: the id of the scheduled mail that fits, or null when the mail server shows none. */
  async #find(fits) {
    for (let look = 0; look < 2; look += 1) {
      await pause(LOOK_AGAIN_MS);
      for (const m of await this.zimbra.list()) if (await fits(m)) return m.id;
    }
    return null;
  }

  /** Runs work(); when its answer is lost, looks whether it was done, so nobody schedules (and sends) a mail twice. */
  async #surely(work, fits) {
    try { return (await work()).id; } catch (error) {
      if (!error.uncertain) throw error;
      let id;
      try { id = await this.#find(fits); } catch {
        throw new ZimbraError('The mail server did not answer, so the mail may be scheduled already. Look in Scheduled before you try again.');
      }
      if (id === null) throw error;
      return id;
    } finally { this.#changed(); }
  }

  /**
   * @param built from buildMail(); its copy keeps Bcc, which Zimbra needs to know every recipient and takes out itself
   * @param {{source:string|null, key:string|null, draft:object|null, files:number}} own what this app remembers
   */
  async add(built, at, own) {
    const marker = markerOf(built.copy);
    const id = await this.#surely(() => this.zimbra.schedule(built.copy, at), async (m) => m.at === at && markerOf(await this.zimbra.read(m.id)) === marker);
    // It is scheduled now: a failure to remember it here must not look like a failure to schedule.
    try {
      this.db.addScheduled(this.accountId, id, own, Date.now());
      this.db.keepScheduledTime(this.accountId, marker, id, at);
    } catch { /* listed all the same, only without its conversation */ }
    return id;
  }

  /** now: Send now, which leaves the time the agent had chosen as it was. */
  async move(id, at, { now = false } = {}) {
    await this.#surely(() => this.zimbra.reschedule(id, at), async (m) => m.id === id && m.at === at);
    if (!now) this.db.moveScheduledTime(this.accountId, id, at);
  }

  /** @returns {{key:string, draft:object, files:number}|null} the agent's text, when it was scheduled from this app */
  async cancel(id) {
    try {
      try { await this.zimbra.cancel(id); } catch (error) {
        if (!error.uncertain) throw error;
        await this.zimbra.cancel(id); // into Trash twice is the same as once
      }
    } finally { this.#changed(); }
    const own = this.db.scheduled(this.accountId, id);
    this.db.deleteScheduled(this.accountId, id);
    this.db.dropScheduledTime(this.accountId, id);
    return own?.key && own.draft ? { key: own.key, draft: own.draft, files: own.files } : null;
  }
}
