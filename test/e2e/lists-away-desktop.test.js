// Lists that were left and come back in a real window: what changed meanwhile, every kind of list, One line, Thai, another account.
import test, { after, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ImapFlow } from 'imapflow';
import { _electron } from 'playwright-core';
import { startMailServer, deliver, deliverMany, PASSWORD } from '../tools/greenmail.js';
import { desktopDataDir } from '../tools/desktop-dev.js';

const ANN = 'ann@team.test';
const BOB = 'bob@team.test';
const KIM = 'kim@client.test';
const MAILS = 261; // Payslip 1 (3 hours old) to 260, and one of last year
const INBOX = '#/folder/INBOX';
const FOLDER = /\/api\/folder\?/;
const SHOTS = path.join(import.meta.dirname, '../../test-results/lists-away');
const pageErrors = [];
let mail; let dir; let electronApp; let page;

const rows = () => page.locator('.rows a.row');
const subjects = () => page.locator('.rows .row-subject').allTextContents();
const atLeast = (n) => page.waitForFunction((min) => document.querySelectorAll('.rows a.row').length >= min, n);
const scrollTo = (share) => page.locator('.rows').evaluate((el, s) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * s; }, share);
/** Rows get their real height when they come near the view: a few frames later the list lies still. */
const settled = () => page.waitForTimeout(300);
const shown = (address) => page.waitForFunction((a) => document.querySelector('.rows a.row')?.getAttribute('href').startsWith(`${a}/`), address);
const go = (address) => page.evaluate((to) => { location.hash = to; }, address);
const open = async (address) => { await go(address); await shown(address); };
/** Scrolls until `n` rows are there. */
async function loadAll(n) {
  for (let i = 0; i < 8 && await rows().count() < n; i += 1) { await scrollTo(1); await page.waitForTimeout(250); }
  await atLeast(n);
}
/** The first subject in view and how far it is from the top of the list. */
const place = () => page.locator('.rows').evaluate((el) => {
  const top = el.getBoundingClientRect().top;
  const row = [...el.children].find((li) => li.getBoundingClientRect().bottom > top);
  return { subject: row.querySelector('.row-subject').textContent, offset: Math.round(row.getBoundingClientRect().top - top) };
});
const samePlace = (now, then, why) => { assert.equal(now.subject, then.subject, why); assert.ok(Math.abs(now.offset - then.offset) <= 2, `${why}: ${then.offset}px, then ${now.offset}px`); };

/** What the page does before the server answers for a list: the answers wait until `look` is done. */
async function unanswered(look) {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const lists = /\/api\/(folder|conversations)\?/;
  await page.route(lists, async (route) => { await held; await route.continue().catch(() => {}); });
  try { await look(); } finally { release(); await page.unroute(lists); }
}

/** Asks the app's server from the page, as the page itself does. */
async function call(method, route, body) {
  const answer = await page.evaluate(async ([m, r, b]) => {
    const response = await fetch(`/api/${r}`, { method: m, body: b && JSON.stringify(b), headers: b ? { 'Content-Type': 'application/json' } : {} });
    return { ok: response.ok, body: await response.json() };
  }, [method, route, body]);
  assert.ok(answer.ok, `${method} ${route}: ${JSON.stringify(answer.body)}`);
  return answer.body;
}
/** Works in Ann's inbox as another mail program would. */
async function elsewhere(work) {
  const client = new ImapFlow({ host: '127.0.0.1', port: mail.imap, secure: false, doSTARTTLS: false, auth: { user: ANN, pass: PASSWORD }, logger: false, disableAutoIdle: true });
  await client.connect();
  try { await client.mailboxOpen('INBOX'); await work(client); } finally { await client.logout(); }
}
async function signIn(email) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
async function reloadWith(settings) {
  await page.evaluate((all) => { for (const [key, value] of Object.entries(all)) localStorage.setItem(key, value); }, settings);
  await page.reload();
}

before(async () => {
  mkdirSync(SHOTS, { recursive: true });
  mail = await startMailServer({ users: [ANN, BOB, KIM], offset: 34000 });
  const payslip = (n) => [{ from: `Kim Lee <${KIM}>`, to: ANN, subject: `Payslip ${n}`, text: 'Hello' }, n * 3];
  await deliverMany(mail, ANN, 'INBOX', [[{ from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Last year', text: 'Hello' }, 24 * 400], ...Array.from({ length: MAILS - 1 }, (_, i) => payslip(MAILS - 1 - i))]);
  await deliver(mail, BOB, 'INBOX', { from: KIM, to: BOB, subject: 'Only for Bob', text: 'Hello' });
  dir = desktopDataDir(mail, `${ANN},${BOB}`);
  electronApp = await _electron.launch({ args: ['.'], env: { ...process.env, EUNITE_INBOX_DATA: dir, EUNITE_INBOX_UPDATE_FEED: 'http://127.0.0.1:9' } });
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => { w.setIgnoreMouseEvents(true); w.setFocusable(false); w.blur(); })); // as in desktop.test.js
  page = await electronApp.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await signIn(ANN);
  await rows().first().waitFor();
});
after(async () => { await electronApp?.close().catch(() => {}); mail?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }); });
afterEach(async (t) => { if (!t.passed && page) await page.screenshot({ path: path.join(SHOTS, `failed-${t.name.slice(0, 40).replace(/\W+/g, '-')}.png`) }).catch(() => {}); });

test('every row shows the time its mail came, with the date before today and the year before this one', async () => {
  await open(INBOX);
  await loadAll(MAILS);
  const { items } = await call('GET', 'folder?path=INBOX&limit=1000');
  const times = await page.locator('.rows time').allTextContents();
  assert.equal(times.length, MAILS);
  items.forEach((m, i) => {
    const came = new Date(m.receivedAt);
    const clock = [came.getHours(), came.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
    if (came.toDateString() === new Date().toDateString()) assert.equal(times[i], clock, m.subject);
    else assert.ok(times[i].startsWith(`${came.getDate()} `) && times[i].endsWith(`, ${clock}`), `${m.subject}: ${times[i]}`);
  });
  assert.match(times.at(-1), new RegExp(` ${new Date(items.at(-1).receivedAt).getFullYear()}, `));
});

test('the lists of a group, a tag and an own folder go on while scrolled, and come back at their place', async () => {
  const ids = (await call('GET', 'conversations?category=all&limit=1000')).items.map((c) => c.id);
  const group = await call('POST', 'groups', { name: 'Clients', members: ['client.test'] });
  const tag = await call('POST', 'tags', { name: 'Pay', color: (await call('GET', 'tags')).colors[0] });
  const folder = await call('POST', 'user-folders', { name: 'Kept' });
  await call('PUT', 'conversations/folder', { ids, folder: folder.id });
  for (const id of ids) await call('PUT', `conversations/${id}/tags`, { tags: [tag.id] });
  const places = new Map();
  for (const address of [`#/group/${group.id}`, `#/tag/${tag.id}`, `#/my-folder/${folder.id}`]) {
    await open(address);
    await loadAll(ids.length);
    await scrollTo(0.6);
    await settled();
    places.set(address, await place());
  }
  for (const [address, before] of places) {
    await open(address);
    assert.equal(await rows().count(), ids.length, address);
    await page.waitForTimeout(700); // the answer of the server too
    samePlace(await place(), before, address);
  }
});

test('a mail deleted or read in another mail program meanwhile is right when the agent comes back', async () => {
  await open(INBOX);
  await loadAll(MAILS);
  await open('#/all');
  await elsewhere(async (client) => {
    const uids = await client.search({ all: true }, { uid: true });
    await client.messageFlagsAdd(String(uids.at(-1)), ['\\Seen'], { uid: true }); // Payslip 1
    await client.messageDelete(String(uids.at(-2)), { uid: true });               // Payslip 2
  });
  await open(INBOX);
  await page.waitForFunction((n) => document.querySelectorAll('.rows a.row').length === n, MAILS - 1);
  assert.deepEqual((await subjects()).slice(0, 2), ['Payslip 1', 'Payslip 3']);
  await page.locator('.rows li:first-child a.row:not(.unread)').waitFor();
  assert.equal(await page.locator('.more-row').count(), 0);
});

test('a list left while more of it was loading goes on when the agent comes back', async () => {
  await page.reload(); // nothing is kept
  await open('#/all');
  await open(INBOX);
  assert.equal(await rows().count(), 100);
  await page.route(FOLDER, async (route) => { await new Promise((r) => setTimeout(r, 700)); await route.continue().catch(() => {}); });
  try {
    const asked = page.waitForRequest(FOLDER);
    await scrollTo(1);
    await asked;
    await open('#/all');
    await page.waitForTimeout(1000); // the late answer is not for this list
    assert.equal(await page.locator('.rows a.folder-row').count(), 0);
    await open(INBOX);
    await loadAll(MAILS - 1);
  } finally { await page.unroute(FOLDER); }
  assert.equal(new Set(await subjects()).size, MAILS - 1, 'each mail once');
});

test('the Unread filter ends with the visit; a mail opened far down leaves the list where it is', async () => {
  const unread = page.getByRole('button', { name: 'Unread', exact: true });
  await open('#/all');
  await call('POST', 'conversations/read', { ids: [Number(await page.locator('.rows li').first().getAttribute('data-id'))], seen: true }); // Payslip 1
  await page.locator('.rows li:first-child a.row:not(.unread)').waitFor();
  await open(INBOX); // All mail is kept without the filter
  await open('#/all');
  await unread.click();
  await page.waitForFunction(() => document.querySelector('.rows .row-subject')?.textContent === 'Payslip 3'); // 2 is deleted
  await open(INBOX);
  await unanswered(async () => {
    await open('#/all');
    assert.equal((await subjects())[0], 'Payslip 1', 'the list kept is the one without the filter: this mail is read');
  });
  assert.equal(await unread.getAttribute('aria-pressed'), 'false');
  await loadAll(200);
  await scrollTo(0.5);
  await settled();
  const [before, count] = [await place(), await rows().count()];
  await go(await page.locator('.rows li', { has: page.getByText(before.subject, { exact: true }) }).locator('a.row').getAttribute('href'));
  await page.locator('.turn-head').first().waitFor();
  await page.waitForTimeout(700); // it is marked read, and the list hears of it
  assert.ok(await rows().count() >= count);
  samePlace(await place(), before, 'after opening a mail');
});

test('several lists opened quickly one after another end on the last one', async () => {
  for (const address of ['#/all', INBOX, '#/search/payslip', '#/all', INBOX]) await go(address);
  await shown(INBOX);
  await page.waitForTimeout(700); // late answers of the others
  assert.equal(await page.locator('.rows a.row:not(.folder-row)').count(), 0);
  assert.ok(await rows().count() >= 100);
});

test('One line keeps the place too; in Thai older mail shows date, Buddhist year and time', async () => {
  await reloadWith({ 'eunite-inbox-layout': 'one' });
  await shown(INBOX);
  await loadAll(MAILS - 1);
  await scrollTo(0.5);
  await settled();
  const before = await place();
  await open('#/all');
  await open(INBOX);
  await page.waitForTimeout(700);
  samePlace(await place(), before, 'One line');
  await reloadWith({ 'eunite-inbox-layout': 'two', 'eunite-inbox-lang': 'th' });
  await shown(INBOX);
  await loadAll(MAILS - 1);
  assert.match(await rows().last().locator('time').textContent(), new RegExp(`${new Date(Date.now() - 400 * 24 * 3600_000).getFullYear() + 543}.*\\d\\d:\\d\\d$`));
  await reloadWith({ 'eunite-inbox-lang': 'en' });
  await shown(INBOX);
});

test('another account sees nothing of the lists that were kept', async () => {
  await open('#/all'); // the Inbox is kept now
  await page.getByRole('button', { name: /^Account/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(BOB);
  await page.locator('nav').first().waitFor();
  await page.locator('.rows', { hasText: 'Only for Bob' }).waitFor();
  assert.deepEqual(await subjects(), ['Only for Bob']);
  await unanswered(async () => {
    await go(INBOX);
    await page.locator('.rows .waiting-row').waitFor();
    assert.equal(await rows().count(), 0);
  });
  await shown(INBOX);
  assert.deepEqual(await subjects(), ['Only for Bob']);
});

test('no errors in the page during all this', () => assert.deepEqual(pageErrors, []));
