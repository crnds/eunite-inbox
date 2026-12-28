// npm run release: publishes the version in package.json as a GitHub Release of crnds/eunite-inbox,
// where the app's Update Version finds it. Run after `npm run dist:mac` and `npm run dist:win`, with the
// version bump committed. The repository is public: anyone can download these installers.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { CHANGELOG } from '../public/js/changelog.js';

const ROOT = path.join(import.meta.dirname, '..');
const REPOSITORY = 'crnds/eunite-inbox';
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', ...options });
const stop = (message) => { console.error(message); process.exit(1); };

const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const tag = `v${version}`;
const entry = CHANGELOG[0];
if (entry.version !== version) stop(`Write what changed in ${version} at the top of public/js/changelog.js first.`);
const notes = entry.changes.map(([english]) => `- ${english}`).join('\n');
// The names electron-builder gives them (build in package.json); desktop/updater.js looks for the zips and the exe.
const files = [
  `eUnite-Inbox-${version}-arm64.dmg`, `eUnite-Inbox-${version}-x64.dmg`,
  `eUnite-Inbox-${version}-arm64-mac.zip`, `eUnite-Inbox-${version}-x64-mac.zip`,
  `eUnite-Inbox-Setup-${version}.exe`,
].map((name) => path.join(ROOT, 'dist', name));

const missing = files.filter((file) => !existsSync(file));
if (missing.length) stop(`Build these first (npm run dist:mac, npm run dist:win):\n${missing.join('\n')}`);
if (run('git', ['status', '--porcelain']).trim()) stop('Commit the changes first: the release is made from the pushed commit.');
if (run('git', ['ls-remote', '--tags', 'origin', tag]).trim()) stop(`${tag} is already released. Bump the version in package.json.`);

run('git', ['push', 'origin', 'HEAD:main'], { stdio: 'inherit' });
const commit = run('git', ['rev-parse', 'HEAD']).trim();
run('gh', ['release', 'create', tag, ...files, '--repo', REPOSITORY, '--target', commit, '--title', `eUnite Inbox ${version}`, '--notes', notes, '--generate-notes'], { stdio: 'inherit' });
console.log(`Released ${tag}: agents see "Update to ${version}" within half an hour, or at once in Settings → Version.`);
