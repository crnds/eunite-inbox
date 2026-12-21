// Remember me, desktop app only: the agent's password, encrypted by the system (Keychain on a Mac,
// DPAPI on Windows) through Electron's safeStorage, in remember.json in this PC's data folder.
// Never in the database or the logs. Forgotten on Sign out, on a wrong password, and, when the
// agent leaves auto-forget on, after 7 days without the app running signed in.
// The hand-over (handoff.json) carries the signed-in agent across an update's restart: written only
// after the new version is downloaded, used once, and void after 15 minutes. Same encryption.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const UNUSED_DAYS = 7;
const UNUSED = UNUSED_DAYS * 24 * 60 * 60 * 1000;
const TOUCH_EVERY = 60 * 60 * 1000;
export const HANDOFF_MINUTES = 15;
const HANDOFF_FOR = HANDOFF_MINUTES * 60 * 1000;

/**
 * crypt: { available(), encrypt(text) -> Buffer, decrypt(Buffer) -> text }, safeStorage in the app.
 * Returns the store the server uses as `remember`.
 */
export function rememberStore({ dir, crypt, now = Date.now }) {
  const file = path.join(dir, 'remember.json');
  const read = () => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
  const write = (entry) => writeFileSync(file, JSON.stringify(entry), { mode: 0o600 });
  const forget = () => rmSync(file, { force: true });
  const handoffFile = path.join(dir, 'handoff.json');
  const forgetHandoff = () => rmSync(handoffFile, { force: true });
  /** The hand-over entry, or null; a stale or damaged one is removed. */
  const currentHandoff = () => {
    let entry = null;
    try { entry = JSON.parse(readFileSync(handoffFile, 'utf8')); } catch { /* none, or damaged */ }
    const fresh = entry && typeof entry.address === 'string' && typeof entry.secret === 'string' && now() - entry.at >= 0 && now() - entry.at <= HANDOFF_FOR;
    if (!fresh) { if (existsSync(handoffFile)) forgetHandoff(); return null; }
    return entry;
  };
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
    /** Just before an update restarts the app: the signed-in agent, for the new version to sign in with. */
    handoff(address, password) {
      writeFileSync(handoffFile, JSON.stringify({ address, secret: crypt.encrypt(password).toString('base64'), at: now() }), { mode: 0o600 });
    },
    /** { address, password } or null. Kept until forgetHandoff(), so a mail server that is briefly down does not lose it. */
    loadHandoff() {
      const entry = currentHandoff();
      if (!entry) return null;
      try { return { address: entry.address, password: crypt.decrypt(Buffer.from(entry.secret, 'base64')) }; } catch { forgetHandoff(); return null; }
    },
    forgetHandoff,
    /** What Settings and the sign-in screen show; never the password. */
    status() {
      const entry = current();
      return { saved: Boolean(entry), address: entry?.address ?? null, autoRevoke: entry ? entry.autoRevoke !== false : true, days: UNUSED_DAYS, handoff: currentHandoff()?.address ?? null };
    },
  };
}
