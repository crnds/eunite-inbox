// The window stays calm and quick: Settings opens at once, the list survives errors, new mail and a drag, and little is asked for.
import test, { after, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { startMailServer, deliver, PASSWORD, cuttable } from '../tools/greenmail.js';
import { desktopDataDir } from '../tools/desktop-dev.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
const SHOTS = path.join(import.meta.dirname, '../../test-results/calm');
let mail; let dir; let electronApp; let page; let github; let asked = []; let line;

const arrive = (subject, more = {}) => deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject, text: `Text of ${subject}`, ...more });
const row = (subject) => page.locator('.rows a.row', { hasText: subject });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  mkdirSync(SHOTS, { recursive: true });
  mail = await startMailServer({ users: [ANN, KIM], offset: 30000 });
  for (const [subject, hoursAgo] of [['First question', 5], ['Second question', 4], ['Third question', 3]]) {
    await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject, text: `Text of ${subject}` }, { hoursAgo });
  }
  // A GitHub that takes the question and never answers.
  github = createServer(() => {});
  await new Promise((resolve) => github.listen(0, '127.0.0.1', resolve));
  line = await cuttable(mail);
  dir = desktopDataDir({ ...mail, imap: line.imap }, ANN);
  electronApp = await _electron.launch({ args: ['.'], env: { ...process.env, EUNITE_INBOX_DATA: dir, EUNITE_INBOX_UPDATE_FEED: `http://127.0.0.1:${github.address().port}` } });
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => { w.setIgnoreMouseEvents(true); w.setFocusable(false); w.blur(); })); // as in desktop.test.js
  page = await electronApp.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on('request', (r) => { const { pathname, search } = new URL(r.url()); if (pathname.startsWith('/api/')) asked.push(`${r.method()} ${pathname}${search}`); });
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await row('Third question').waitFor();
  await pause(1000);
});
after(async () => { await electronApp?.close().catch(() => {}); github?.closeAllConnections(); github?.close(); line?.stop(); mail?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }); });
afterEach(async (t) => { if (!t.passed && page) await page.screenshot({ path: path.join(SHOTS, `failed-${t.name.slice(0, 40).replace(/\W+/g, '-')}.png`) }).catch(() => {}); });

test('Settings opens at once while GitHub does not answer; each part fills in by itself', async () => {
  const dialog = page.locator('dialog.settings[open]');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await dialog.waitFor({ timeout: 1000 });
  await dialog.getByRole('tab', { name: 'Account and data' }).click();
  await dialog.getByText(/mails are in the app/).first().waitFor();
  await dialog.getByRole('tab', { name: 'Version' }).click();
  await dialog.getByText('Checking for a new version…').waitFor();
  await dialog.getByText(/^eUnite Inbox \d/).waitFor();
  await dialog.getByRole('tab', { name: 'Writing' }).click();
  await dialog.getByLabel('Signature', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('Save before the signature has loaded leaves the stored signature alone', async () => {
  await page.evaluate(() => fetch('/api/signature', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: 'Ann, Support' }) }));
  await page.reload();
  await row('Third question').waitFor();
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/api/signature', async (route) => { await held; await route.continue().catch(() => {}); });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('dialog.settings[open]').getByRole('button', { name: 'Save' }).click();
  await page.locator('dialog.settings[open]').waitFor({ state: 'detached' });
  release();
  await page.unroute('**/api/signature');
  assert.equal(await page.evaluate(async () => (await (await fetch('/api/signature')).json()).html), 'Ann, Support');
});

test('a refresh that fails in the background keeps the list; the next one brings it up to date', async () => {
  await page.route('**/api/conversations?**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Something went wrong on the server. Try again."}' }));
  try {
    const failed = page.waitForResponse((r) => r.url().includes('/api/conversations?') && r.status() === 500);
    await arrive('Arrived during trouble');
    await failed;
    await pause(300);
    assert.equal(await row('Third question').count(), 1, 'the list is still there');
  } finally { await page.unroute('**/api/conversations?**'); }
  await arrive('Arrived after');
  await row('Arrived after').waitFor();
  await row('Arrived during trouble').waitFor();
});

test('ticks stay on their own rows when a search says where it looks', async () => {
  await page.evaluate(() => { location.hash = `#/search/${encodeURIComponent('in:new question')}`; });
  await page.locator('.search-scope').waitFor();
  await row('Second question').waitFor();
  const picked = () => page.locator('.rows li:has(.pick:checked) .row-subject').allTextContents();
  await page.getByRole('checkbox', { name: 'Select Second question' }).click();
  assert.deepEqual(await picked(), ['Second question']);
  assert.deepEqual(await page.locator('.rows li.is-picked .row-subject').allTextContents(), ['Second question']);
  await page.evaluate(() => { location.hash = '#/new'; });
  await row('Third question').waitFor();
  assert.deepEqual(await picked(), [], 'another list starts with nothing ticked');
});

test('new mail arrives while a row is dragged: the row stays, the drag ends cleanly', async () => {
  await row('Second question').evaluate((a) => { window.kept = a; });
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await row('Second question').dispatchEvent('dragstart', { dataTransfer });
  await arrive('Arrived during the drag');
  await row('Arrived during the drag').waitFor();
  assert.equal(await page.evaluate(() => window.kept.isConnected), true, 'the same element is still in the list');
  await page.evaluate((transfer) => window.kept.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer })), dataTransfer);
  assert.equal(await page.locator('.shell.dragging, .row.is-dragged').count(), 0);
});

test('opening an unread mail marks it read in the list, without asking for everything again', async () => {
  await page.locator('.rows a.row.unread', { hasText: 'First question' }).waitFor();
  asked = [];
  await row('First question').click();
  await page.frameLocator('.thread iframe').first().getByText('Text of First question').waitFor();
  await page.locator('.rows a.row:not(.unread)', { hasText: 'First question' }).waitFor();
  await pause(500);
  const lists = asked.filter((r) => /tags|groups|user-folders|scheduled/.test(r));
  assert.deepEqual(lists, [], `asked: ${asked.join(', ')}`);
  assert.ok(asked.length <= 7, `asked: ${asked.join(', ')}`); // the conversation, the mail, its text; then the list, what is unread and the open conversation
});

test('from one mail to the next in one step: nothing half drawn is ever painted, and a long wait says so', async () => {
  const text = (subject) => Array.from({ length: 40 }, (_, i) => `Line ${i} of ${subject}`).join('\n');
  await arrive('Long one', { text: text('Long one') });
  await arrive('Long two', { text: text('Long two') });
  await row('Long two').waitFor();
  await row('Long one').click();
  await page.frameLocator('.thread:visible iframe').getByText('Line 39 of Long one').waitFor();
  await pause(500);
  // What each painted frame of the reading pane shows: the subject, whether something still loads, and how high the mail is.
  const watch = () => page.evaluate(() => {
    window.painted = [];
    const look = () => {
      const seen = [...document.querySelectorAll('.reading > *')].filter((el) => getComputedStyle(el).visibility === 'visible').map((el) => {
        const frame = el.querySelector('iframe');
        return `${el.querySelector('h1')?.textContent ?? el.textContent}|${/Loading…/.test(el.textContent) ? 'loading' : 'whole'}|${frame && getComputedStyle(frame).visibility === 'visible' ? Math.round(frame.getBoundingClientRect().height) : 0}`;
      }).join(' + ');
      if (window.painted.at(-1) !== seen) window.painted.push(seen);
      window.watching = requestAnimationFrame(look);
    };
    look();
  });
  const painted = () => page.evaluate(() => { cancelAnimationFrame(window.watching); return window.painted; });
  const slow = (ms) => page.route('**/api/mail**', async (route) => { await pause(ms); await route.continue(); });

  await slow(80); // the mail and its text each take a moment, as from a mail server across the internet
  await watch();
  await row('Long two').click();
  await page.locator('.reading h1:visible', { hasText: 'Long two' }).waitFor();
  await pause(400);
  const steps = await painted();
  assert.equal(steps.length, 2, `painted: ${steps.join('  →  ')}`);
  assert.match(steps[0], /^Long one\|whole\|\d{3,}$/);
  assert.match(steps[1], /^Long two\|whole\|\d{3,}$/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Long two', 'the subject has the focus');
  await page.unroute('**/api/mail**');

  // A mail server that takes long: after a second the subject and "Loading…" show, then the text in one step.
  await slow(1200);
  await watch();
  await row('Long one').click();
  await page.locator('.reading > .thread[inert]').waitFor(); // the mail that is left takes no clicks
  await page.frameLocator('.thread:visible iframe').getByText('Line 39 of Long one').waitFor();
  await pause(400);
  const long = await painted();
  assert.deepEqual(long.map((s) => s.replace(/\d{3,}$/, 'high')), ['Long two|whole|high', 'Long one|loading|0', 'Long one|whole|high'], `painted: ${long.join('  →  ')}`);
  await page.unroute('**/api/mail**');
});

test('a new mail costs few requests, and rows that did not change stay the same elements', async () => {
  await page.evaluate(() => { location.hash = '#/new'; });
  await row('Third question').waitFor();
  await pause(500);
  await row('Third question').evaluate((a) => { window.kept = a; });
  asked = [];
  await arrive('One more');
  await row('One more').waitFor();
  await pause(700);
  assert.equal(await page.evaluate(() => window.kept.isConnected), true);
  assert.ok(asked.length <= 4, `asked: ${asked.join(', ')}`);
});

test('the words around a result still come when a filter is clicked before they arrive', async () => {
  let first = true;
  await page.route('**/api/search/excerpts', async (route) => { if (first) { first = false; await pause(3000); } await route.continue().catch(() => {}); });
  try {
    await page.evaluate(() => { location.hash = '#/search/text'; });
    await page.locator('.rows .row-subject', { hasText: 'First question' }).waitFor();
    await page.getByRole('button', { name: 'Newest first' }).click();
    await page.locator('.row-excerpt', { hasText: 'Text of First question' }).waitFor({ timeout: 2500 });
  } finally { await page.unroute('**/api/search/excerpts'); }
  await page.evaluate(() => { location.hash = '#/new'; });
  await row('Second question').waitFor();
});

test('after the session ended during an action, signing in again brings a list that keeps up', async () => {
  await page.route('**/api/conversations/read', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Sign in to continue."}' }));
  await page.getByRole('checkbox', { name: 'Select Second question' }).click();
  await page.locator('.tool-more').click();
  await page.getByRole('menuitem', { name: 'Mark as unread' }).or(page.getByRole('button', { name: 'Mark as unread' })).first().click();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.unroute('**/api/conversations/read');
  await page.getByLabel('Email').fill(ANN);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await row('Second question').waitFor();
  await arrive('Mail after signing in again');
  await row('Mail after signing in again').waitFor();
});

test('on a phone, Fetch, Settings and the account are at the bottom of the drawer; in a wide window in the top bar', async () => {
  const size = page.viewportSize();
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await page.setViewportSize({ width: 390, height: 700 });
  try {
    await settings.waitFor({ state: 'hidden' });
    assert.ok((await page.locator('.search input').boundingBox()).width > 220, 'the search has the room');
    await page.getByRole('button', { name: 'Show or hide the menu' }).click();
    await pause(500);
    for (const button of [page.getByRole('button', { name: 'Fetch new mail' }), settings, page.getByRole('button', { name: /^Account/ })]) {
      const box = await button.boundingBox();
      assert.ok(box.y > 620 && box.y + box.height <= 700 && box.x >= 0, `at the bottom and on the screen: ${JSON.stringify(box)}`);
    }
    await page.getByRole('button', { name: /^Account/ }).click();
    const menu = await page.locator('.popover[aria-label^="Account"]:not([data-leaving])').boundingBox();
    assert.ok(menu.y >= 0 && menu.y + menu.height <= 700, 'its menu fits');
    await page.keyboard.press('Escape');
    if (!await page.locator('.nav-open').count()) await page.getByRole('button', { name: 'Show or hide the menu' }).click();
    await settings.click();
    await page.locator('dialog.settings[open]').getByRole('button', { name: 'Cancel' }).click();
    await page.locator('dialog.settings').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.nav-open').count(), 0, 'the drawer is closed');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Show or hide the menu');
  } finally { await page.setViewportSize(size ?? { width: 1280, height: 800 }); }
  await page.locator('.topbar').getByRole('button', { name: 'Settings', exact: true }).waitFor();
});

test('Mark unread is in the ⋮ menu of an open conversation', async () => {
  await row('Second question').click();
  await page.locator('.reading h1').waitFor();
  await page.locator('.rows a.row:not(.unread)', { hasText: 'Second question' }).waitFor(); // opening it marks it read
  assert.equal(await page.locator('.thread-actions').getByRole('button', { name: /Mark (un)?read/ }).count(), 0);
  await page.locator('.thread-actions').getByRole('button', { name: 'More actions' }).click();
  await page.locator('.popover:not([data-leaving])').getByRole('button', { name: 'Mark unread' }).click();
  await page.locator('.rows a.row.unread', { hasText: 'Second question' }).waitFor();
});

test('narrower and lower windows, and a change of theme: nothing out of reach, only New and Waiting are loud', async () => {
  const size = page.viewportSize();
  const look = (locator, name) => locator.evaluate((el, n) => getComputedStyle(el)[n], name);
  const top = async (locator) => (await locator.boundingBox()).y;
  try {
    await page.setViewportSize({ width: 1000, height: 420 });
    await row('Second question').click();
    const actions = page.locator('.thread-actions');
    await actions.waitFor();
    assert.ok(Math.abs(await top(actions.getByRole('button', { name: 'More actions' })) - await top(actions.getByRole('button').first())) < 2, '⋮ is on the first line');
    const loud = page.locator('.slim .category .count.alert:not(:empty)').first();
    assert.equal(await look(loud, 'backgroundColor'), 'rgb(223, 27, 65)', 'New stays red among the icons');
    for (const quiet of await page.locator('.slim .category .count:not(:empty):not(.alert)').all()) assert.equal(await look(quiet, 'backgroundColor'), 'rgb(255, 255, 255)', 'the other counts are quiet');

    await page.locator('.search-options-button').click();
    const panel = page.locator('.search-options-popover:not([data-leaving])');
    await panel.waitFor();
    const search = await panel.getByRole('button', { name: 'Search', exact: true }).boundingBox();
    assert.ok(search.y + search.height <= 420, `Search can be reached: it ends at ${search.y + search.height}`);
    await page.keyboard.press('Escape');

    const fading = await page.evaluate(() => {
      const key = 'eunite-inbox-theme';
      const before = localStorage.getItem(key);
      localStorage.setItem(key, 'dark'); window.euniteAppearance();
      const moving = document.getAnimations().filter((a) => a.transitionProperty?.includes('color')).length;
      if (before === null) localStorage.removeItem(key); else localStorage.setItem(key, before);
      window.euniteAppearance();
      return [moving, 'switching' in document.documentElement.dataset];
    });
    assert.deepEqual(fading, [0, false], 'every colour changes at once, and fades work again after');
  } finally { await page.setViewportSize(size ?? { width: 1280, height: 800 }); }
});

test('Reply is the main button until the mail is answered; a mail has buttons of its own only among several', async () => {
  const done = page.locator('.moves').getByRole('button', { name: 'Mark done' });
  const main = (button) => button.evaluate((el) => el.classList.contains('primary'));
  const inside = page.locator('.turn-actions:visible');
  const bar = page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true });
  await arrive('Only once', { messageId: '<once@client.test>' });
  await row('Only once').click();
  await page.locator('.reading h1', { hasText: 'Only once' }).waitFor();
  await page.locator('.turn .paper iframe').waitFor();
  assert.equal(await main(done), false, 'New: Mark done is plain');
  assert.equal(await main(bar), true, 'and Reply is the main button');
  assert.equal(await inside.count(), 0, 'one mail: the bar is enough');

  await arrive('Re: Only once', { inReplyTo: '<once@client.test>', references: '<once@client.test>' });
  await page.locator('.turns > .turn').nth(1).waitFor();
  await inside.nth(1).waitFor(); // both mails are open, each with buttons of its own
  await page.locator('.thread[data-status="waiting"]').waitFor();
  assert.equal(await main(done), false, 'Waiting: still plain');

  await bar.click();
  await page.getByLabel('Message').fill('Here is the answer.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.thread[data-status="responded"]').waitFor({ timeout: 15_000 });
  assert.equal(await main(done), true, 'Responded: Mark done is the next step');
});

test('the mail server is away: a countdown to the next try, and Retry connects at once', async () => {
  const banner = page.locator('.connection');
  const retry = banner.getByRole('button', { name: 'Retry' });
  line.cut();
  await banner.getByText(/^Next try in 5\d s$/).waitFor();
  await page.screenshot({ path: path.join(SHOTS, 'offline.png') });
  await retry.click();
  await banner.getByText('Connecting…').waitFor();
  await banner.getByText(/^Next try in (60|59) s$/).waitFor(); // still away
  await line.restore();
  await arrive('Sent while away');
  await retry.click();
  await banner.waitFor({ state: 'hidden' });
  await row('Sent while away').waitFor();
});

test('the app quits at once, also while GitHub does not answer', async () => {
  await page.evaluate(() => { fetch('/api/update?check=1').catch(() => {}); });
  await pause(200);
  const started = Date.now();
  await electronApp.close();
  electronApp = null; page = null;
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});
