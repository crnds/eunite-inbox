import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Reader } from '../../src/mail/reader.js';

const MINUTE = 60_000;
/** Lets promises that are ready run. */
const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

/** A stand-in for the mail connection. `o` changes how it behaves. */
function setup(t, o = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const clients = [];
  const warned = [];
  const create = () => {
    const client = Object.assign(new EventEmitter(), {
      usable: false, closed: false, locks: [], released: 0,
      async connect() { if (o.refuse) throw new Error('Too many connections'); client.usable = true; },
      close() { client.usable = false; client.closed = true; },
      noop: () => (o.asleep ? new Promise(() => {}) : Promise.resolve()),
      async getMailboxLock(folder, options) { client.locks.push([folder, options]); return { release: () => { client.released += 1; } }; },
      async fetchOne(uid) { if (o.fail) throw new Error('Connection lost'); return uid === '404' ? false : { source: Buffer.from(`mail ${uid}`) }; },
    });
    clients.push(client);
    return client;
  };
  return { reader: new Reader({ create, warn: (e) => warned.push(e.message) }), clients, warned, tick: (ms) => t.mock.timers.tick(ms) };
}

test('the first mail comes from the first connection while this one opens; the next ones come from here, read only', async (t) => {
  const { reader, clients } = setup(t);
  assert.equal(await reader.source('INBOX', 1), null);
  await settle();
  assert.equal((await reader.source('INBOX', 2)).toString(), 'mail 2');
  assert.equal((await reader.source('Sent', 3)).toString(), 'mail 3');
  assert.equal(clients.length, 1);
  assert.deepEqual(clients[0].locks, [['INBOX', { readOnly: true }], ['INBOX', { readOnly: true }], ['Sent', { readOnly: true }]], 'the folder is open before the connection is used');
  assert.equal(clients[0].released, 3);
  assert.equal(await reader.source('INBOX', 404), null, 'a mail it does not know: the first connection is asked');
});

test('a server that refuses a second connection is not asked again for 5 minutes', async (t) => {
  const o = { refuse: true };
  const { reader, clients, warned, tick } = setup(t, o);
  for (let i = 0; i < 3; i += 1) { assert.equal(await reader.source('INBOX', 1), null); await settle(); }
  assert.equal(clients.length, 1);
  assert.deepEqual(warned, ['Too many connections']);
  o.refuse = false;
  tick(5 * MINUTE + 1);
  await reader.source('INBOX', 1);
  await settle();
  assert.ok(await reader.source('INBOX', 1));
});

test('a connection that died in its sleep is noticed within 2 seconds; one that fails is replaced', async (t) => {
  const o = {};
  const { reader, clients, tick } = setup(t, o);
  await reader.source('INBOX', 1);
  await settle();
  tick(MINUTE);
  o.asleep = true;
  const answer = reader.source('INBOX', 1);
  await settle();
  tick(2000);
  assert.equal(await answer, null);
  assert.equal(clients[0].closed, true);
  await settle();
  o.asleep = false;
  assert.ok(await reader.source('INBOX', 1));
  o.fail = true;
  assert.equal(await reader.source('INBOX', 1), null);
  assert.equal(clients[1].closed, true);
  assert.equal(clients[1].released, 3, 'the folder is let go after a failure too');
});

test('it closes after 5 minutes without a mail opened, and for good with the mailbox', async (t) => {
  const { reader, clients, tick } = setup(t);
  await reader.source('INBOX', 1);
  await settle();
  tick(4 * MINUTE);
  assert.ok(await reader.source('INBOX', 1));
  tick(4 * MINUTE);
  assert.equal(clients[0].closed, false, 'the time starts again with each mail');
  tick(MINUTE + 1);
  assert.equal(clients[0].closed, true);
  await reader.source('INBOX', 1);
  await settle();
  reader.close();
  assert.equal(clients[1].closed, true);
  await reader.source('INBOX', 1);
  assert.equal(clients.length, 2, 'nothing opens again');
});

test('a long download is left alone when another mail is opened meanwhile, and the connection does not end under it', async (t) => {
  const { reader, clients, tick } = setup(t, { asleep: true }); // it cannot answer a check while it sends a mail
  await reader.source('INBOX', 1);
  await settle();
  let arrive;
  const { fetchOne } = clients[0];
  clients[0].fetchOne = () => new Promise((resolve) => { arrive = () => resolve({ source: Buffer.from('big') }); });
  const big = reader.source('INBOX', 2);
  await settle();
  tick(6 * MINUTE);
  clients[0].fetchOne = fetchOne;
  assert.equal((await reader.source('INBOX', 3)).toString(), 'mail 3');
  arrive();
  assert.equal((await big).toString(), 'big');
  assert.equal(clients.length, 1);
  assert.equal(clients[0].closed, false);
});
