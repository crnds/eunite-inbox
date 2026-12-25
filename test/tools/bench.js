// Timings with made-up mail, in memory: `node test/tools/bench.js [mails] [groups]`. Takes a few seconds; no mail server, no files.
import { openDatabase } from '../../src/db.js';
import { listConversations, searchConversations } from '../../src/mail/view.js';
import { frameDocument, listAttachments } from '../../src/mail/render.js';

const [MAILS = 20_000, GROUPS = 40] = process.argv.slice(2).map(Number);
const SELF = 'ann@team.test';
const DAY = 86_400_000;
const now = Date.now();
const config = { teamDomains: ['team.test'], autoDoneDays: 14 };

function measure(name, rounds, work) {
  const times = [];
  for (let i = 0; i < rounds; i += 1) { const start = performance.now(); work(i); times.push(performance.now() - start); }
  times.sort((a, b) => a - b);
  console.log(`${name.padEnd(42)} ${times[rounds >> 1].toFixed(1).padStart(7)} ms   worst ${times.at(-1).toFixed(1)} ms`);
}

const db = openDatabase(':memory:');
const account = db.account(SELF, now - 30 * DAY);
const mailbox = { address: SELF, account };
for (let g = 0; g < GROUPS; g += 1) db.createGroup(account.id, `Client ${g}`, g % 4 ? [`@c${g}.test`, `@d${g}.test`] : [], undefined, 'gray', g % 4 ? [] : ['invoice', 'pay stub', `subject ${g}`, 'ใบแจ้งหนี้']); // every fourth by keywords

// Conversations of three mails: the client, the agent, the client again.
const mail = (i) => {
  const conversation = Math.floor(i / 3);
  const mine = i % 3 === 1;
  const client = `kim${conversation % 500}@c${conversation % 200}.test`;
  return {
    folder: mine ? 'Sent' : 'INBOX', uid: i + 1, messageId: `<${i}>`, links: i % 3 ? [`<${conversation * 3}>`] : [], mine, fromName: mine ? 'Ann' : 'Kim',
    from: mine ? SELF : client, replyTo: [], recipients: [{ name: '', address: mine ? client : SELF }], subject: `${i % 3 ? 'Re: ' : ''}Subject ${conversation}`,
    receivedAt: now - (MAILS - i) * (365 * DAY / MAILS), auto: 0, seen: i % 7 !== 0, hasAttachments: i % 5 === 0,
  };
};
for (let at = 0; at < MAILS; at += 500) {
  db.applySync(account.id, SELF, { folders: [], added: Array.from({ length: Math.min(500, MAILS - at) }, (_, i) => mail(at + i)), removed: [], seen: [] });
}

console.log(`${MAILS} mails, ${GROUPS} groups\n`);
const list = (category) => listConversations(config, db, mailbox, category, 100);
measure('first list', 1, () => list('new'));
measure('list: New', 25, () => list('new'));
measure('list: All mail', 25, () => list('all'));
const { id, lastId } = list('all').items[0];
measure('list after one conversation changed', 25, (i) => { db.move(account.id, id, i % 2 ? 'done' : 'other', lastId, Date.now()); list('all'); });
for (const query of ['kim', 'subject 12', 'from:kim12 is:unread', 'date:2020-01-01..2030-12-31']) {
  measure(`search: ${query}`, 5, () => searchConversations(config, db, mailbox, query, 200));
}

const cell = '<td style="padding:4px;color:#333"><p>Hello <b>there</b> <a href="https://a.test/x">link</a> <img src="https://a.test/i.png"></p></td>';
for (const rows of [20, 200, 1500]) {
  const html = `<table>${`<tr>${cell.repeat(4)}</tr>`.repeat(rows)}</table>`;
  // What opening one mail asks for: its attachments and whether pictures were held back (/api/mail), then its text (/api/mail/body).
  measure(`open a mail of ${Math.round(html.length / 1024)} KB`, 7, () => {
    const parsed = { html, attachments: [] };
    listAttachments(parsed); frameDocument(parsed); frameDocument(parsed);
  });
}
db.close();
