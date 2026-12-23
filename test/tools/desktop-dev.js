// The desktop app against a throwaway mail server with sample mail. Nothing leaves this machine.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { PASSWORD } from './greenmail.js';
import { startSampleMail } from './sample.js';

/** A data folder whose settings.json points the desktop app at a local test mail server. */
export function desktopDataDir(mail, allowed, more = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'eunite-inbox-'));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    IMAP_HOST: '127.0.0.1', IMAP_PORT: mail.imap, IMAP_SECURITY: 'none',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: mail.smtp, SMTP_SECURITY: 'none',
    ALLOWED_USERS: allowed, TEAM_DOMAINS: 'team.test', POLL_SECONDS: 600, ZIMBRA_URL: '', ...more,
  }));
  return dir;
}

if (import.meta.filename === process.argv[1]) {
  const { mail, ANN } = await startSampleMail();
  const dir = desktopDataDir(mail, '*@team.test');
  console.log(`\neUnite Inbox desktop demo\nSign in as ${ANN} or bob@team.test, password ${PASSWORD}\n`);
  const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, EUNITE_INBOX_DATA: dir } });
  const stop = () => { mail.stop(); rmSync(dir, { recursive: true, force: true }); process.exit(0); };
  child.on('exit', stop);
  process.once('SIGINT', () => child.kill());
}
