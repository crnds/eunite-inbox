// A second mail connection, only for reading whole mails, so opening one never waits behind the sync (Mailbox, sync.js).
// It is a shortcut, never a need: whenever it cannot give the mail, source() answers null and the first connection is asked.

const IDLE_MS = 5 * 60 * 1000;   // closed after this long without a mail opened
const CHECK_AFTER_MS = 30_000;   // unused for longer: ask first whether it still lives (the computer may have slept)
const CHECK_MS = 2000;           // how long that answer may take
const RETRY_MS = 5 * 60 * 1000;  // after the server refused a second connection

/** Whether a connection still answers. One that was cut without a goodbye looks fine until it is asked. */
export async function alive(client, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, false); });
  try { return await Promise.race([client.noop().then(() => client.usable), late]); } catch { return false; } finally { clearTimeout(timer); }
}

export class Reader {
  #create; #warn;
  #client = null;
  #opening = false;
  #closed = false;
  #retryAt = 0;
  #usedAt = 0;
  #reading = 0;    // mails being read now; the check and the idle end wait for them
  #timer = null;

  /** @param {{create: () => ImapFlow, warn: (error: Error) => void}} o create: a client that is not connected yet */
  constructor({ create, warn }) {
    this.#create = create;
    this.#warn = warn;
  }

  /** The mail byte for byte, or null: ask the first connection. The first call only opens the connection for the next ones. */
  async source(folder, uid) {
    const client = this.#client;
    if (!client?.usable) { this.#open(folder); return null; }
    if (!this.#reading && Date.now() - this.#usedAt > CHECK_AFTER_MS && !(await alive(client, CHECK_MS))) { this.drop(); this.#open(folder); return null; }
    this.#used();
    let lock;
    this.#reading += 1;
    try {
      lock = await client.getMailboxLock(folder, { readOnly: true });
      const item = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
      return item?.source ?? null; // null too when it does not know a mail that has just arrived
    } catch (error) {
      if (!this.#closed) this.#warn(error);
      if (this.#client === client) this.drop();
      return null;
    } finally {
      lock?.release();
      this.#reading -= 1;
      if (this.#client === client) this.#used();
    }
  }

  /** Ends the connection; the next mail opens another. */
  drop() {
    clearTimeout(this.#timer);
    const client = this.#client;
    this.#client = null;
    client?.close();
  }

  /** The mail server is back: a refusal while it was away says nothing about now. */
  allow() { this.#retryAt = 0; }

  close() { this.#closed = true; this.drop(); }

  #used() {
    this.#usedAt = Date.now();
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => { if (this.#reading) this.#used(); else this.drop(); }, IDLE_MS);
    this.#timer.unref?.();
  }

  /** Opens the folder too before it is used: that takes several round trips, and no mail should wait for them. */
  async #open(folder) {
    if (this.#opening || this.#closed || Date.now() < this.#retryAt) return;
    this.#opening = true;
    const client = this.#create();
    client.on('error', () => {}); // its own work reports what matters
    client.on('close', () => { if (this.#client === client) this.drop(); });
    try {
      await client.connect();
      (await client.getMailboxLock(folder, { readOnly: true })).release();
      if (this.#closed) { client.close(); return; }
      this.#client = client;
      this.#used();
    } catch (error) {
      client.close();
      this.#retryAt = Date.now() + RETRY_MS;
      if (!this.#closed) this.#warn(error);
    } finally { this.#opening = false; }
  }
}
