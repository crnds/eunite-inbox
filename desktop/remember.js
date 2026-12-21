// Remember me, desktop app only: the agent's password, encrypted by the system (Keychain on a Mac,
// DPAPI on Windows) through Electron's safeStorage, in remember.json in this PC's data folder.
// Never in the database or the logs. Forgotten on Sign out, on a wrong password, and, when the
// agent leaves auto-forget on, after 7 days without the app running signed in.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const UNUSED_DAYS = 7;
const UNUSED = UNUSED_DAYS * 24 * 60 * 60 * 1000;
const TOUCH_EVERY = 60 * 60 * 1000;

/**
 * crypt: { available(), encrypt(text) -> Buffer, decrypt(Buffer) -> text }, safeStorage in the app.
 * Returns the store the server uses as `remember`.
 */
export function rememberStore({ dir, crypt, now = Date.now }) {
  const file = path.join(dir, 'remember.json');
  const read = () => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
  const write = (entry) => writeFileSync(file, JSON.stringify(entry), { mode: 0o600 });
  const forget = () => rmSync(file, { force: true });
  const expired = (entry) => entry.autoRevoke !== false && now() - entry.lastActive > UNUSED;
  /** The saved entry, or null; an expired one is removed. */
  const current = () => {
    const entry = read();
    if (!entry) { if (existsSync(file)) forget(); return null; }
    if (typeof entry.address !== 'string' || typeof entry.secret !== 'string' || expired(entry)) { forget(); return null; }
    return entry;
  };
  return {
    available: () => { try { return crypt.available(); } catch { return false; } },
    save(address, password) {
      write({ address, secret: crypt.encrypt(password).toString('base64'), lastActive: now(), autoRevoke: current()?.autoRevoke ?? true });
    },
    /** { address, password } or null. A password that cannot be decrypted any more is forgotten. */
    load() {
      const entry = current();
      if (!entry) return null;
      try { return { address: entry.address, password: crypt.decrypt(Buffer.from(entry.secret, 'base64')) }; } catch { forget(); return null; }
    },
    /** The app is running signed in: the 7 days start again. Writes at most once an hour. */
    touch() {
      const entry = current();
      if (entry && now() - entry.lastActive >= TOUCH_EVERY) write({ ...entry, lastActive: now() });
    },
    /** Only with a saved password: there is nothing to forget otherwise. */
    setAutoRevoke(on) {
      const entry = current();
      if (!entry) return false;
      write({ ...entry, autoRevoke: on, lastActive: now() });
      return true;
    },
    forget,
    /** What Settings and the sign-in screen show; never the password. */
    status() {
      const entry = current();
      return { saved: Boolean(entry), address: entry?.address ?? null, autoRevoke: entry ? entry.autoRevoke !== false : true, days: UNUSED_DAYS };
    },
  };
}
