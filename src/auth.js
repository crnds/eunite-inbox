// Sessions and sign-in limits. Passwords live only in this process's memory.
import { randomBytes } from 'node:crypto';

const IDLE = 12 * 60 * 60 * 1000;
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

/**
 * Counts attempts before they run, so parallel guesses cannot slip past the limit.
 * When the app runs as a shared server, the mail server sees every agent's sign-in from
 * the same address, so its own blocking would hit all agents at once; this limiter
 * must stop guesses first.
 */
export class AttemptLimiter {
  #hits = new Map();
  constructor({ limit, windowMs, now = Date.now }) { Object.assign(this, { limit, windowMs, now }); }

  take(key) {
    const now = this.now();
    let entry = this.#hits.get(key);
    if (!entry || entry.resetAt <= now) this.#hits.set(key, (entry = { count: 0, resetAt: now + this.windowMs }));
    if (entry.count >= this.limit) return false;
    entry.count += 1;
    return true;
  }

  refund(key) {
    const entry = this.#hits.get(key);
    if (entry && entry.count > 0) entry.count -= 1;
  }

  clear(key) { this.#hits.delete(key); }

  sweep() {
    for (const [key, entry] of this.#hits) if (entry.resetAt <= this.now()) this.#hits.delete(key);
  }
}

export class Sessions {
  #sessions = new Map();
  constructor({ onEmpty, now = Date.now }) { Object.assign(this, { onEmpty, now }); }

  create(mailbox) {
    const id = randomBytes(32).toString('base64url');
    const now = this.now();
    this.#sessions.set(id, { id, mailbox, createdAt: now, usedAt: now });
    return id;
  }

  get(id) {
    const session = id && this.#sessions.get(id);
    if (!session) return null;
    if (this.#expired(session)) { this.remove(id); return null; }
    session.usedAt = this.now();
    return session;
  }

  remove(id) {
    const session = this.#sessions.get(id);
    if (!session) return;
    this.#sessions.delete(id);
    if (![...this.#sessions.values()].some((s) => s.mailbox === session.mailbox)) this.onEmpty(session.mailbox);
  }

  removeMailbox(mailbox) {
    for (const s of [...this.#sessions.values()]) if (s.mailbox === mailbox) this.remove(s.id);
  }

  sweep() {
    for (const s of [...this.#sessions.values()]) if (this.#expired(s)) this.remove(s.id);
  }

  #expired = (s) => this.now() - s.usedAt > IDLE || this.now() - s.createdAt > MAX_AGE;
}
