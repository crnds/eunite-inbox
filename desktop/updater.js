// Update Version, desktop app only: new versions come from the GitHub Releases of crnds/eunite-inbox,
// published when a version is built. The installer for this PC is downloaded, checked against the
// sha256 GitHub gives for it, and installed:
// - Windows: the NSIS installer runs silently (--updated /S) and starts the app again (--force-run).
// - Mac: swap.sh waits for the app to quit, puts the new .app in place of the old one and opens it.
// Plain Node with fetch, spawn and the clock passed in, so it can be tested without Electron.
import { spawn as spawnProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, createWriteStream, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const REPOSITORY = 'crnds/eunite-inbox';
// An answer is reused for 15 minutes. Asking again sends the last ETag: GitHub answers 304 when nothing changed, and
// a 304 does not count against its 60 unsigned requests an hour per address (one office may share an address).
const CHECK_EVERY = 15 * 60 * 1000;

/** '0.12.0' or 'v0.12.0' -> [0, 12, 0]. */
const parts = (version) => String(version).replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);

/** Positive when a is newer than b. Numbers, not text: 0.10.0 is newer than 0.9.0. */
export function compareVersions(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The release file for this PC, as electron-builder names it (see build in package.json). */
export function assetName(version, platform, arch) {
  if (platform === 'darwin') return `eUnite-Inbox-${version}-${arch}-mac.zip`;
  if (platform === 'win32') return `eUnite-Inbox-Setup-${version}.exe`;
  return null;
}

/** The .app folder of a Mac program path: …/eUnite Inbox.app/Contents/MacOS/eUnite Inbox. */
export function appBundle(execPath) {
  const bundle = path.resolve(execPath, '../../..');
  return bundle.endsWith('.app') ? bundle : null;
}

// Runs after the app has quit: never replace a program that is still running.
const SWAP = `#!/bin/sh
# eUnite Inbox update: $1 the app's process id, $2 the downloaded zip, $3 the .app to replace.
PID="$1"; ZIP="$2"; APP="$3"
WAITED=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 0.2; WAITED=$((WAITED + 1))
  [ "$WAITED" -gt 600 ] && exit 1
done
DIR="$(dirname "$ZIP")/unpacked"
rm -rf "$DIR" && mkdir -p "$DIR"
if ! ditto -x -k "$ZIP" "$DIR"; then open "$APP"; exit 1; fi
NEW="$(find "$DIR" -maxdepth 1 -name '*.app' | head -n 1)"
if [ -z "$NEW" ]; then open "$APP"; exit 1; fi
OLD="$APP.old"
rm -rf "$OLD"
if ! mv "$APP" "$OLD"; then open "$APP"; exit 1; fi
if mv "$NEW" "$APP"; then rm -rf "$OLD"; else rm -rf "$APP"; mv "$OLD" "$APP"; fi
rm -rf "$DIR" "$ZIP"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null
open "$APP"
`;

/**
 * current: this app's version. dir: where downloads go (the data folder's update/).
 * execPath and pid: this program, for the Mac swap. packaged: false under `electron .`, where nothing is installed.
 * dry: tests only, quit without installing. quit(): ends the app. openPage(url): the default browser.
 */
export function createUpdater({
  current, dir, platform = process.platform, arch = process.arch, feed = 'https://api.github.com',
  fetch = globalThis.fetch, now = Date.now, execPath = process.execPath, pid = process.pid,
  packaged = true, dry = false, spawn = spawnProcess, quit = () => {}, openPage = () => {},
}) {
  let cached = null; // { at, release, etag }
  let running = null; // the update on its way: { ready: a promise of install()'s answer, percent }

  /** The latest published release (drafts and pre-releases are skipped by GitHub). */
  async function latestRelease(force) {
    if (!force && cached && now() - cached.at < CHECK_EVERY) return cached.release;
    let response;
    try {
      response = await fetch(`${feed}/repos/${REPOSITORY}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `eUnite-Inbox/${current}`, ...(cached?.etag ? { 'If-None-Match': cached.etag } : {}) },
        signal: AbortSignal.timeout(15_000),
      });
    } catch { throw new Error('The update server is not reachable. Try again later.'); }
    if (response.status === 304 && cached) { cached = { ...cached, at: now() }; return cached.release; } // the same release
    if (response.status === 404) { cached = { at: now(), release: null }; return null; } // nothing released yet
    if (!response.ok) throw new Error('The update server is not reachable. Try again later.');
    const release = await response.json();
    cached = { at: now(), release, etag: response.headers.get('etag') };
    return release;
  }

  /** What Settings and the top bar show. The release must carry a file for this PC. */
  async function check(force = false) {
    const release = await latestRelease(force);
    const latest = release ? String(release.tag_name ?? '').replace(/^v/, '') : null;
    const name = latest && assetName(latest, platform, arch);
    const asset = name ? (release.assets ?? []).find((a) => a.name === name) : null;
    const newer = Boolean(asset && compareVersions(latest, current) > 0);
    return { current, latest, newer, notes: release?.body ?? '', page: release?.html_url ?? `https://github.com/${REPOSITORY}/releases`, asset: newer ? asset : null };
  }

  /** The Mac app can be swapped only where this user may write, and not from a translocated or mounted copy. */
  function macBundle(page) {
    const bundle = appBundle(execPath);
    const writable = () => {
      if (!bundle || bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/')) return false;
      try { accessSync(path.dirname(bundle), constants.W_OK); accessSync(bundle, constants.W_OK); return true; } catch { return false; }
    };
    if (!writable()) {
      openPage(page);
      throw new Error('This Mac does not let eUnite Inbox replace itself. Install the new version from the page that opened.');
    }
    return bundle;
  }

  /** Downloads to a file while counting and hashing; a file that does not match is removed. */
  async function download(asset, file, onPercent) {
    const expected = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')?.[1];
    if (!expected) throw new Error('The download was damaged. Try again.');
    mkdirSync(path.dirname(file), { recursive: true });
    const hash = createHash('sha256');
    let size = 0;
    try {
      const response = await fetch(asset.browser_download_url, { headers: { 'User-Agent': `eUnite-Inbox/${current}` }, signal: AbortSignal.timeout(15 * 60_000) });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const counted = Readable.fromWeb(response.body).on('data', (chunk) => { size += chunk.length; hash.update(chunk); onPercent(Math.min(100, Math.floor((size / asset.size) * 100))); });
      await pipeline(counted, createWriteStream(file, { mode: 0o700 }));
    } catch {
      rmSync(file, { force: true });
      throw new Error('The download stopped. Check the connection and try again.');
    }
    if (size !== asset.size || hash.digest('hex') !== expected) {
      rmSync(file, { force: true });
      throw new Error('The download was damaged. Try again.');
    }
  }

  /**
   * Downloads and checks the new version. Resolves { version, restart }: restart() hands over to the
   * installer and quits. Nothing changes on this PC before restart(), so an error leaves the app as it was.
   */
  async function start(onPercent) {
    if (!packaged && !dry) throw new Error('Updates work only in the installed app.');
    const info = await check(true); // always the newest release, even if a newer one came out since the button showed
    if (!info.newer) throw new Error('You already have the newest version.');
    const bundle = platform === 'darwin' && !dry ? macBundle(info.page) : null;
    const file = path.join(dir, info.asset.name);
    rmSync(dir, { recursive: true, force: true }); // an earlier download is never reused
    await download(info.asset, file, onPercent);
    let restarted = false;
    const restart = () => {
      if (restarted) return; // two clicks, one update
      restarted = true;
      running = null;
      if (dry) { rmSync(dir, { recursive: true, force: true }); quit(); return; }
      if (platform === 'win32') {
        spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
      } else {
        const script = path.join(dir, 'swap.sh');
        writeFileSync(script, SWAP, { mode: 0o700 });
        spawn('/bin/sh', [script, String(pid), file, bundle], { detached: true, stdio: 'ignore' }).unref();
      }
      quit();
    };
    return { version: info.latest, restart };
  }

  /** One update at a time: a second click (the top bar and Settings both have a button) joins the first. */
  function install() {
    if (running) return running.ready;
    const mine = { percent: 0 };
    running = mine;
    mine.ready = start((percent) => { mine.percent = percent; }).catch((error) => { running = null; throw error; });
    return mine.ready;
  }

  return {
    current,
    async check(force) { const { asset, ...shown } = await check(force); return shown; },
    install,
    /** How much of the download has arrived, 0 to 100; null when no update is on its way. */
    progress: () => running?.percent ?? null,
  };
}

