// Long lists in a real window: they go on by themselves while scrolling, and a list that was loaded stays loaded.
import test, { after, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { startMailServer, deliver, deliverMany, PASSWORD } from '../tools/greenmail.js';
import { desktopDataDir } from '../tools/desktop-dev.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
const MAILS = 260;
const FOLDER = /\/api\/folder\?/;
const SHOTS = path.join(import.meta.dirname, '../../test-results/lists');
let mail; let dir; let electronApp; let page;

const rows = () => page.locator('.rows a.row');
const open = (address) => page.evaluate((to) => { location.hash = to; }, address);
const scrollTo = (share) => page.locator('.rows').evaluate((el, s) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * s; }, share);
const atLeast = (n) => page.waitForFunction((min) => document.querySelectorAll('.rows a.row').length >= min, n);
/** The first subject in view and how far it is from the top of the list. */
const place = () => page.locator('.rows').evaluate((el) => {
  const top = el.getBoundingClientRect().top;
  const row = [...el.children].find((li) => li.getBoundingClientRect().bottom > top);
  return { subject: row.querySelector('.row-subject').textContent, offset: Math.round(row.getBoundingClientRect().top - top) };
});

const samePlace = (now, then, why) => { assert.equal(now.subject, then.subject, why); assert.ok(Math.abs(now.offset - then.offset) <= 2, `${why}: ${then.offset}px, then ${now.offset}px`); };
/** Rows get their real height when they come near the view: a few frames later the list lies still. */
const settled = () => page.waitForTimeout(200);

before(async () => {
  mkdirSync(SHOTS, { recursive: true });
  mail = await startMailServer({ users: [ANN, KIM], offset: 32000 });
  await deliverMany(mail, ANN, 'INBOX', Array.from({ length: MAILS }, (_, i) => [{ from: `Kim Lee <${KIM}>`, to: ANN, subject: `Payslip ${MAILS - i}`, text: 'Hello' }, MAILS - i])); // Payslip 1 is an hour old, 260 the oldest
  dir = desktopDataDir(mail, ANN);
  electronApp = await _electron.launch({ args: ['.'], env: { ...process.env, EUNITE_INBOX_DATA: dir, EUNITE_INBOX_UPDATE_FEED: 'http://127.0.0.1:9' } });
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => { w.setIgnoreMouseEvents(true); w.setFocusable(false); w.blur(); })); // as in desktop.test.js
  page = await electronApp.firstWindow();
  page.setDefaultTimeout(10_000);
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await rows().first().waitFor();
});
after(async () => { await electronApp?.close().catch(() => {}); mail?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }); });
afterEach(async (t) => { if (!t.passed && page) await page.screenshot({ path: path.join(SHOTS, `failed-${t.name.slice(0, 40).replace(/\W+/g, '-')}.png`) }).catch(() => {}); });

test('the Inbox goes on while it is scrolled, to its end; older mail shows its date and time', async () => {
  await open('#/folder/INBOX');
  await page.locator('.rows a.folder-row').first().waitFor();
  assert.equal(await rows().count(), 100);
  assert.equal(await page.getByRole('button', { name: /Show more/ }).count(), 0);
  await scrollTo(1);
  await atLeast(200);
  await scrollTo(1);
  await atLeast(MAILS);
  await page.locator('.more-row').waitFor({ state: 'detached' });
  assert.deepEqual(await page.locator('.rows .row-subject').allTextContents(), Array.from({ length: MAILS }, (_, i) => `Payslip ${i + 1}`), 'each mail once, newest first');
  assert.match(await rows().last().locator('time').textContent(), /^\d{1,2} \w{3,4}( \d{4})?, \d\d:\d\d$/);
});

test('coming back to a list shows all that was loaded, at the same place, before the server answers', async () => {
  await scrollTo(0.7);
  await settled();
  const before = await place();
  await open('#/all');
  await page.locator('.rows a.row:not(.folder-row)').first().waitFor();
  assert.equal(await page.locator('.rows').evaluate((el) => el.scrollTop), 0, 'a list opened for the first time starts at its top');
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(FOLDER, async (route) => { await held; await route.continue().catch(() => {}); });
  try {
    await open('#/folder/INBOX');
    await page.locator('.rows a.folder-row').first().waitFor({ state: 'attached', timeout: 1000 });
    assert.equal(await rows().count(), MAILS);
    await settled();
    samePlace(await place(), before, 'back at the same place');
    const answered = page.waitForResponse(FOLDER);
    release();
    await answered;
    await page.waitForTimeout(800);
    samePlace(await place(), before, 'the answer changes nothing the agent looks at');
  } finally { release(); await page.unroute(FOLDER); }
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Payslip 0', text: 'Hello' });
  await atLeast(MAILS + 1);
  await settled();
  samePlace(await place(), before, 'nor does a new mail at the top');
});

test('the other lists go on in the same way, and search results too', async () => {
  for (const address of ['#/all', '#/search/payslip']) {
    await open(address);
    await page.waitForFunction((a) => document.querySelector('.rows a.row')?.getAttribute('href').startsWith(`${a}/`), address);
    for (const n of [200, MAILS + 1]) { await scrollTo(1); await atLeast(n); }
    assert.equal(new Set(await rows().evaluateAll((all) => all.map((a) => a.getAttribute('href')))).size, MAILS + 1, address);
  }
});

test('when more cannot be loaded, the list stays and says so; Try again goes on', async () => {
  await page.reload(); // nothing is kept
  await open('#/folder/Sent');
  await open('#/folder/INBOX');
  await page.locator('.rows a.folder-row').first().waitFor();
  let asked = 0;
  await page.route(FOLDER, (route) => { asked += 1; return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"The mail server is not reachable right now. Trying to reconnect."}' }); });
  await scrollTo(1);
  const problem = page.locator('.more-row.problem');
  await problem.getByText('The mail server is not reachable right now.').waitFor();
  await page.waitForTimeout(500);
  assert.equal(asked, 1, 'not asked over and over');
  assert.equal(await rows().count(), 100);
  await page.unroute(FOLDER);
  await problem.getByRole('button', { name: 'Try again' }).click();
  await atLeast(200);
  assert.equal(await problem.count(), 0);
});
