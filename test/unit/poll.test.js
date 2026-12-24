import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db.js';
import { Mailbox } from '../../src/mail/sync.js';

const ANN = 'ann@team.test';

test('the regular check follows the interval chosen in Settings, at once, and the choice is kept', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const db = openDatabase(':memory:');
  const mailbox = new Mailbox({ config: { pollSeconds: 60, imap: {} }, db, address: ANN, password: 'x', log: { warn() {}, info() {} } });
  mailbox.account = db.account(ANN, 0);
  let checks = 0;
  mailbox.sync = async () => { checks += 1; };
  assert.equal(mailbox.pollSeconds, 60, 'every minute until the agent chooses');

  mailbox.setPollSeconds(300);
  t.mock.timers.tick(299_000);
  assert.equal(checks, 0);
  t.mock.timers.tick(1000);
  assert.equal(checks, 1);
  t.mock.timers.tick(300_000);
  assert.equal(checks, 2, 'and again');

  mailbox.setPollSeconds(60);
  for (let i = 0; i < 5; i += 1) t.mock.timers.tick(60_000);
  assert.equal(checks, 7, 'the old interval no longer runs beside the new one');
  assert.equal(db.account(ANN, 0).poll_seconds, 60);
  mailbox.close();
  db.close();
});
