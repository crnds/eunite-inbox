// Checks Schedule send on the real mail server: node test/tools/schedule-check.js
// Sends only to the address you sign in with. The password is typed hidden, used once and never saved.
// 1. schedules a mail, then moves it to 3 minutes from now: it must arrive although this script has ended.
// 2. schedules a second mail and cancels it: it must not arrive.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { loadConfig } from '../../src/config.js';
import { buildMail } from '../../src/mail/send.js';
import { Zimbra } from '../../src/mail/zimbra.js';

if (!process.stdin.isTTY) { console.error('Run this in a Terminal window, so the password can be typed hidden.'); process.exit(1); }
const settings = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../desktop/settings.json'), 'utf8'));
delete settings.DEFAULT_GROUPS;
const config = loadConfig({ ...Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, String(value)])), PUBLIC_URL: 'http://127.0.0.1:1' });

let hidden = false;
const output = new Writable({ write(chunk, _encoding, done) { if (!hidden) process.stdout.write(chunk); done(); } });
const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
// readline clears the line before it writes its own prompt, so the question must be that prompt; typed keys are hidden after it.
const ask = (question, hide) => new Promise((resolve) => {
  rl.question(question, (answer) => { hidden = false; if (hide) process.stdout.write('\n'); resolve(answer); });
  hidden = hide;
});
const address = (await ask('Your email address: ', false)).trim().toLowerCase();
const password = await ask('Password (not shown): ', true);
rl.close();

const MINUTE = 60_000;
const clock = (time) => new Date(time).toLocaleTimeString();
const zimbra = Zimbra.for(config, address, () => password);
const mail = async (subject, body) => (await buildMail({ address, senderName: '' }, { mode: 'new', to: address, subject, text: body, files: [{ name: 'check.txt', type: 'text/plain', content: Buffer.from('An attachment.') }] }, null)).copy;
try {
  console.log(`\nSigning in at ${config.zimbraUrl}…`);
  const first = await zimbra.schedule(await mail('Schedule check 1: this should arrive', 'Sent by the mail server itself, after the script ended.'), Date.now() + 60 * MINUTE);
  console.log('1. Scheduled a mail for an hour from now.');
  const due = Date.now() + 3 * MINUTE;
  const moved = await zimbra.reschedule(first.id, due);
  console.log(`   Moved it to ${clock(due)}${moved.id === first.id ? '' : ' (PROBLEM: it has a new id, so there may be two)'}.`);
  const second = await zimbra.schedule(await mail('Schedule check 2: this must NOT arrive', 'If you read this in your inbox, cancelling does not work.'), due);
  await zimbra.cancel(second.id);
  console.log('2. Scheduled a second mail and cancelled it.');
  const list = await zimbra.list();
  const mine = list.filter((m) => [first.id, moved.id, second.id].includes(m.id));
  const right = mine.length === 1 && mine[0].id === first.id && mine[0].at === due;
  console.log(`3. The mail server's own list: ${right ? 'correct, one mail waiting' : `NOT as expected: ${JSON.stringify(mine.map((m) => [m.id, clock(m.at)]))}`}.`);
  if (!zimbra.savesSent) console.log('   Note: "Save a copy to Sent" is off for this account, so sent mail would not show as Responded.');
  console.log(`\nThis script has ended. "Schedule check 1" should arrive at about ${clock(due)}; "Schedule check 2" should not.`);
} catch (error) {
  console.log(`\nIt did not work: ${error.message}${error.code ? ` (${error.code})` : ''}`);
  process.exitCode = 1;
}
