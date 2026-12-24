// How long opening a mail takes, idle and while older mail is still loading: `node test/tools/open-bench.js [mails] [delay ms]`.
// Uses the local test mail server behind a relay that adds a delay each way, like a mail server across the internet.
import net from 'node:net';
import { startMailServer, startApp, deliverMany, Agent } from './greenmail.js';

const [MAILS = 3000, DELAY = 20] = process.argv.slice(2).map(Number);
const ANN = 'ann@team.test';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Passes everything on, `DELAY` ms later, in order. */
function relay(port, target) {
  const pass = (from, to) => { from.on('data', (data) => setTimeout(() => to.writable && to.write(data), DELAY)); from.on('close', () => setTimeout(() => to.destroy(), DELAY)); from.on('error', () => {}); };
  const server = net.createServer((near) => { const far = net.connect(target, '127.0.0.1'); near.setNoDelay(true); far.setNoDelay(true); pass(near, far); pass(far, near); });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const mail = await startMailServer({ users: [ANN], offset: 32000 });
await deliverMany(mail, ANN, 'INBOX', Array.from({ length: MAILS }, (_, i) => [{ from: `c${i}@client.test`, to: ANN, subject: `Question ${i}`, html: `<p>${'Some text. '.repeat(100)}</p>` }, 24 * 300 - i * 0.01]));
await relay(36143, mail.imap);
const { app, url } = await startApp({ ...mail, imap: 36143 }, { port: 18132, allowed: ANN });
const ann = new Agent(url);
await ann.signIn(ANN);

async function open(items, gap = 250) {
  const times = [];
  for (const c of items) {
    const { messages } = (await ann.get(`/api/conversations/${c.id}`)).body;
    const ref = `folder=INBOX&uid=${messages[0].uid}`;
    const start = performance.now();
    await ann.get(`/api/mail?${ref}`);
    await ann.get(`/api/mail/body?${ref}`);
    times.push(performance.now() - start);
    await pause(gap);
  }
  times.sort((a, b) => a - b);
  return `middle ${times[times.length >> 1].toFixed(0)} ms, worst ${times.at(-1).toFixed(0)} ms (${times.length} mails)`;
}

const { items, loadingOlder } = await ann.list('all');
if (!loadingOlder) console.log('Older mail had already loaded: use more mails.');
console.log(`${MAILS} mails, ${DELAY} ms each way`);
console.log('while older mail loads:', await open(items.slice(0, 12)), (await ann.list('all')).loadingOlder ? '' : '(loading ended during this)');
for (let i = 0; i < 300 && (await ann.list('all')).loadingOlder; i += 1) await pause(200);
await pause(500);
console.log('one after another:     ', await open(items.slice(20, 32)));
await pause(3000);
console.log('after a quiet pause:   ', await open(items.slice(40, 45), 2000));
const rounds = [];
for (let i = 0; i < 5; i += 1) {
  const start = performance.now();
  await ann.request('POST', '/api/sync');
  rounds.push((performance.now() - start).toFixed(0));
}
console.log(`sync rounds:            ${rounds.join(', ')} ms`);
await app.close();
mail.stop();
process.exit(0);
