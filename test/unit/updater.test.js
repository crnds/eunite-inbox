import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appBundle, assetName, compareVersions, createUpdater } from '../../desktop/updater.js';

const FILE = Buffer.from('the new installer');
const sha = (buffer) => `sha256:${createHash('sha256').update(buffer).digest('hex')}`;

function release(version, names, { digest = sha(FILE), size = FILE.length } = {}) {
  return {
    tag_name: `v${version}`, body: 'Notes', html_url: `https://github.com/crnds/eunite-inbox/releases/tag/v${version}`,
    assets: names.map((name) => ({ name, size, digest, browser_download_url: `https://download.test/${name}` })),
  };
}

/** A fake GitHub: answers the release, then the file. Counts the release requests. */
function github(answer, body = FILE) {
  const calls = { release: 0, download: 0 };
  const fetch = async (url) => {
    if (url.includes('/releases/latest')) {
      calls.release += 1;
      if (answer === 'offline') throw new TypeError('fetch failed');
      if (answer === null) return new Response('{}', { status: 404 });
      return Response.json(answer);
    }
    calls.download += 1;
    return new Response(body);
  };
  return { fetch, calls };
}

function setup(options) {
  const dir = mkdtempSync(path.join(tmpdir(), 'updater-'));
  const clock = { now: 1_000_000_000_000 };
  const spawned = [];
  let quits = 0;
  const updater = createUpdater({
    current: '0.11.0', dir: path.join(dir, 'update'), platform: 'win32', arch: 'x64', now: () => clock.now,
    spawn: (...args) => { spawned.push(args); return { unref() {} }; }, quit: () => { quits += 1; }, ...options,
  });
  return { dir, clock, updater, spawned, quits: () => quits, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('versions compare as numbers', () => {
  assert.ok(compareVersions('0.10.0', '0.9.0') > 0);
  assert.ok(compareVersions('v1.0.0', '0.99.99') > 0);
  assert.equal(compareVersions('v0.11.0', '0.11.0'), 0);
  assert.ok(compareVersions('0.11.0', '0.11.1') < 0);
});

test('the file for each PC, and the Mac app folder', () => {
  assert.equal(assetName('0.12.0', 'darwin', 'arm64'), 'eUnite-Inbox-0.12.0-arm64-mac.zip');
  assert.equal(assetName('0.12.0', 'darwin', 'x64'), 'eUnite-Inbox-0.12.0-x64-mac.zip');
  assert.equal(assetName('0.12.0', 'win32', 'x64'), 'eUnite-Inbox-Setup-0.12.0.exe');
  assert.equal(assetName('0.12.0', 'linux', 'x64'), null);
  assert.equal(appBundle('/Applications/eUnite Inbox.app/Contents/MacOS/eUnite Inbox'), '/Applications/eUnite Inbox.app');
  assert.equal(appBundle('/usr/local/bin/electron'), null);
});

test('a newer release with a file for this PC is offered; the answer is kept for 15 minutes', async () => {
  const { fetch, calls } = github(release('0.12.0', ['eUnite-Inbox-Setup-0.12.0.exe', 'eUnite-Inbox-0.12.0-arm64-mac.zip']));
  const { updater, clock, done } = setup({ fetch });
  const info = await updater.check();
  assert.deepEqual(info, { current: '0.11.0', latest: '0.12.0', newer: true, notes: 'Notes', page: 'https://github.com/crnds/eunite-inbox/releases/tag/v0.12.0' });
  await updater.check();
  clock.now += 14 * 60 * 1000;
  await updater.check();
  assert.equal(calls.release, 1, 'asked GitHub once');
  await updater.check(true);
  assert.equal(calls.release, 2, 'Check for update asks again');
  clock.now += 16 * 60 * 1000;
  await updater.check();
  assert.equal(calls.release, 3);
  done();
});

test('asking again sends the ETag; 304 keeps the release known (it does not count against GitHub’s limit)', async () => {
  const sent = [];
  let answer = release('0.12.1', ['eUnite-Inbox-Setup-0.12.1.exe']);
  let tag = '"one"';
  const fetch = async (url, options) => {
    sent.push(options.headers['If-None-Match'] ?? null);
    if (options.headers['If-None-Match'] === tag) return new Response(null, { status: 304 });
    return Response.json(answer, { headers: { ETag: tag } });
  };
  const { updater, done } = setup({ fetch });
  assert.equal((await updater.check(true)).latest, '0.12.1');
  assert.equal((await updater.check(true)).latest, '0.12.1', 'unchanged: 304');
  answer = release('0.12.2', ['eUnite-Inbox-Setup-0.12.2.exe']); tag = '"two"';
  assert.equal((await updater.check(true)).latest, '0.12.2', 'a new release: the new answer');
  assert.deepEqual(sent, [null, '"one"', '"one"']);
  done();
});

test('Update installs the newest release, even one published after the button showed an older one', async () => {
  let answer = release('0.12.1', ['eUnite-Inbox-Setup-0.12.1.exe']);
  const fetch = async (url) => (url.includes('/releases/latest') ? Response.json(answer) : new Response(FILE));
  const { updater, done } = setup({ fetch });
  assert.equal((await updater.check()).latest, '0.12.1'); // what the top bar shows
  answer = release('0.12.2', ['eUnite-Inbox-Setup-0.12.2.exe']); // released a minute later
  assert.equal((await updater.install()).version, '0.12.2');
  done();
});

test('nothing is offered: same version, no file for this PC, nothing released; offline is an error', async () => {
  for (const [answer, why] of [[release('0.11.0', ['eUnite-Inbox-Setup-0.11.0.exe']), 'same version'],
    [release('0.12.0', ['eUnite-Inbox-0.12.0-arm64-mac.zip']), 'Mac only'], [null, 'no release yet']]) {
    const { updater, done } = setup({ fetch: github(answer).fetch });
    assert.equal((await updater.check()).newer, false, why);
    await assert.rejects(updater.install(), /You already have the newest version/);
    done();
  }
  const { updater, done } = setup({ fetch: github('offline').fetch });
  await assert.rejects(updater.check(), /The update server is not reachable/);
  done();
});

test('Windows: download, check the sha256, then run the installer silently and quit', async () => {
  const { fetch } = github(release('0.12.0', ['eUnite-Inbox-Setup-0.12.0.exe']));
  const { dir, updater, spawned, quits, done } = setup({ fetch });
  const ready = await updater.install();
  const file = path.join(dir, 'update', 'eUnite-Inbox-Setup-0.12.0.exe');
  assert.deepEqual(readFileSync(file), FILE);
  assert.equal(ready.version, '0.12.0');
  assert.equal(spawned.length, 0, 'nothing runs before restart()');
  ready.restart();
  assert.deepEqual(spawned[0].slice(0, 2), [file, ['--updated', '/S', '--force-run']]);
  assert.equal(spawned[0][2].detached, true);
  assert.equal(quits(), 1);
  done();
});

test('a damaged or unchecked download is removed and nothing is installed', async () => {
  for (const [options, body] of [[{ digest: sha(Buffer.from('other')) }, FILE], [{}, Buffer.from('the new installeR!')], [{ digest: null }, FILE]]) {
    const { fetch } = github(release('0.12.0', ['eUnite-Inbox-Setup-0.12.0.exe'], options), body);
    const { dir, updater, spawned, done } = setup({ fetch });
    await assert.rejects(updater.install(), /The download was damaged/);
    assert.equal(existsSync(path.join(dir, 'update', 'eUnite-Inbox-Setup-0.12.0.exe')), false);
    assert.equal(spawned.length, 0);
    done();
  }
});

test('Mac: the app is swapped by a script after quitting; a read-only app folder is refused before downloading', async () => {
  const { fetch, calls } = github(release('0.12.0', ['eUnite-Inbox-0.12.0-arm64-mac.zip']));
  const base = mkdtempSync(path.join(tmpdir(), 'updater-mac-'));
  const bundle = path.join(base, 'Applications', 'eUnite Inbox.app');
  mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true });
  const execPath = path.join(bundle, 'Contents', 'MacOS', 'eUnite Inbox');
  const opened = [];
  const { dir, updater, spawned, done } = setup({ fetch, platform: 'darwin', arch: 'arm64', execPath, pid: 4242, openPage: (url) => opened.push(url) });
  const ready = await updater.install();
  ready.restart();
  const script = path.join(dir, 'update', 'swap.sh');
  assert.ok(readFileSync(script, 'utf8').includes('ditto -x -k'));
  assert.deepEqual(spawned[0].slice(0, 2), ['/bin/sh', [script, '4242', path.join(dir, 'update', 'eUnite-Inbox-0.12.0-arm64-mac.zip'), bundle]]);

  chmodSync(path.dirname(bundle), 0o555);
  const downloads = calls.download;
  const locked = setup({ fetch, platform: 'darwin', arch: 'arm64', execPath, openPage: (url) => opened.push(url) });
  await assert.rejects(locked.updater.install(), /This Mac does not let eUnite Inbox replace itself/);
  assert.equal(calls.download, downloads, 'nothing downloaded');
  assert.deepEqual(opened, ['https://github.com/crnds/eunite-inbox/releases/tag/v0.12.0'], 'the release page opens instead');
  const translocated = setup({ fetch, platform: 'darwin', arch: 'arm64', execPath: '/private/var/folders/x/AppTranslocation/1/d/eUnite Inbox.app/Contents/MacOS/eUnite Inbox' });
  await assert.rejects(translocated.updater.install(), /replace itself/);
  chmodSync(path.dirname(bundle), 0o755);
  rmSync(base, { recursive: true, force: true });
  locked.done(); translocated.done(); done();
});

test('under `electron .` nothing is installed, unless a test asks for a dry run', async () => {
  const { fetch } = github(release('0.12.0', ['eUnite-Inbox-Setup-0.12.0.exe']));
  const dev = setup({ fetch, packaged: false });
  await assert.rejects(dev.updater.install(), /Updates work only in the installed app/);
  dev.done();
  const dry = setup({ fetch, packaged: false, dry: true });
  (await dry.updater.install()).restart();
  assert.equal(dry.spawned.length, 0);
  assert.equal(dry.quits(), 1);
  dry.done();
});

/** A download that arrives when the test says so. */
function slowly(answer) {
  const calls = { download: 0 };
  let body;
  const fetch = async (url) => {
    if (url.includes('/releases/latest')) return Response.json(answer);
    calls.download += 1;
    return new Response(new ReadableStream({ start(controller) { body = controller; } }));
  };
  const until = async (ready) => { for (let i = 0; i < 200 && !ready(); i += 1) await new Promise((r) => setTimeout(r, 5)); assert.ok(ready(), 'in time'); };
  return { fetch, calls, until, send: async (bytes) => { await until(() => body); body.enqueue(bytes); }, end: () => body.close(), fail: () => body.error(new Error('cut')) };
}
const TEN = Buffer.from('0123456789');
const tenBytes = () => release('0.12.0', ['eUnite-Inbox-Setup-0.12.0.exe'], { digest: sha(TEN), size: 10 });

test('progress() is the share of the file that has arrived, in whole percent', async () => {
  const slow = slowly(tenBytes());
  const { updater, done } = setup({ fetch: slow.fetch });
  assert.equal(updater.progress(), null, 'nothing is being downloaded');
  const installing = updater.install();
  assert.equal(updater.progress(), 0, 'from the click on');
  await slow.send(TEN.subarray(0, 5));
  await slow.until(() => updater.progress() === 50);
  await slow.send(TEN.subarray(5));
  slow.end();
  await installing;
  assert.equal(updater.progress(), 100);
  done();
});

test('progress() is null again after a stopped or a damaged download, and the update can be started again', async () => {
  const slow = slowly(tenBytes());
  const { updater, done } = setup({ fetch: slow.fetch });
  const stopped = updater.install();
  await slow.send(TEN.subarray(0, 5));
  await slow.until(() => updater.progress() === 50);
  slow.fail();
  await assert.rejects(stopped, /The download stopped/);
  assert.equal(updater.progress(), null);
  done();
  const damaged = setup({ fetch: github(tenBytes(), Buffer.from('012345678X, and more than was promised')).fetch });
  await assert.rejects(damaged.updater.install(), /The download was damaged/);
  assert.equal(damaged.updater.progress(), null);
  await assert.rejects(damaged.updater.install(), /The download was damaged/, 'a new try, not the old answer');
  damaged.done();
});

test('a second click joins the running update: one download, one restart', async () => {
  const slow = slowly(tenBytes());
  const { updater, spawned, quits, done } = setup({ fetch: slow.fetch });
  const both = [updater.install(), updater.install()];
  await slow.send(TEN);
  slow.end();
  const [one, two] = await Promise.all(both);
  one.restart();
  two.restart();
  assert.deepEqual([slow.calls.download, spawned.length, quits()], [1, 1, 1]);
  done();
});
