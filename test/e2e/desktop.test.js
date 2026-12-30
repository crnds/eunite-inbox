// The desktop app as agents use it: Electron window, its own server, a local test mail server.
// EUNITE_INBOX_APP=<path to the built app's program> runs the same tests against a built app.
import test, { before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { _electron } from 'playwright-core';
import { startMailServer, deliver, PASSWORD } from '../tools/greenmail.js';
import { cell, docx, link, paragraph, picture, xlsx } from '../tools/office.js';
import { desktopDataDir } from '../tools/desktop-dev.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
let mail; let dir; let electronApp; let page;

before(async () => {
  mail = await startMailServer({ users: [ANN, KIM], offset: 14000 });
  await deliver(mail, ANN, 'INBOX', {
    from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Report is blank', messageId: '<blank@client.test>',
    html: '<p>The report is blank. See <a href="https://help.client.test/page">this page</a>.</p><img alt="Chart" width="40" height="40" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==">',
  }, { hoursAgo: 3 });
  dir = desktopDataDir(mail, ANN);
  await launch();
});

/** Starts the app on this test's data folder (again, for Remember me). Updates come from nowhere unless a test says. */
async function launch(env = {}) {
  const built = process.env.EUNITE_INBOX_APP;
  electronApp = await _electron.launch({ ...(built ? { executablePath: built, args: [] } : { args: ['.'] }),
    env: { ...process.env, EUNITE_INBOX_DATA: dir, EUNITE_INBOX_UPDATE_FEED: 'http://127.0.0.1:9', ...env } });
  await electronApp.evaluate(({ app, BrowserWindow, shell }) => {
    // Record links the app hands to the default browser instead of opening them.
    globalThis.opened = [];
    shell.openExternal = async (url) => { globalThis.opened.push(url); };
    // The window is a real one: keep this computer's own mouse and keyboard out of it. One stray key makes the password wrong,
    // one stray move ends a hover. Playwright's clicks and keys go straight to the page, so they still arrive.
    const shield = (window) => { window.setIgnoreMouseEvents(true); window.setFocusable(false); window.blur(); };
    BrowserWindow.getAllWindows().forEach(shield);
    app.on('browser-window-created', (_event, window) => shield(window));
  });
  page = await electronApp.firstWindow();
}

/** Opens Settings on one of its sections (the list on the left; Settings remembers the last one, so always pick). */
async function openSettings(section, settings = 'Settings') {
  await page.getByRole('button', { name: settings, exact: true }).click();
  await page.getByRole('tab', { name: section, exact: true }).click();
}

/** Discard, and Discard again when the app asks whether to save what was written. `within`: the form's window. */
async function discard(within = page) {
  await within.getByRole('button', { name: 'Discard' }).click();
  const ask = page.locator('.ask-draft');
  if (await ask.count()) await ask.getByRole('button', { name: 'Discard' }).click();
  await ask.waitFor({ state: 'detached' });
}

/** Reads until it gives what is expected (waitForFunction takes an async function's promise for a yes, and does not wait). */
async function settles(read, expected, message) {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    if (isDeepStrictEqual(await read(), expected)) return;
  }
  assert.deepEqual(await read(), expected, message);
}

// A failed test leaves a picture of the window, its text and the app's log in test-results/, so the cause need not be guessed.
afterEach(async (t) => {
  if (t.passed || !page) return;
  const file = path.join(import.meta.dirname, '../../test-results', t.name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60));
  mkdirSync(path.dirname(file), { recursive: true });
  const quick = (work) => Promise.race([work, new Promise((r) => setTimeout(r, 3000, 'no answer from the page'))]).catch((error) => error.message);
  await quick(page.screenshot({ path: `${file}.png`, timeout: 3000 }));
  const text = await quick(page.evaluate(() => `${location.href}\n\n${document.body.innerText}`));
  const log = path.join(dir, 'logs/inbox.log');
  writeFileSync(`${file}.txt`, `${text}\n\n---- log ----\n${existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(-40).join('\n') : 'none'}`);
  t.diagnostic(`See ${file}.png and .txt`);
});

after(async () => {
  await electronApp?.close();
  mail?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('sign in, see the client’s first mail in New, reply, and it moves to Responded', async () => {
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'New', exact: true }).waitFor(); // the first category opens first
  await page.getByRole('link', { name: /Report is blank/ }).click();

  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.getByLabel('Message').fill('We are looking into it.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await page.evaluate(() => { location.hash = '#/responded'; });
  await page.getByRole('link', { name: /Report is blank/ }).waitFor();
});

test('a conversation reads newest first: only the newest mail is open, and the reply box opens on top', async () => {
  await page.getByRole('link', { name: /Report is blank/ }).click();
  const turns = page.locator('.turns > .turn');
  await turns.nth(1).waitFor();
  assert.equal(await turns.count(), 2);
  assert.match(await turns.nth(0).locator('.turn-head').textContent(), /^You/, 'our reply, the newest, is on top');
  assert.equal(await turns.nth(0).locator('.turn-head').getAttribute('aria-expanded'), 'true');
  assert.match(await turns.nth(1).locator('.turn-head').textContent(), /^Kim Lee/, 'the client’s first mail at the bottom');
  assert.equal(await turns.nth(1).locator('.turn-head').getAttribute('aria-expanded'), 'false', 'read and older: collapsed');

  await page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true }).click();
  const box = page.locator('.compose-top .composer');
  await box.waitFor();
  assert.ok((await box.boundingBox()).y < (await turns.nth(0).boundingBox()).y, 'the reply box is above the newest mail');
  assert.equal(await page.locator('.answer.offer').isVisible(), false);
  await discard();
  await page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true }).waitFor();
  assert.equal(await page.locator('.compose-top').isVisible(), false);

});

test('a link in a mail opens in the default browser, not in a new app window', async () => {
  await page.evaluate(() => { document.documentElement.dataset.text = 'normal'; }); // Playwright cannot click inside a zoomed frame (Small text zooms the mail)
  await page.getByRole('link', { name: /Report is blank/ }).click();
  const first = page.locator('.turns > .turn').last(); // the client's first mail, at the bottom
  await first.waitFor();
  if (await first.locator('.turn-head').getAttribute('aria-expanded') === 'false') await first.locator('.turn-head').click();
  const frame = first.frameLocator('iframe[title^="Mail from"]');
  await frame.getByRole('link', { name: 'this page' }).click();
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 50; i += 1) {
      if ((await electronApp.evaluate(() => globalThis.opened)).length) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('no link was opened');
  });
  assert.deepEqual(await electronApp.evaluate(() => globalThis.opened), ['https://help.client.test/page']);
  assert.equal(electronApp.windows().length, 1);
});

test('right-click a picture in a mail: a menu to save it', async () => {
  await page.evaluate(() => { document.documentElement.dataset.text = 'normal'; }); // Playwright cannot click inside a zoomed frame (Small text zooms the mail)
  const first = page.locator('.turns > .turn').last();
  const picture = first.frameLocator('iframe[title^="Mail from"]').getByRole('img', { name: 'Chart' });
  await picture.waitFor();
  await page.evaluate(() => { HTMLAnchorElement.prototype.click = function save() { globalThis.saved = [this.download, this.href.slice(0, 5)]; }; });
  await picture.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Save image' }).or(page.getByRole('button', { name: 'Save image' })).click();
  assert.deepEqual(await page.evaluate(() => globalThis.saved), ['Chart.png', 'blob:']);
  await page.keyboard.press('Escape');
});

test('a menu closes when its button is pressed again, and a closed one leaves the page', async () => {
  const account = page.locator('.topbar .avatar');
  const menu = page.locator('.popover[aria-label^="Account"]'); // not one from before that is still fading out
  await account.click();
  await menu.getByRole('button', { name: 'Sign out' }).waitFor();
  await account.click();
  await menu.waitFor({ state: 'detached' });
  await page.waitForTimeout(200); // long enough for a second menu to show, had the click opened one
  assert.equal(await menu.count(), 0);
  assert.equal(await account.getAttribute('aria-expanded'), 'false');
  await account.click(); // and it still opens
  await menu.getByRole('button', { name: 'Sign out' }).waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
});

test('make a tag, put it on a conversation, find it in the sidebar, take it off', async () => {
  await page.getByRole('button', { name: 'New tag' }).click();
  await page.getByLabel('Name').fill('VIP');
  await page.getByRole('button', { name: 'Create tag' }).click();
  const sidebarTag = page.locator('nav').getByRole('link', { name: 'VIP' });
  await sidebarTag.waitFor();

  await page.evaluate(() => { location.hash = '#/responded'; });
  await page.getByRole('link', { name: /Report is blank/ }).click();
  await page.getByRole('button', { name: 'Tags', exact: true }).click();
  await page.getByRole('checkbox', { name: 'VIP' }).check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Remove tag VIP' }).waitFor();

  await sidebarTag.click();
  await page.getByRole('heading', { name: 'VIP' }).waitFor();
  await page.getByRole('link', { name: /Report is blank/ }).click();
  await page.getByRole('button', { name: 'Remove tag VIP' }).click();
  await page.getByText('No conversation has this tag.').waitFor();
});

test('groups: the team defaults above Tags; a new group finds the client by domain; its number follows Settings', async () => {
  assert.deepEqual(await page.locator('nav h2').allTextContents(), ['Groups', 'Folders', 'Tags']);
  assert.deepEqual(await page.locator('nav .group-list .nav-label').allTextContents(), ['@crg.co.th', '@greenfoodfactory.com', '@somtamnua.com',
    'Area Responded', 'Area Waiting...', 'HRBP Responded', 'HRBP Waiting...', 'Payroll Responded', 'Payroll Waiting...'], 'from desktop/settings.json');
  // A built-in group opens like the agent's own, with its filter ticked, and can be changed.
  await page.locator('nav').getByRole('link', { name: /Payroll Waiting\.\.\./ }).click();
  await page.getByRole('heading', { name: 'Payroll Waiting... · Waiting for Respond' }).waitFor();
  await page.getByRole('button', { name: 'Options for group Payroll Waiting...' }).click();
  await page.getByRole('button', { name: 'Edit group' }).click();
  assert.equal(await page.getByRole('checkbox', { name: 'Waiting for Respond', exact: true }).isChecked(), true);
  assert.equal(await page.getByRole('checkbox', { name: 'Responded', exact: true }).isChecked(), false);
  assert.equal(await page.locator('.member-list .chip-name').count(), 6);
  await page.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByLabel('Domains and addresses').fill('Client.test');
  await page.keyboard.press('Enter'); // adds it; does not close the dialog
  assert.equal(await page.getByLabel('Name').inputValue(), '@client.test', 'named after its first member');
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByRole('heading', { name: '@client.test' }).waitFor();
  const row = page.getByRole('link', { name: /Report is blank/ });
  await row.getByText('Responded', { exact: true }).waitFor();

  const count = (n, name = '@client.test') => page.waitForFunction(([want, label]) => [...document.querySelectorAll('nav .group-list a')].find((a) => a.textContent.includes(label))?.querySelector('.count').textContent === want, [n, name]);
  await count('1');
  await openSettings('Appearance');
  await page.getByRole('combobox', { name: 'Number next to each group' }).selectOption('waiting');
  await count(''); // nothing waits for a reply: the answered conversation is not counted
  await page.getByRole('button', { name: 'Cancel' }).click();
  await count('1'); // Cancel puts it back

  await page.getByRole('button', { name: 'Options for group @client.test' }).click();
  await page.getByRole('button', { name: 'Edit group' }).click();
  await page.getByLabel('Name').fill('Client Co');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('heading', { name: 'Client Co' }).waitFor();
  await page.locator('nav').getByRole('link', { name: /Client Co/ }).waitFor();

  // The group's own filter, chosen in its dialog. The categories stay as they are.
  const filter = async (box) => {
    await page.getByRole('button', { name: 'Options for group Client Co' }).click();
    await page.getByRole('button', { name: 'Edit group' }).click();
    const group = page.getByRole('group', { name: 'Filter' });
    for (const name of ['Waiting for Respond', 'Responded']) await group.getByRole('checkbox', { name, exact: true }).setChecked(name === box);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
  };
  await filter('Responded');
  await page.getByRole('heading', { name: 'Client Co · Responded' }).waitFor();
  await row.waitFor(); // answered
  await count('1', 'Client Co');
  await filter('Waiting for Respond');
  await page.getByRole('heading', { name: 'Client Co · Waiting for Respond' }).waitFor();
  await row.waitFor({ state: 'detached' });
  await count('', 'Client Co'); // the number follows the filter
  await page.evaluate(() => { location.hash = '#/responded'; });
  await row.waitFor(); // the Responded category is not touched
  await page.locator('nav').getByRole('link', { name: /Client Co/ }).click();
  await filter(null);
  await page.getByRole('heading', { name: 'Client Co', exact: true }).waitFor();
  await row.waitFor();
});

test('a group with hundreds of addresses: pasted at once, found by typing, and Save stays in view', async () => {
  const staff = Array.from({ length: 300 }, (_, i) => `staff${String(i).padStart(3, '0')}@big.test`);
  const field = page.getByLabel('Domains and addresses');
  const rows = page.locator('.member-list .member:visible');
  await page.getByRole('button', { name: 'New group' }).click();
  await field.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, `E-mail\r\n${staff.join('\r\n')}\r\n${staff[0]}\r\n`);
  await page.getByText('Added 300 members. Not a domain or an address: E-mail').waitFor();
  await page.getByText('300 members', { exact: true }).waitFor();
  await page.getByLabel('Name').fill('Big client');
  const save = await page.getByRole('button', { name: 'Create group' }).boundingBox();
  assert.ok(save.y + save.height <= await page.evaluate(() => innerHeight), 'the button is inside the window');

  // Typing finds; Esc empties the field and leaves the dialog open; the focus goes on to the next ×.
  await field.fill('STAFF12');
  await page.getByText('10 of 300', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Remove staff123@big.test' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Remove staff124@big.test');
  assert.equal(await rows.count(), 9);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Remove staff122@big.test');
  await field.press('Escape');
  await page.getByText('299 members', { exact: true }).waitFor();

  // Half an address is told at once. A domain that may only be a search is not added by Save.
  await field.fill('john@abc');
  await field.press('Enter');
  await page.getByText('“john@abc” is not complete.').waitFor();
  await field.fill('big.test');
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByText('“big.test” is still in the field.').waitFor();
  await field.fill('staff00'); // a search: Save leaves it alone
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByRole('heading', { name: 'Big client' }).waitFor();

  await page.getByRole('button', { name: 'Options for group Big client' }).click();
  await page.getByRole('button', { name: 'Edit group' }).click();
  await page.getByText('299 members', { exact: true }).waitFor();
  assert.equal(await rows.count(), 299);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Options for group Big client' }).click();
  await page.getByRole('button', { name: 'Delete group' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete group' }).click();
  await page.locator('nav').getByRole('link', { name: /Big client/ }).waitFor({ state: 'detached' });
});

test('All mail lists every conversation with its category', async () => {
  await page.locator('nav').getByRole('link', { name: 'All mail' }).click();
  await page.getByRole('heading', { name: 'All mail' }).waitFor();
  const row = page.getByRole('link', { name: /Report is blank/ });
  await row.getByText('Responded', { exact: true }).waitFor();
});

test('a row dragged onto a category in the sidebar moves there', async () => {
  const row = page.getByRole('link', { name: /Report is blank/ });
  assert.equal(await row.getAttribute('draggable'), 'true', 'a real mouse drag starts from the row');
  // The drag's events, dispatched: Playwright's simulated mouse drag misses a late dragstart when the page is busy,
  // and the real drag the system then starts never ends, so every later test fails. Same handlers, no race.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const done = page.locator('nav').getByRole('link', { name: /^Done/ });
  await row.dispatchEvent('dragstart', { dataTransfer });
  for (const type of ['dragenter', 'dragover', 'drop']) await done.dispatchEvent(type, { dataTransfer });
  await row.dispatchEvent('dragend', { dataTransfer });
  assert.equal(await page.locator('.shell.dragging, .row.is-dragged').count(), 0, 'nothing is left looking dragged');
  await page.getByText('Marked done').waitFor();
  await row.getByText('Done', { exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'All mail' }).count(), 1, 'the list stays where it was');

  await page.getByRole('button', { name: 'Undo' }).click();
  await row.getByText('Responded', { exact: true }).waitFor();
});

test('Fetch reads the mail server now and shows when it last did', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Fetched by hand', text: 'x' });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.getByRole('link', { name: /Fetched by hand/ }).waitFor();
  const { lastSync } = await page.evaluate(() => fetch('/api/session').then((r) => r.json()));
  const clock = await page.evaluate((at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), lastSync);
  await page.getByText(`Last fetch: ${clock}`, { exact: true }).waitFor();
});

test('Settings, General: how often mail is fetched; Cancel leaves it, Save keeps it', async () => {
  const kept = () => page.evaluate(() => fetch('/api/session').then((r) => r.json()).then((x) => x.pollSeconds));
  const dialog = page.locator('dialog[open]');
  const every = page.getByLabel('Check the mail server');
  const before = await kept(); // the tests start the app with their own number
  await openSettings('General');
  assert.deepEqual(await every.locator('option').allTextContents(), ['Every minute', 'Every 5 minutes', 'Every 10 minutes', 'Every 30 minutes']);
  await every.selectOption('5');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await kept(), before);
  await openSettings('General');
  await every.selectOption('30');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await kept(), 1800);
  await openSettings('General');
  assert.equal(await every.inputValue(), '30');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('keyboard: q shows the shortcuts, d opens the next conversation, w marks it unread', async () => {
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('q');
  await page.getByRole('heading', { name: 'Keyboard shortcuts' }).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('heading', { name: 'All mail' }).waitFor();
  await page.locator('.row').first().waitFor();
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('d');
  await page.locator('.thread h1').waitFor();
  const first = await page.locator('.thread h1').textContent();
  await page.keyboard.press('w');
  await page.getByText('Marked unread').waitFor();
  await page.locator('.row.unread', { hasText: first }).waitFor();
});

test('tick conversations and act on all of them at once', async () => {
  await page.getByRole('checkbox', { name: 'Select all conversations in the list' }).check();
  await page.getByText('2 selected').waitFor();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Mark as read' }).click();
  await page.getByText('2 conversations marked read').waitFor();
  assert.equal(await page.locator('.row.unread').count(), 0);

  await page.getByRole('checkbox', { name: 'Select Report is blank' }).check();
  await page.getByRole('checkbox', { name: 'Select Fetched by hand' }).check();
  await page.getByRole('button', { name: 'Mark done' }).click();
  await page.getByText('2 conversations marked done').waitFor();
  await page.getByRole('link', { name: /Fetched by hand/ }).getByText('Done', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('link', { name: /Fetched by hand/ }).locator('.wait').waitFor();
});

test('new mail: suggested recipients, a draft that survives a reload, and reply templates', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  // Compose mail is a window of its own, not the reading pane.
  const dialog = page.getByRole('dialog', { name: 'Compose mail' });
  await dialog.waitFor();
  assert.equal(await page.locator('.reading .composer').count(), 0, 'not in the reading pane');
  await page.getByLabel('Subject').fill('Kept when closed');
  await page.waitForTimeout(900); // kept by the app after a short pause
  await page.reload();
  await dialog.waitFor();
  await page.waitForFunction(() => document.querySelector('.compose-dialog [name=subject]')?.value === 'Kept when closed');
  await page.getByLabel('Subject').fill('');
  await page.getByRole('combobox', { name: 'To' }).fill('kim');
  await page.getByRole('option', { name: /kim@client\.test/ }).waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await page.getByRole('combobox', { name: 'To' }).inputValue(), 'kim@client.test, ');
  await page.getByLabel('Subject').fill('Your report');
  await page.getByRole('textbox', { name: 'Message' }).fill('Thanks for your patience.');
  await page.waitForTimeout(1200); // the draft is kept after a short pause

  await page.reload();
  await dialog.waitFor(); // the address still says compose, so the window opens again with the draft
  await page.getByRole('textbox', { name: 'Message' }).getByText('Thanks for your patience.').waitFor();
  assert.equal(await page.getByLabel('Subject').inputValue(), 'Your report');

  await page.getByRole('button', { name: 'Reply Templates' }).click();
  await page.getByRole('button', { name: 'Save this message as a template…' }).click();
  await page.getByLabel('Name').fill('Patience');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Reply template added').waitFor();
  await discard();

  await page.getByRole('link', { name: 'Compose mail' }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  await page.waitForTimeout(300);
  assert.equal((await message.innerText()).trim(), '', 'a discarded draft is gone');
  await page.getByRole('button', { name: 'Reply Templates' }).click();
  await page.getByRole('button', { name: 'Patience' }).click();
  await message.getByText('Thanks for your patience.').waitFor();
  await discard();
});

test('Settings: Reply Templates have a section of their own, with the list to add to, change and delete from', async () => {
  await openSettings('Writing');
  assert.equal(await page.locator('#settings-panel-writing').getByText(/reply templates/i).count(), 0);
  await page.getByRole('tab', { name: 'Reply Templates', exact: true }).click();
  const section = page.locator('#settings-panel-replies');
  await section.getByText('Patience').waitFor();
  await section.getByRole('button', { name: 'New reply template' }).click();
  await page.getByLabel('Name').fill('Greeting');
  await page.getByLabel('Text of the reply template').fill('Good morning.');
  await page.locator('dialog[open]', { has: page.locator('#reply-name') }).getByRole('button', { name: 'Save', exact: true }).click();
  await section.getByText('Good morning.').waitFor(); // Settings is still open, on this section
  await page.waitForTimeout(400); // the small dialog has left, for the picture
  mkdirSync(path.join(import.meta.dirname, '../../test-results'), { recursive: true });
  await page.screenshot({ path: path.join(import.meta.dirname, '../../test-results/settings-replies.png') });
  await section.getByRole('button', { name: 'Edit Greeting' }).click();
  await page.getByLabel('Text of the reply template').fill('Good afternoon.');
  await page.locator('dialog[open]', { has: page.locator('#reply-name') }).getByRole('button', { name: 'Save', exact: true }).click();
  await section.getByText('Good afternoon.').waitFor();
  await section.getByRole('button', { name: 'Delete Greeting' }).click();
  await section.getByText('Good afternoon.').waitFor({ state: 'detached' });
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
});

test('a new client mail shows a desktop notice while the window is in the background', async () => {
  await page.evaluate(() => {
    globalThis.notices = [];
    window.Notification = class { static permission = 'granted'; constructor(title, o) { globalThis.notices.push([title, o.body]); } close() {} };
    document.hasFocus = () => false;
  });
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Urgent: payroll', text: 'x' });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.waitForFunction(() => globalThis.notices.length > 0);
  assert.deepEqual(await page.evaluate(() => globalThis.notices), [['Kim Lee', 'Urgent: payroll']]);
  assert.match(await page.title(), /^\(\d+\) eUnite Inbox$/, 'the count the taskbar badge shows');
});

test('Undo send: the mail waits a few seconds, and Undo keeps it in the composer', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  await page.getByRole('combobox', { name: 'To' }).fill(KIM);
  await page.getByLabel('Subject').fill('Not yet');
  await page.getByRole('textbox', { name: 'Message' }).fill('Wrong one');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText(/Sending in \d s/).waitFor();
  await page.locator('.undo-send').click();
  await page.getByText('Not sent. You can go on writing.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isEnabled(), true);
  await discard();
});

test('font size: seven sizes, 14pt until the agent chooses another; the draft keeps what the box shows', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  const choose = async (pt) => {
    await page.getByRole('button', { name: /^Font size/ }).click();
    await page.locator('.size-menu').getByRole('button', { name: `${pt}pt`, exact: true }).click();
  };
  const sizeOf = (text) => message.evaluate((box, wanted) => {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.includes(wanted)) return Math.round(parseFloat(getComputedStyle(n.parentElement).fontSize) * 0.75);
    return null;
  }, text);
  await message.click();
  await page.getByRole('button', { name: 'Font size: 14pt' }).waitFor();
  await page.getByRole('button', { name: /^Font size/ }).click();
  const { textSizes } = await page.evaluate(() => fetch('/api/session').then((res) => res.json()));
  assert.deepEqual(await page.locator('.size-menu button').allInnerTexts(), textSizes.sizes.map((n) => `${n}pt`), 'the server’s list');
  await page.keyboard.press('Escape');
  await message.click();
  await page.keyboard.type('normal ');
  await choose(24);
  await page.keyboard.type('big');
  assert.deepEqual([await sizeOf('normal'), await sizeOf('big')], [14, 24]);
  await page.keyboard.press('ControlOrMeta+a');
  await choose(36);
  await choose(12); // a size over a size: the last one counts, on the screen and in the mail
  assert.deepEqual([await sizeOf('normal'), await sizeOf('big')], [12, 12]);
  await page.waitForTimeout(1200); // the draft is kept after a short pause
  const { data } = await page.evaluate(() => fetch('/api/draft?key=new').then((res) => res.json()));
  assert.match(data.html, /font-size:12pt/);
  assert.doesNotMatch(data.html, /font-size:(?!12pt)|face=/);
  await discard();
});

test('text and background colours: only from the server’s list; typed next, over each other, cleared, undone; the draft and the mail keep them', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  const { textColors } = await page.evaluate(() => fetch('/api/session').then((res) => res.json()));
  const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  const open = (label) => page.locator('.compose-dialog').getByRole('button', { name: new RegExp(`^${label}`) }).click();
  const choose = async (label, name) => { await open(label); await page.locator('.popover:not([data-leaving]) .color-menu').getByRole('button', { name, exact: true }).click(); };
  /** Each piece of text with the colour and the background it is seen in. */
  const seen = () => message.evaluate((box) => {
    const pieces = [];
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      let back = 'none';
      for (let e = parent; back === 'none' && e !== box; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)' && c !== 'rgb(255, 255, 255)') back = c; }
      const piece = [walker.currentNode.data.replace(/\u00a0/g, ' '), getComputedStyle(parent).color, back];
      const last = pieces.at(-1);
      if (last && last[1] === piece[1] && last[2] === piece[2]) last[0] += piece[0]; else pieces.push(piece);
    }
    return pieces;
  });
  const select = (words) => message.evaluate((box, wanted) => {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const from = box.textContent.indexOf(wanted);
    for (let at = 0; walker.nextNode(); at += walker.currentNode.data.length) {
      const node = walker.currentNode;
      if (from >= at && from < at + node.data.length) range.setStart(node, from - at);
      if (from + wanted.length > at && from + wanted.length <= at + node.data.length) range.setEnd(node, from + wanted.length - at);
    }
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, words);
  const black = 'rgb(10, 37, 64)';
  const [red, blue] = [textColors.text['red-dark'], textColors.text['blue-dark']].map(rgb);
  const [yellow, green] = [textColors.background['yellow-medium'], textColors.background['green-pale']].map(rgb);

  const navy = rgb(textColors.background['blue-deep']);
  const [white, linkBlue] = ['rgb(255, 255, 255)', 'rgb(6, 58, 233)'];

  await message.click();
  for (const [label, none, palette] of [['Text colour', 'Default colour', textColors.text], ['Background colour', 'No background', textColors.background]]) {
    await open(label);
    const menu = page.locator('.popover:not([data-leaving])');
    assert.equal(await menu.getByRole('button', { name: none }).getAttribute('aria-current'), 'true');
    assert.deepEqual(await menu.locator('.color-swatch').evaluateAll((all) => all.map((b) => getComputedStyle(b).backgroundColor)), Object.values(palette).map(rgb), 'the server’s list');
    assert.equal(await menu.locator('input').count(), 0, 'no field for a code');
    await page.keyboard.press('Escape');
  }

  // For what is typed next, all three together; then back to plain.
  await message.click();
  await page.keyboard.type('plain ');
  await choose('Text colour', 'Red, dark');
  await choose('Background colour', 'Yellow, medium');
  await page.getByRole('button', { name: /^Font size/ }).click();
  await page.locator('.size-menu').getByRole('button', { name: '24pt', exact: true }).click();
  await page.keyboard.type('loud');
  await page.getByRole('button', { name: 'Text colour: Red, dark' }).waitFor();
  await page.getByRole('button', { name: 'Background colour: Yellow, medium' }).waitFor();
  await choose('Text colour', 'Default colour');
  await choose('Background colour', 'No background');
  await page.keyboard.type(' calm');
  await settles(seen, [['plain ', black, 'none'], ['loud', red, yellow], [' calm', black, 'none']]);

  // No background in the middle of one: what is typed there has none, on the screen and in the mail.
  await select('lo');
  await page.keyboard.press('ArrowRight');
  await choose('Background colour', 'No background');
  await page.keyboard.type('X');
  await settles(seen, [['plain ', black, 'none'], ['lo', red, yellow], ['X', red, 'none'], ['ud', red, yellow], [' calm', black, 'none']]);

  // One over the other, a part cleared, and undone.
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await choose('Text colour', 'Default colour');
  await choose('Background colour', 'No background');
  await page.keyboard.type('one two three');
  await select('one two three');
  await choose('Background colour', 'Yellow, medium');
  await select('two');
  await choose('Background colour', 'Green, pale');
  await settles(seen, [['one ', black, yellow], ['two', black, green], [' three', black, yellow]], 'the words beside it keep theirs');
  await choose('Text colour', 'Blue, dark');
  await select('one');
  await choose('Background colour', 'No background');
  const expected = [['one', black, 'none'], [' ', black, yellow], ['two', blue, green], [' three', black, yellow]];
  await settles(seen, expected);
  await page.keyboard.press('ControlOrMeta+z');
  await settles(seen, [['one ', black, yellow], ...expected.slice(2)]);
  await select('one');
  await choose('Background colour', 'No background');
  await settles(seen, expected);

  // The draft, opened again.
  await page.waitForTimeout(1200);
  const { data } = await page.evaluate(() => fetch('/api/draft?key=new').then((res) => res.json()));
  assert.doesNotMatch(data.html, /class=|rgb\(255/);
  await page.reload(); // the address says compose, so the window opens again with the draft
  await settles(seen, expected);

  // Pasted: our background stays, the white and other colours browsers put on what they copy do not.
  await message.click();
  await page.keyboard.press('ControlOrMeta+a');
  await message.evaluate((box, back) => {
    const data = new DataTransfer();
    data.setData('text/html', `<span style="color: rgb(1, 2, 3); background-color: rgb(255, 255, 255)">p </span><span style="background-color: ${back}">q</span>`);
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, green);
  await settles(async () => (await seen()).map(([text, , back]) => [text, back]), [['p ', 'none'], ['q', green]]);

  // White from elsewhere, alone, would not be seen on the paper; on one of our backgrounds it is ours. A link takes a colour and gives it back.
  await page.keyboard.press('ControlOrMeta+a');
  await message.evaluate((box, back) => {
    const data = new DataTransfer();
    data.setData('text/html', `<span style="color: rgb(255, 255, 255)">a </span><span style="color: rgb(255, 255, 255); background-color: ${back}">b</span> see <a href="https://help.client.test/">this</a> q`);
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, navy);
  await settles(seen, [['a ', black, 'none'], ['b', white, navy], [' see ', black, 'none'], ['this', linkBlue, 'none'], [' q', black, 'none']]);
  await select('see this');
  await choose('Background colour', 'Blue, very dark');
  await settles(seen, [['a ', black, 'none'], ['b', white, navy], [' ', black, 'none'], ['see ', black, navy], ['this', linkBlue, navy], [' q', black, 'none']], 'a background leaves the text colour alone');
  await choose('Text colour', 'White');
  const paired = [['a ', black, 'none'], ['b', white, navy], [' ', black, 'none'], ['see this', white, navy], [' q', black, 'none']];
  await settles(seen, paired);
  await choose('Text colour', 'Default colour');
  await settles(seen, [...paired.slice(0, 3), ['see ', black, navy], ['this', linkBlue, navy], [' q', black, 'none']]);
  await choose('Text colour', 'White');
  await settles(seen, paired);

  // Sent.
  await select('q');
  await choose('Background colour', 'Green, pale');
  await choose('Text colour', 'Red, dark');
  await page.getByRole('combobox', { name: 'To' }).fill(KIM);
  await page.getByLabel('Subject').fill('In colour');
  const sent = page.waitForRequest((req) => req.url().endsWith('/api/send'), { timeout: 15000 });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const body = (await sent).postDataBuffer()?.toString() ?? '';
  if (body) { assert.ok(body.includes(textColors.text['red-dark']), 'the text colour'); assert.ok(body.includes(`background-color: ${green}`), 'the background'); assert.ok(body.includes('#ffffff') && body.includes(`background-color: ${navy}`), 'white on dark'); }
  await page.locator('.compose-dialog[open]').waitFor({ state: 'detached', timeout: 15000 });

  await openSettings('Writing');
  await page.locator('.signature-tools').waitFor();
  assert.equal(await page.locator('.settings .tool-color').count(), 0, 'not in the signature');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('a list button keeps the cursor on its line: an empty one, its start, its middle', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  const lines = async () => (await message.innerText()).split('\n').map((line) => line.trim()).filter(Boolean);
  for (const [name, list] of [['Bulleted list', 'ul'], ['Numbered list', 'ol']]) {
    for (const [typed, back, expected] of [['', 0, ['above', 'X']], ['item', 4, ['above', 'Xitem']], ['item', 2, ['above', 'itXem']], ['item', 0, ['above', 'itemX']]]) {
      await message.click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Delete');
      await page.keyboard.type('above');
      await page.keyboard.press('Enter');
      await page.keyboard.type(typed);
      for (let i = 0; i < back; i += 1) await page.keyboard.press('ArrowLeft');
      await page.getByRole('button', { name, exact: true }).click();
      await page.keyboard.type('X');
      assert.deepEqual(await lines(), expected, `${name}, “${typed}”, ${back} letters back`);
      assert.equal(await message.locator(`${list} li`).innerText(), expected[1]);
      await page.getByRole('button', { name, exact: true }).click(); // off again: no list left
      assert.equal(await message.locator(list).count(), 0);
    }
  }
  await discard();
});

test('Compose mail is always 90% of the window high, and the text gets the room that is left', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const dialog = page.getByRole('dialog', { name: 'Compose mail' });
  const message = page.getByRole('textbox', { name: 'Message' });
  await dialog.waitFor();
  await page.waitForTimeout(500); // grown to its full size
  const measure = () => dialog.evaluate((el) => {
    const box = (node) => node.getBoundingClientRect();
    const text = el.querySelector('.compose-editor');
    return { share: box(el).height / innerHeight, text: box(text).height, below: box(el).bottom - box(el.querySelector('.send-row')).bottom, scrolls: text.scrollHeight > text.clientHeight + 1, form: el.querySelector('.dialog-form').scrollHeight - el.querySelector('.dialog-form').clientHeight };
  });
  const check = (now, what) => {
    assert.ok(Math.abs(now.share - 0.9) < 0.005, `${what}: ${now.share} of the window`);
    assert.ok(now.below > 0 && now.below < 40, `${what}: Send at the bottom, ${now.below}px above the edge`);
    assert.ok(now.form <= 1, `${what}: only the text scrolls`);
  };
  const empty = await measure();
  check(empty, 'empty');
  await message.fill(Array.from({ length: 80 }, (_, i) => `Line ${i}`).join('\n'));
  const long = await measure();
  check(long, 'long text');
  assert.ok(long.scrolls && Math.abs(long.text - empty.text) < 1, 'long text scrolls in its box');
  const copies = dialog.getByRole('button', { name: 'Cc / Bcc' });
  const middle = async (locator) => { const box = await locator.boundingBox(); return box.y + box.height / 2; };
  assert.ok(Math.abs(await middle(copies) - await middle(dialog.locator('input[name=to]'))) < 2, 'Cc / Bcc sits in the To row');
  await copies.click();
  assert.ok(await dialog.locator('input[name=cc]').evaluate((e) => e === document.activeElement), 'it opens the fields, ready to type in Cc');
  await page.locator('.compose-dialog input[type=file][multiple]').setInputFiles([{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') }]);
  const full = await measure();
  check(full, 'Cc, Bcc and a file');
  assert.ok(full.text < long.text, 'they take their room from the text');
  await discard();
});

test('the composer fills the window, with nothing else in reach, and goes back', async () => {
  const measure = (dialog) => dialog.evaluate((el) => {
    const box = (node) => node.getBoundingClientRect();
    const [all, button, send] = [box(el), box(el.querySelector('.full-screen')), box(el.querySelector('.send-row'))];
    return { fills: all.left === 0 && all.top === 0 && all.width === innerWidth && all.height === innerHeight, right: all.right - button.right, top: button.top - all.top, text: box(el.querySelector('.compose-editor')).height, below: innerHeight - send.bottom, scrolls: el.scrollHeight > el.clientHeight + 1 };
  });
  const caret = () => page.evaluate(() => { const s = getSelection(); return document.activeElement.classList.contains('compose-editor') && s.isCollapsed ? s.focusOffset : null; });

  const check = async (dialog, name) => {
    const message = dialog.getByRole('textbox', { name: 'Message' });
    const full = dialog.getByRole('button', { name: 'Full screen', exact: true });
    const back = dialog.getByRole('button', { name: 'Exit full screen' });
    const before = await measure(dialog);
    assert.ok(!before.fills && before.right < 80 && before.top < 40, `${name}: the button is at the top right: ${JSON.stringify(before)}`);
    await message.click();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.type('Dear Kim');
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowLeft');

    await full.click();
    const now = await measure(dialog);
    assert.ok(now.fills && now.right < 40 && now.top < 40, `${name}: it is the window, with the button in its corner: ${JSON.stringify(now)}`);
    assert.ok(now.text > before.text && now.below >= 0 && now.below < 40 && !now.scrolls, `${name}: the text has the room, Send is in view: ${JSON.stringify(now)}`);
    assert.equal(await dialog.getByRole('button', { name: 'Close', exact: true }).count(), 0, `${name}: no way to close it here`);
    assert.equal(await caret(), 4, `${name}: the cursor stays`);
    await page.keyboard.type('est');
    assert.match(await message.innerText(), /^Dearest Kim/);
    await page.keyboard.press('ControlOrMeta+Z');
    assert.match(await message.innerText(), /^Dear/, `${name}: undo still works`);
    assert.doesNotMatch(await message.innerText(), /^Dearest/);

    // Nothing behind it can be reached, with the mouse or the keys.
    const at = await page.evaluate(() => location.hash);
    assert.ok(await dialog.evaluate((el) => [[20, 20], [100, 300], [innerWidth / 2, innerHeight / 2], [innerWidth - 5, innerHeight - 5]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)))));
    await back.focus();
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press('Tab');
      assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement) || document.activeElement === document.body), `${name}: Tab stays inside`);
      if (await caret() !== null || await message.evaluate((el) => el === document.activeElement)) await page.keyboard.press('Escape').then(() => full.click()); // Tab would indent here
    }

    // Escape closes an open menu first, then goes back; the form stays.
    await dialog.getByRole('button', { name: 'Reply Templates' }).click();
    await page.locator('.popover:not([data-leaving])').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.popover').waitFor({ state: 'detached' });
    assert.ok((await measure(dialog)).fills, `${name}: only the menu closed`);
    await message.focus();
    await page.keyboard.press('Escape');
    assert.ok(!(await measure(dialog)).fills, `${name}: Escape goes back`);
    assert.equal(await page.locator('.ask-draft').count(), 0);
    assert.match(await message.innerText(), /^Dear/);
    assert.equal(await page.evaluate(() => location.hash), at);
    await full.click();
    await back.click();
    assert.ok(!(await measure(dialog)).fills, `${name}: so does the button`);
  };

  await page.getByRole('link', { name: 'Compose mail' }).click();
  await page.waitForTimeout(500); // grown to its full size
  await check(page.locator('.compose-dialog'), 'Compose mail');
  await discard();

  await page.getByRole('link', { name: /Report is blank/ }).click();
  await page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true }).click();
  const reply = page.locator('.reply-box');
  await reply.waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('dialog[open]').count(), 0, 'at normal size it is a part of the conversation');
  await check(reply, 'Reply');

  // The conversation behind it stays where it was.
  const pane = page.locator('.reading');
  await reply.getByRole('textbox', { name: 'Message' }).fill('Dear Kim\n'.repeat(60));
  const place = await pane.evaluate((el) => { el.scrollTop = 60; return el.scrollTop; });
  assert.ok(place > 0);
  const press = () => reply.locator('.full-screen').evaluate((el) => el.click()); // Playwright's own click would scroll to the button first
  await press();
  assert.ok((await measure(reply)).fills);
  await press();
  assert.equal(await pane.evaluate((el) => el.scrollTop), place);

  // Sending goes back to normal size, or the notice with Undo would be behind it.
  await reply.getByRole('button', { name: 'Full screen', exact: true }).click();
  await reply.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
  await settles(() => reply.getByRole('button', { name: 'Send', exact: true }).isEnabled(), true);
  assert.ok(!(await measure(reply)).fills);
  assert.match(await reply.getByRole('textbox', { name: 'Message' }).innerText(), /^Dear/, 'the text is still there');
  await discard();
});

test('a picture in the message is resized by its four corners and four edges, and always keeps its shape', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  await page.waitForTimeout(500); // grown to its full size
  const paste = (width, height) => message.evaluate(async (el, [w, h]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').fillRect(0, 0, w, h);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise((r) => canvas.toBlob(r, 'image/png'))], 'shot.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [width, height]);
  const picture = message.locator('img').first();
  const now = () => picture.evaluate((img) => {
    const [box, frame, area] = [img, document.querySelector('.picture-frame'), img.closest('.compose-editor')].map((e) => e.getBoundingClientRect());
    return { left: box.left, top: box.top, width: box.width, height: box.height, attribute: img.getAttribute('width'), tall: img.getAttribute('height'), shape: box.width / box.height, zoom: Number(getComputedStyle(img.closest('.compose-editor')).zoom),
      framed: ['left', 'top', 'width', 'height'].every((side) => Math.abs(box[side] - frame[side]) < 1), inside: box.right <= area.right };
  });
  /** Drags a handle; at the end the button is let go unless `hold`. */
  const drag = async (way, dx, dy, hold = false) => {
    const { left, top, width, height } = await now();
    const x = way.includes('w') ? left : way.includes('e') ? left + width : left + width / 4; // an edge anywhere, not only at its mark
    const y = way.includes('n') ? top : way.includes('s') ? top + height : top + height / 4;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2);
    await page.mouse.move(x + dx, y + dy);
    if (!hold) await page.mouse.up();
  };

  await paste(300, 200);
  await picture.waitFor();
  assert.equal(await page.locator('.picture-frame').isVisible(), false, 'not before it is clicked');
  await picture.click();
  assert.ok((await now()).framed, 'the frame is round the picture');
  for (const [way, [x, y]] of Object.entries({ e: [1, 0], w: [-1, 0], n: [0, -1], s: [0, 1], se: [1, 1], nw: [-1, -1], ne: [1, -1], sw: [-1, 1] })) {
    for (const by of [45, -45]) {
      const before = await now();
      await drag(way, (x || (y && 0.7)) * by, (y || 0.7) * by); // a hand never moves quite straight
      const after = await now();
      const what = `${way} by ${by}: ${JSON.stringify(after)}`;
      assert.ok(by > 0 ? after.width > before.width + 20 : after.width < before.width - 20, `it follows, ${what}`);
      if (!y) assert.ok(Math.abs(after.width - before.width - by) < 1.5, `as far as the pointer, ${what}`);
      if (!x) assert.ok(Math.abs(after.height - before.height - by) < 1.5, `as far as the pointer, ${what}`);
      assert.ok(Math.abs(after.shape - 1.5) < 0.02, `its shape stays, ${what}`);
      assert.ok(after.tall === null && Math.abs(Number(after.attribute ?? 300) * after.zoom - after.width) < 1, `the mail gets its width only, ${what}`);
      assert.ok(after.framed, `the frame stays round it, ${what}`);
    }
  }
  assert.match(await page.getByRole('button', { name: /^Image size/ }).innerText(), /px$|^Real size$/);

  // Escape while dragging gives it its size back and closes nothing.
  const kept = await now();
  await drag('se', 60, 60, true);
  assert.notEqual((await now()).attribute, kept.attribute);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await now(), kept);
  assert.ok(await page.locator('.compose-dialog[open]').isVisible() && !await page.locator('.ask-draft').count());

  // Never wider than the box, never too small to catch.
  await drag('e', 2000, 0);
  assert.ok((await now()).inside && Math.abs((await now()).shape - 1.5) < 0.02);
  await drag('w', 2000, 0);
  assert.ok((await now()).height >= 10 && Math.abs((await now()).shape - 1.5) < 0.15, JSON.stringify(await now())); // whole pixels
  await page.locator('.compose-dialog').getByRole('button', { name: 'Full screen', exact: true }).click();
  await settles(async () => (await now()).framed, true, 'the frame follows into full screen');
  await page.locator('.compose-dialog').getByRole('button', { name: 'Exit full screen' }).click();

  // Typing takes the frame away, and it is never in the text.
  await message.press('End');
  assert.equal(await page.locator('.picture-frame').isVisible(), false);
  assert.equal(await message.locator('.picture-frame, .picture-handle').count(), 0);

  // A picture larger than the box is shown smaller: pulling it out leaves its real size, and in the mail too.
  await message.fill('');
  await paste(2400, 1200);
  await picture.waitFor();
  await picture.click();
  await drag('e', 80, 0);
  assert.equal((await now()).attribute, null);
  await drag('e', -80, 0);
  assert.ok(Number((await now()).attribute) < 700 && Math.abs((await now()).shape - 2) < 0.02);
  await discard();
});

test('Image size is a menu at the right of the toolbar: Real size until another is chosen for the clicked picture', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  const button = page.getByRole('button', { name: /^Image size/ });
  await button.waitFor();
  assert.equal(await button.innerText(), 'Real size');
  assert.ok(await button.isDisabled(), 'no picture clicked yet');
  const gap = await button.evaluate((b) => b.closest('[role=toolbar]').getBoundingClientRect().right - b.getBoundingClientRect().right);
  assert.ok(gap >= 0 && gap < 12, `at the right end: ${gap}px`);
  await message.evaluate(async (el) => {
    const canvas = document.createElement('canvas');
    canvas.width = 700; canvas.height = 100;
    canvas.getContext('2d').fillRect(0, 0, 700, 100);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise((r) => canvas.toBlob(r, 'image/png'))], 'shot.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const picture = message.locator('img');
  await picture.click();
  for (const [label, width] of [['Medium', '400'], ['Small', '240'], ['Large', '600'], ['Real size', null]]) {
    await button.click();
    assert.deepEqual(await page.locator('.size-menu button').allInnerTexts(), ['Small', 'Medium', 'Large', 'Real size']);
    assert.ok(await page.locator('.size-menu').evaluate((menu) => menu.getBoundingClientRect().right <= document.querySelector('.compose-dialog').getBoundingClientRect().right), 'the menu stays inside the window');
    assert.notEqual(await button.evaluate((b) => getComputedStyle(b).backgroundImage), 'none', 'the arrow stays under the pointer');
    await page.locator('.size-menu').getByRole('button', { name: label, exact: true }).click();
    assert.equal(await picture.getAttribute('width'), width);
    assert.equal(await button.innerText(), label);
  }
  await discard();
});

test('snooze from the conversation; it waits in Snoozed with its wake time', async () => {
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.getByRole('link', { name: /Fetched by hand/ }).click();
  await page.getByRole('button', { name: 'Snooze', exact: true }).click();
  await page.getByRole('button', { name: /^Tomorrow/ }).click();
  await page.getByText(/^Snoozed until/).waitFor();
  await page.locator('nav').getByRole('link', { name: 'Snoozed' }).click();
  const row = page.getByRole('link', { name: /Fetched by hand/ });
  await row.locator('time.wake').waitFor();
  await row.click();
  await page.getByRole('button', { name: 'Unsnooze' }).click();
  await page.getByText('Nothing is snoozed.', { exact: false }).waitFor();
});

test('filters and sorting above the list; search marks what it found', async () => {
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('heading', { name: 'All mail' }).waitFor();
  await page.getByRole('button', { name: 'With attachments' }).click();
  await page.getByText('No conversation here matches the filters.').waitFor();
  await page.getByRole('button', { name: 'With attachments' }).click();
  await page.getByRole('link', { name: /Report is blank/ }).waitFor();

  await page.getByRole('combobox', { name: 'Search all mail' }).fill('blank');
  await page.keyboard.press('Enter');
  await page.locator('.rows mark', { hasText: 'blank' }).first().waitFor();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.getByRole('heading', { name: 'New', exact: true }).waitFor();
});

test('each list keeps the order chosen in it, after another tab and after a reload', async () => {
  const open = async (hash, name) => { await page.evaluate((to) => { location.hash = to; }, hash); await page.getByRole('heading', { name, exact: true }).waitFor(); };
  const sort = page.locator('.filters').getByRole('button', { name: /^Sort:/ });
  const subjects = () => page.locator('.rows .row-subject').allTextContents();
  await open('#/all', 'All mail');
  await sort.getByText('Newest first').waitFor();
  const newest = await subjects();
  assert.ok(newest.length > 1);
  await sort.click();
  await sort.getByText('Oldest first').waitFor();
  assert.deepEqual(await subjects(), newest.toReversed());

  await open('#/waiting', 'Waiting for Respond');
  await open('#/new', 'New');
  assert.equal(await page.getByText('Oldest first').count(), 0, 'the other lists stay newest first');
  await open('#/all', 'All mail');
  await sort.getByText('Oldest first').waitFor();
  await page.reload();
  await sort.getByText('Oldest first').waitFor();
  assert.deepEqual(await subjects(), newest.toReversed(), 'the rows too, not only the button');
  await sort.click();
  await sort.getByText('Newest first').waitFor();
  await page.reload();
  await sort.getByText('Newest first').waitFor();
});

test('the mail server\'s folders are listed small under the categories; delete goes to Trash', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Throw away', text: 'x', attachments: [{ filename: 'a.txt', content: 'first file' }, { filename: 'b.txt', content: 'second' }, { filename: 'page.html', content: '<h1>Title</h1>\n<script>globalThis.hacked = 1</script>', contentType: 'text/html' }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.locator('nav .folder-list').getByRole('link', { name: /^Inbox( \d|$)/ }).waitFor();
  await page.getByRole('link', { name: /Throw away/ }).click();

  await page.getByRole('button', { name: 'Preview a.txt' }).click();
  await page.locator('.preview-text', { hasText: 'first file' }).waitFor();
  await buttonsOnTop('text');
  // The copy is caught before the system's clipboard: that belongs to whoever sits at this computer.
  await page.evaluate(() => { document.execCommand = () => { const data = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, cancelable: true })); globalThis.copied = data.getData('text/plain'); return true; }; });
  const copy = page.locator('.preview-copy');
  const [copyBox, downloadBox] = [await copy.boundingBox(), await page.locator('.preview-download').boundingBox()];
  assert.ok(copyBox.x + copyBox.width < downloadBox.x && copyBox.height === downloadBox.height, 'Copy stands before Download');
  const width = await copy.evaluate((e) => e.offsetWidth); // not its box: that is a little smaller while pressed
  await copy.click();
  assert.deepEqual([await copy.textContent(), await page.evaluate(() => globalThis.copied)], ['Copied', 'first file']);
  assert.equal(await copy.evaluate((e) => e.offsetWidth), width, 'nothing moves');
  await page.evaluate(() => { delete document.execCommand; });
  assert.equal(await page.locator('.preview-text').evaluate((e) => e.offsetHeight), 320, 'a short text does not make a tiny window');
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Preview page.html' }).click();
  await page.locator('.preview-text', { hasText: '<h1>Title</h1>' }).waitFor();
  assert.deepEqual([await page.locator('.preview-text *').count(), await page.evaluate(() => globalThis.hacked)], [0, undefined], 'code is shown as it is written, never run');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Close', 'not Download: Enter would save the file');
  await page.getByRole('button', { name: 'Close' }).click();
  assert.match(await page.getByRole('link', { name: /Download all/ }).getAttribute('href'), /\/api\/mail\/attachments\?/);

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByText('Moved to Trash').waitFor();
  await page.locator('nav').getByRole('link', { name: 'Trash' }).click();
  await page.getByRole('link', { name: /Throw away/ }).waitFor();
  await page.locator('nav .folder-list').getByRole('link', { name: /^Inbox( \d|$)/ }).click();
  await page.getByRole('heading', { name: 'Inbox' }).waitFor();
  assert.equal(await page.getByRole('link', { name: /Throw away/ }).count(), 0);
  await page.evaluate(() => { location.hash = '#/all'; });
});

/** The open preview has Download, then ×, at the right of its title, and no buttons under the file. */
async function buttonsOnTop(name) {
  const dialog = page.locator('dialog[open]');
  await page.waitForTimeout(400); // the dialog has opened
  const [head, download, x] = await Promise.all(['.dialog-head', '.preview-download', '.dialog-head > .icon-button:last-of-type'].map((s) => dialog.locator(s).boundingBox()));
  assert.ok(download.x + download.width < x.x && Math.abs(x.x + x.width - head.x - head.width) < 2 && x.y + x.height <= head.y + head.height + 1, `${name}: Download and × at the top right`);
  assert.equal(await dialog.locator('.dialog-actions').count(), 0);
  const strip = await dialog.locator('.dialog-notice').evaluateAll((all) => all.map((e) => { const [box, outer] = [e.getBoundingClientRect(), e.closest('dialog').getBoundingClientRect()]; const [above, below] = [e.previousElementSibling, e.nextElementSibling]; return [box.left - outer.left, outer.right - box.right].every((gap) => gap <= 2) && above.matches('.dialog-head') && above.getBoundingClientRect().bottom <= box.top && box.bottom <= below.getBoundingClientRect().top && e.textContent.startsWith('This is only a preview.'); }));
  assert.deepEqual(strip, ['excel', 'csv', 'word'].includes(name) ? [true] : [], `${name}: the strip that says it is only a preview`);
  await page.screenshot({ path: path.join(import.meta.dirname, `../../test-results/preview-${name}.png`) });
}

/** Drags in the open preview with the mouse, `by` [x, y] from its middle; returns how far it scrolled and the pointer meanwhile. */
async function drag(by) {
  const pane = page.locator('.file-preview[open] .viewer-pane');
  const at = () => pane.evaluate((e) => [e.scrollLeft, e.scrollTop]);
  const box = await pane.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const from = await at();
  await page.mouse.move(x, y);
  const before = await pane.evaluate((e) => getComputedStyle(e).cursor);
  await page.mouse.down();
  await page.mouse.move(x + by[0], y + by[1], { steps: 8 });
  const during = await pane.evaluate((e) => getComputedStyle(e).cursor);
  await page.mouse.up();
  const to = await at();
  await page.mouse.move(x, y); // let go: it no longer follows
  assert.deepEqual(await at(), to);
  return { moved: [from[0] - to[0], from[1] - to[1]].map(Math.round), cursors: [before, during] };
}
const near = (moved, by) => moved.every((n, i) => Math.abs(n - by[i]) <= 2);

/** A plain grey PNG of this size. */
function greyPng(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const ends = [Buffer.alloc(4), Buffer.alloc(4)];
    ends[0].writeUInt32BE(data.length);
    ends[1].writeUInt32BE(crc32(body));
    return Buffer.concat([ends[0], body, ends[1]]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; // 8 bits, greyscale
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height, Buffer.concat([Buffer.alloc(1), Buffer.alloc(width, 0x99)])))), chunk('IEND', Buffer.alloc(0))]);
}

test('one click on a previewed picture zooms in where it was clicked, the next one back out', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Two pictures', text: 'x', attachments: [{ filename: 'big.png', content: greyPng(3000, 2000) }, { filename: 'small.png', content: greyPng(200, 100) }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.getByRole('link', { name: /Two pictures/ }).click();
  const img = page.locator('.viewer-image');
  const zoom = () => page.locator('.viewer-zoom').textContent();
  const cursor = () => img.evaluate((e) => getComputedStyle(e).cursor);

  await page.getByRole('button', { name: 'Preview big.png' }).click();
  await page.getByText('3000 × 2000 pixels').waitFor();
  await buttonsOnTop('picture');
  const fitted = await zoom();
  assert.notEqual(fitted, '100%');
  assert.equal(await cursor(), 'zoom-in');
  const before = await img.boundingBox();
  const point = { x: before.width * 0.75, y: before.height * 0.7 };
  await img.click({ position: point });
  assert.equal(await zoom(), '100%', 'one click is enough');
  assert.equal(await cursor(), 'grab');
  const after = await img.boundingBox();
  const under = [(before.x + point.x - after.x) / after.width, (before.y + point.y - after.y) / after.height];
  assert.ok(Math.abs(under[0] - 0.75) < 0.01 && Math.abs(under[1] - 0.7) < 0.01, `the same spot stays under the pointer: ${under}`);
  await page.waitForTimeout(600); // not a double-click
  await page.mouse.click(before.x + point.x, before.y + point.y);
  assert.equal(await zoom(), fitted);
  await page.waitForTimeout(600);
  await img.dblclick({ position: point });
  assert.equal(await zoom(), '100%', 'a double-click, by habit, zooms in too');

  // Dragging moves it both ways, and letting go is not a click.
  await page.waitForTimeout(600);
  const { moved, cursors } = await drag([-120, 90]);
  assert.ok(near(moved, [-120, 90]), `it follows the pointer: ${moved}`);
  assert.deepEqual(cursors, ['grab', 'grabbing']);
  assert.equal(await zoom(), '100%', 'a drag does not zoom');
  await img.click({ position: { x: 1500, y: 1000 } });
  assert.equal(await zoom(), fitted, 'a click still does');
  assert.deepEqual((await drag([80, 80])).moved, [0, 0], 'nothing to drag when all of it is in view');
  assert.equal(await zoom(), fitted, 'and it does not zoom either');
  await page.waitForTimeout(600);
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Preview small.png' }).click();
  await page.getByText('200 × 100 pixels').waitFor();
  await page.waitForTimeout(400);
  assert.equal(await zoom(), '100%');
  await img.click();
  assert.equal(await zoom(), '200%', 'a small picture grows past its real size');
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
});

/** A PDF with a page of each of these sizes ([width, height] in points), its number written large on it. */
function pdfOf(sizes) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${sizes.length} /Kids [${sizes.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
  sizes.forEach(([width, height], i) => {
    const drawing = `0.33 0.23 0.99 rg 0 ${height - 60} ${width} 60 re f 0.04 0.15 0.25 rg BT /F 160 Tf 60 ${height / 2 - 60} Td (${i + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`);
  });
  let file = '%PDF-1.4\n';
  const places = objects.map((object, i) => { const at = file.length; file += `${i + 1} 0 obj\n${object}\nendobj\n`; return at; });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

test('a PDF opens wide with its pages small at the side: a click or the arrow keys go to a page, and the strip can be hidden', async () => {
  const [slide, a4] = [[960, 540], [595, 842]];
  const long = `${'Offer for the client '.repeat(12)}.pdf`;
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Slides to read', text: 'x', attachments: [
    { filename: long, content: pdfOf([slide, slide, a4, a4, slide, slide, slide, slide, slide]), contentType: 'application/pdf' }, { filename: 'one.pdf', content: pdfOf([a4]), contentType: 'application/pdf' }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.getByRole('link', { name: /Slides to read/ }).click();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1800, height: 1000 });

  const dialog = page.locator('dialog[open]');
  const thumbs = dialog.locator('.pdf-thumb');
  const where = () => dialog.locator('.viewer-where').textContent();
  const marked = () => dialog.locator('.pdf-thumb[aria-current]').allTextContents();
  const width = (n) => dialog.locator('.pdf-page').nth(n - 1).evaluate((e) => e.offsetWidth);
  /** How far the page's top is from the top of the pane, and whether it is drawn at the size of its box. */
  const top = (n) => dialog.locator('.pdf-page').nth(n - 1).evaluate((e) => Math.round(e.getBoundingClientRect().top - e.parentElement.getBoundingClientRect().top));
  const sharp = (n) => dialog.locator('.pdf-page').nth(n - 1).evaluate((e) => { const c = e.querySelector('canvas'); return !!c && Math.abs(c.width / devicePixelRatio - e.offsetWidth) < 3; });
  const picture = (name) => page.screenshot({ path: path.join(import.meta.dirname, `../../test-results/pdf-${name}.png`) });
  const close = async () => { await dialog.getByRole('button', { name: 'Close' }).click(); await dialog.waitFor({ state: 'detached' }); };

  await page.locator('.attachment', { hasText: 'Offer for' }).getByRole('button').click();
  await thumbs.nth(8).waitFor();
  assert.equal(await thumbs.count(), 9);
  assert.equal(await where(), 'Page 1 of 9');
  await settles(() => sharp(1), true);
  await settles(() => thumbs.nth(0).locator('canvas').count(), 1, 'the small pages are drawn');
  await page.waitForTimeout(400); // the dialog has opened
  assert.equal(await dialog.evaluate((e) => e.offsetWidth), 1600);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('viewer-pane')), true, 'the keyboard scrolls the pages, Enter does not download');
  const [head, download, x] = await Promise.all(['.dialog-head', '.preview-download', '.dialog-head > .icon-button:last-of-type'].map((s) => dialog.locator(s).boundingBox()));
  assert.ok(download.x + download.width < x.x && x.x + x.width <= head.x + head.width + 1 && x.y + x.height <= head.y + head.height + 1, 'Download, then ×, at the top right, however long the name');
  const lines = await thumbs.evaluateAll((els) => els.map((e) => [e.getBoundingClientRect().top, e.getBoundingClientRect().bottom, e.lastChild.getBoundingClientRect().bottom]));
  assert.ok(lines.every(([, bottom, number], i) => number <= bottom && (!i || lines[i - 1][1] <= lines[i][0])), 'each small page has its own place, with its number under it');
  assert.ok(await dialog.locator('.viewer-pane').evaluate((e) => e.offsetHeight - e.clientHeight < 3), 'no scrollbar sideways');
  await picture('light');

  // A page picked in the strip stays at the top while the pages above it turn out to have other sizes.
  await thumbs.nth(5).click();
  assert.equal(await where(), 'Page 6 of 9');
  await settles(() => sharp(6), true);
  await settles(() => sharp(5), true);
  const offset = await top(6);
  assert.ok(offset >= 0 && offset < 30, `page 6 is at the top: ${offset}`);
  assert.deepEqual(await marked(), ['6']);
  assert.ok(await width(5) > 1300, 'a landscape page fills the window');
  await thumbs.nth(8).click();
  assert.equal(await where(), 'Page 9 of 9', 'the last page too, though it cannot reach the top');
  await settles(() => dialog.locator('.pdf-page').nth(0).locator('canvas').count(), 0, 'pages far away give their memory back');
  await page.keyboard.press('Home');
  assert.deepEqual([await where(), await marked()], ['Page 1 of 9', ['1']]);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.deepEqual([await where(), await marked()], ['Page 3 of 9', ['3']]);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Page 3');
  await settles(() => sharp(3), true);
  const upright = await width(3);
  assert.ok(upright > 700 && upright < 950, `an upright page opens about as wide as before: ${upright}`);
  assert.ok(Math.abs(await top(3)) < 30);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(300);
  await picture('dark');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await dialog.locator('.viewer-pane').hover();
  await page.mouse.wheel(0, 3000);
  await settles(async () => (await marked())[0] !== '3', true, 'scrolling moves the mark');

  // The mouse drags the pages; at a larger zoom sideways too.
  await thumbs.nth(2).click();
  await settles(() => sharp(3), true);
  const down = await drag([0, -200]);
  assert.ok(near(down.moved, [0, -200]), `the pages follow the pointer: ${down.moved}`);
  assert.deepEqual(down.cursors, ['grab', 'grabbing']);
  for (let i = 0; i < 4; i += 1) await dialog.getByRole('button', { name: 'Zoom in' }).click();
  await settles(() => sharp(3), true);
  await dialog.locator('.viewer-pane').evaluate((e) => { e.scrollLeft = 300; });
  const both = await drag([-150, -100]);
  assert.ok(near(both.moved, [-150, -100]), `both ways: ${both.moved}`);
  for (let i = 0; i < 4; i += 1) await dialog.getByRole('button', { name: 'Zoom out' }).click();

  // Zooming while pages are being drawn leaves none at the old size.
  await thumbs.nth(1).click();
  const narrow = await width(2);
  await dialog.getByRole('button', { name: 'Zoom in' }).click();
  await dialog.getByRole('button', { name: 'Zoom in' }).click();
  await settles(() => sharp(2), true);
  assert.ok(Math.abs(await width(2) / narrow - 1.5) < 0.01);
  await dialog.getByRole('button', { name: 'Zoom out' }).click();
  await dialog.getByRole('button', { name: 'Zoom out' }).click();

  const toggle = dialog.getByRole('button', { name: 'Page thumbnails' });
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(await width(2) > narrow + 100, 'the pages take the room of the strip');
  assert.equal(await where(), 'Page 2 of 9');
  await settles(() => sharp(2), true);
  await close();
  await page.locator('.attachment', { hasText: 'Offer for' }).getByRole('button').click();
  await settles(() => sharp(1), true);
  assert.equal(await dialog.locator('.pdf-strip').isVisible(), false, 'remembered');
  await toggle.click();
  assert.equal(await thumbs.nth(0).isVisible(), true);
  await page.setViewportSize({ width: 1000, height: 700 });
  await settles(() => sharp(1), true, 'drawn again for a smaller window');
  assert.ok(await top(1) >= 14, 'the space above the first page stays');
  await page.waitForTimeout(300);
  await picture('small');
  await page.setViewportSize({ width: 480, height: 800 });
  await settles(() => sharp(1), true);
  assert.equal(await dialog.locator('.pdf-strip').isVisible() || await toggle.isVisible(), false, 'no room for the strip');
  await page.waitForTimeout(300);
  await picture('phone');
  await page.setViewportSize({ width: 1800, height: 1000 });
  await close();

  await page.getByRole('button', { name: 'Preview one.pdf' }).click();
  await settles(() => sharp(1), true);
  assert.equal(await dialog.locator('.pdf-strip').isVisible() || await toggle.isVisible(), false, 'one page: nowhere to go');
  await close();
  await page.setViewportSize(size ?? { width: 1280, height: 800 });
});

test('a CSV file opens as a grid with its values as they are written, also from older Thai Excel; Copy copies the file', async () => {
  const text = 'รหัส;ชื่อ;Net pay;Card\r\n00123;"ใจดี; สมชาย";9,876.50;1101700200301\r\n00124;<b>Kim</b>;12,000.00;1101700200302\r\n';
  const thai = Buffer.from([...text].map((c) => (c >= '\u0e01' ? c.charCodeAt(0) - 0xe00 + 0xa0 : c.charCodeAt(0)))); // windows-874
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'CSV to read', text: 'x', attachments: [{ filename: 'staff.csv', content: thai, contentType: 'application/vnd.ms-excel' }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.getByRole('link', { name: /CSV to read/ }).click();
  await page.getByRole('button', { name: 'Preview staff.csv' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByText('00123').waitFor();
  await buttonsOnTop('csv');
  const line = (n) => dialog.locator('.sheet tbody tr').nth(n - 1).locator('td').allTextContents();
  assert.deepEqual(await line(1), ['รหัส', 'ชื่อ', 'Net pay', 'Card']);
  assert.deepEqual(await line(2), ['00123', 'ใจดี; สมชาย', '9,876.50', '1101700200301']);
  assert.deepEqual(await line(3), ['00124', '<b>Kim</b>', '12,000.00', '1101700200302']);
  await page.evaluate(() => { document.execCommand = () => { const data = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, cancelable: true })); globalThis.copied = data.getData('text/plain'); return true; }; }); // not the system's clipboard
  await dialog.locator('.preview-copy').click();
  assert.equal(await page.evaluate(() => { delete document.execCommand; return globalThis.copied; }), text);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
});

test('an Excel file opens as a grid with its sheets as tabs; long sheets fill while scrolling', async () => {
  const many = Array.from({ length: 5200 }, (_, i) => `<row r="${i + 1}">${cell(`A${i + 1}`, `EMP-${1000 + i}`)}${cell(`B${i + 1}`, `Employee number ${i + 1}`)}${cell(`C${i + 1}`, 15000 + i, { format: 1 })}${cell(`D${i + 1}`, 46023 + i % 300, { format: 2 })}</row>`).join('');
  const file = await xlsx([
    { name: 'Summary', before: '<cols><col min="1" max="1" width="16" customWidth="1"/><col min="2" max="4" width="14" customWidth="1"/></cols>',
      rows: `<row r="1">${cell('A1', 'Payroll report for December 2026, all branches')}</row><row r="3">${['Branch', 'Employees', 'Net pay', 'Pay date'].map((v, i) => cell(`${'ABCD'[i]}3`, v, { fill: 1 })).join('')}</row><row r="4">${cell('A4', 'สำนักงานใหญ่')}${cell('B4', 412)}${cell('C4', 9876543.21, { format: 1 })}${cell('D4', 46381, { format: 2 })}</row><row r="5">${cell('A5', '<b>Rayong</b>')}${cell('B5', 88)}${cell('C5', 1234567.5, { format: 1 })}${cell('D5', 46381, { format: 3 })}</row>` },
    { name: 'Employees', rows: many }, { name: 'Notes for us', hidden: true, rows: '' }, { name: 'Blank', rows: '' },
  ], { formats: [0, 4, 14, '[$-1070000]d/mm/yyyy;@'] });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Excel to read', text: 'x', attachments: [{ filename: 'payroll.xlsx', content: file, contentType: 'application/octet-stream' }, { filename: 'slides.pptx', content: Buffer.from('PK\x03\x04') }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.getByRole('link', { name: /Excel to read/ }).click();
  assert.equal(await page.locator('.attachment', { hasText: 'slides.pptx' }).getByRole('button').count(), 0, 'PowerPoint is only a download');
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1800, height: 900 });
  await page.getByRole('button', { name: 'Preview payroll.xlsx' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('cell', { name: 'Branch', exact: true }).waitFor();
  await buttonsOnTop('excel');
  assert.equal(await dialog.evaluate((e) => e.offsetWidth), 1600);
  const line = (n) => dialog.locator('.sheet tbody tr').nth(n - 1).locator('td').allTextContents();
  assert.deepEqual(await dialog.getByRole('tab').allTextContents(), ['Summary', 'Employees', 'Blank'], 'a hidden sheet stays hidden');
  assert.deepEqual(await line(4), ['สำนักงานใหญ่', '412', '9,876,543.21', '25/12/2026']);
  assert.deepEqual(await line(5), ['<b>Rayong</b>', '88', '1,234,567.50', '25/12/2569']);
  assert.equal(await dialog.locator('.sheet b').count(), 0);
  assert.deepEqual(await dialog.getByRole('cell', { name: 'Branch', exact: true }).evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color]), ['rgb(31, 58, 95)', 'rgb(255, 255, 255)']);
  assert.ok(await dialog.locator('.sheet-text').first().evaluate((e) => e.scrollWidth <= e.clientWidth), 'a title runs on over the empty cells after it');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(import.meta.dirname, '../../test-results/preview-excel-dark.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  await dialog.getByRole('tab', { name: 'Summary' }).focus();
  await page.keyboard.press('ArrowRight');
  await dialog.getByText('EMP-1000').waitFor();
  assert.equal(await dialog.getByRole('tab', { selected: true }).textContent(), 'Employees');
  const drawn = () => dialog.locator('.sheet tbody tr').count();
  assert.ok(await drawn() < 1000, 'not all at once');
  const pane = dialog.locator('.sheet-pane');
  await pane.evaluate((e) => e.scrollTo(0, 3000));
  await page.waitForTimeout(300);
  const [head, corner] = await pane.evaluate((e) => [e.querySelector('thead th').getBoundingClientRect().top - e.getBoundingClientRect().top, e.scrollTop]);
  assert.ok(corner > 2500 && Math.abs(head) < 2, 'the column letters stay in view');
  await page.screenshot({ path: path.join(import.meta.dirname, '../../test-results/preview-excel-long.png') });
  for (let i = 0; i < 60 && await drawn() < 5000; i += 1) { await pane.evaluate((e) => e.scrollTo(0, e.scrollHeight)); await page.waitForTimeout(50); }
  assert.equal(await drawn(), 5000);
  await dialog.getByText('Only the first 5,000 rows are shown.').waitFor();
  await dialog.getByRole('tab', { name: 'Blank' }).click();
  await dialog.getByText('This sheet is empty.').waitFor();
  await dialog.getByRole('tab', { name: 'Summary' }).click();
  const width = () => dialog.locator('.sheet').evaluate((e) => e.getBoundingClientRect().width);
  await dialog.getByRole('cell', { name: 'Branch', exact: true }).waitFor();
  const before = await width();
  await dialog.getByRole('button', { name: 'Zoom in' }).click();
  assert.ok(Math.abs(await width() / before - 1.25) < 0.01);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.setViewportSize(size ?? { width: 1280, height: 800 });
});

test('a Word file opens as pages in a frame where nothing runs or loads from elsewhere', async () => {
  const row = (...cells) => `<w:tr>${cells.map((c) => `<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/><w:tcBorders>${['top', 'left', 'bottom', 'right'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="999999"/>`).join('')}</w:tcBorders></w:tcPr>${paragraph(c)}</w:tc>`).join('')}</w:tr>`;
  const file = await docx([
    paragraph('Letter about the December payroll', '<w:b/><w:sz w:val="36"/><w:rFonts w:ascii="No Such Font"/>'), paragraph('เรียน ทีมสนับสนุน กรุณาตรวจสอบรายงานเงินเดือน'), paragraph('<img src=x onerror=alert(1)>'),
    `<w:tbl><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>${row('Branch', 'Employees')}${row('Rayong', '88')}</w:tbl>`,
    picture('rIdPicture'), picture('rIdRemote', 'r:link'), picture('rIdRemote'), link('rIdGood', 'Our page'), link('rIdBad', 'Bad link'),
    '<w:altChunk r:id="rIdHtml"/><w:p><w:r><w:br w:type="page"/></w:r></w:p>', paragraph('On the second page'),
  ].join(''), {
    header: 'Northwind Co., Ltd.',
    links: [['rIdPicture', 'image', 'media/a.png'], ['rIdRemote', 'image', 'https://tracker.client.test/seen.png', 'External'], ['rIdGood', 'hyperlink', 'https://help.client.test/word', 'External'], ['rIdBad', 'hyperlink', 'javascript:parent.hacked=1', 'External'], ['rIdHtml', 'aFChunk', 'evil.html']],
    parts: { 'word/media/a.png': greyPng(200, 100), 'word/evil.html': '<script>parent.hacked=1</script><p>embedded html</p>' },
  });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Word to read', text: 'x', attachments: [{ filename: 'letter.docx', content: file }, { filename: 'broken.docx', content: file.subarray(0, 900) }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.getByRole('link', { name: /Word to read/ }).click();
  const asked = [];
  const listen = (request) => { if (/^https?:/.test(request.url()) && !request.url().startsWith(new URL(page.url()).origin)) asked.push(request.url()); };
  page.on('request', listen);
  await page.getByRole('button', { name: 'Preview letter.docx' }).click();
  const dialog = page.locator('dialog[open]');
  await buttonsOnTop('word');
  const inside = page.frameLocator('.document-frame');
  await inside.getByText('Northwind Co., Ltd.').first().waitFor();
  assert.equal(await inside.locator('section').count(), 2, 'pages break where Word broke them');
  assert.equal(await inside.locator('td').count(), 4);
  assert.match(await inside.getByText('Letter about').evaluate((e) => getComputedStyle(e).fontFamily), /system-ui/, 'a font that is not here has a plain one behind it');
  assert.ok(await inside.locator('img[src^="data:"]').first().evaluate((e) => e.naturalWidth) === 200, 'its pictures show');
  assert.ok(await inside.locator('section').first().evaluate((e) => e.scrollWidth <= e.ownerDocument.documentElement.clientWidth), 'the page fits the window');
  // What a harmful file could try.
  assert.equal(await inside.getByText('<img src=x onerror=alert(1)>').count(), 1, 'text stays text');
  assert.deepEqual([await inside.locator('img').count(), await inside.locator('.missing').count()], [1, 2], 'pictures from elsewhere are a grey box');
  assert.equal(await inside.locator('iframe, script, object').count(), 0);
  assert.equal(await inside.getByText('embedded html').count(), 0);
  assert.deepEqual(await inside.locator('a').evaluateAll((els) => els.map((e) => [e.textContent, e.getAttribute('href'), e.target])), [['Our page', 'https://help.client.test/word', '_blank'], ['Bad link', null, '']]);
  await inside.getByText('Bad link').click();
  assert.equal(await page.evaluate(() => globalThis.hacked), undefined);
  await inside.getByText('Our page').click();
  await settles(() => electronApp.evaluate(() => globalThis.opened.includes('https://help.client.test/word')), true, 'a link opens in the browser');
  assert.deepEqual(asked, [], 'nothing is loaded from elsewhere');
  page.off('request', listen);

  const width = () => inside.locator('section').first().evaluate((e) => e.getBoundingClientRect().width);
  const before = await width();
  await page.keyboard.press('ControlOrMeta+Equal');
  assert.ok(Math.abs(await width() / before - 1.25) < 0.02, 'the zoom keys work inside the pages');
  const size = page.viewportSize();
  await page.keyboard.press('ControlOrMeta+Minus');
  await page.setViewportSize({ width: 480, height: 700 });
  await settles(() => page.locator('.document-frame').evaluate((f) => { const e = f.contentDocument.documentElement; return e.scrollHeight > e.clientHeight && e.scrollWidth <= e.clientWidth; }), true, 'in a small window the pages fit the width, beside the scrollbar');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  assert.ok(await page.locator('.document-frame').evaluate((f) => getComputedStyle(f).backgroundColor === getComputedStyle(f.parentElement).backgroundColor), 'no white line at the edge in the dark theme');
  await page.screenshot({ path: path.join(import.meta.dirname, '../../test-results/preview-word-small.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize(size ?? { width: 1280, height: 800 });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Preview broken.docx' }).click();
  await dialog.getByText('This file is damaged and cannot be previewed. Download it to open it.').waitFor();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await dialog.waitFor({ state: 'detached' });
});

test('an attachment card opens the preview, Download saves the file; a file without a preview only downloads', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Mixed files', text: 'x', attachments: [{ filename: 'photo.png', content: greyPng(300, 200) }, { filename: 'sheet.xlsx', content: 'not really' }, { filename: `${'เอกสารประกอบการพิจารณา '.repeat(5)}.pdf`, content: '%PDF-1.4 x' }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.getByRole('link', { name: /Mixed files/ }).click({ timeout: 8000 });
  const [photo, sheet] = [page.locator('.attachment', { hasText: 'photo.png' }), page.locator('.attachment', { hasText: 'sheet.xlsx' })];
  const line = (locator) => locator.evaluate((e) => getComputedStyle(e).textDecorationLine);
  // Downloads are only counted: a real one would open the system's save dialog.
  await page.evaluate(() => { globalThis.got = []; document.addEventListener('click', (e) => { const a = e.target.closest?.('.attachment a[download]'); if (a) { e.preventDefault(); globalThis.got.push(a.download); } }, true); });
  const got = () => page.evaluate(() => globalThis.got);

  await settles(() => photo.locator('.file-thumb img').evaluate((img) => img.decode().then(() => img.naturalWidth, () => 0)), 300, 'the thumbnail is drawn');
  await photo.locator('.file-thumb').click();
  await page.locator('dialog[open]').getByText('300 × 200 pixels').waitFor();
  assert.match(await page.locator('.preview-download').getAttribute('href'), /\/api\/mail\/attachment\?/, 'the preview has its own download');
  assert.deepEqual(await got(), [], 'the card previews, it does not download');
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await photo.getByRole('link', { name: 'Download photo.png' }).click();
  assert.deepEqual(await got(), ['photo.png']);
  assert.equal(await page.locator('dialog[open]').count(), 0);

  await page.mouse.move(600, 20);
  assert.equal(await sheet.getByRole('button').count(), 0, 'nothing to preview');
  assert.equal(await line(sheet.locator('.attachment-get')), 'none');
  await sheet.locator('.file-icon').hover();
  assert.equal(await line(sheet.locator('.attachment-get')), 'underline', 'the pointer anywhere on the card underlines Download');
  await page.waitForTimeout(300);
  const picture = (name) => page.locator('.attachments').screenshot({ path: path.join(import.meta.dirname, `../../test-results/attachments-${name}.png`) });
  await picture('light');
  await sheet.locator('.attachment-name').click();
  assert.deepEqual(await got(), ['photo.png', 'sheet.xlsx']);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  const heights = await page.locator('.attachment').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  assert.equal(new Set(heights).size, 1, 'cards of one size');

  // By keyboard: the card, then Download.
  await photo.getByRole('button').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Download photo.png');
  await page.keyboard.press('Enter');
  assert.deepEqual(await got(), ['photo.png', 'sheet.xlsx', 'photo.png']);
  await photo.getByRole('button').focus();
  await page.keyboard.press('Enter');
  await page.locator('dialog[open]').getByText('300 × 200 pixels').waitFor();
  await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });

  const size = page.viewportSize();
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(300);
  await picture('dark');
  await page.setViewportSize({ width: 400, height: 800 });
  await page.waitForTimeout(300);
  await picture('narrow');
  assert.ok(await page.locator('.attachment').evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1 && e.querySelector('.attachment-get').getBoundingClientRect().right <= e.getBoundingClientRect().right)), 'a long name is cut, never Download');
  await page.evaluate((to) => { document.documentElement.dataset.theme = to; }, theme);
  await page.setViewportSize(size ?? { width: 1280, height: 800 });
});

test('previews can open beside the mail: a fourth column where it fits, a window where it does not, one file in the place it had', async () => {
  const a4 = [595, 842];
  const files = [
    { filename: 'offer.pdf', content: pdfOf([a4, a4, a4, a4, a4]), contentType: 'application/pdf' }, { filename: 'letter.docx', content: await docx(Array.from({ length: 80 }, (_, i) => paragraph(`Line ${i} of the letter`)).join('')) },
    { filename: 'photo.png', content: greyPng(1200, 800) }, { filename: 'notes.txt', content: 'Some notes\n'.repeat(200) }, { filename: 'staff.csv', content: 'Name,Code\nKim,007\n' }];
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Files beside', text: 'Please check the files.\n'.repeat(12), attachments: files });
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Another talk', text: 'x', attachments: [{ filename: 'other.txt', content: 'From the other mail' }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('link', { name: /Files beside/ }).click();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1500, height: 900 });
  await openSettings('Appearance');
  await page.getByRole('combobox', { name: 'Open previews' }).selectOption('beside');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  const shown = page.locator('.file-preview[open]');
  const column = page.locator('.file-preview.beside[open]');
  const modal = () => page.locator('.file-preview:modal').count();
  const card = (name) => page.getByRole('button', { name: `Preview ${name}` });
  const columns = () => page.evaluate(() => ['.queue', '.reading', '.file-preview[open]'].map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => [Math.round(r.left), Math.round(r.right)]));
  const where = () => shown.locator('.viewer-where').textContent();
  const picture = (name) => page.screenshot({ path: path.join(import.meta.dirname, `../../test-results/beside-${name}.png`) });

  // The card that was clicked stays where it was, though the mail gets narrower.
  await card('offer.pdf').scrollIntoViewIfNeeded();
  const before = (await card('offer.pdf').boundingBox()).y;
  await card('offer.pdf').click();
  await column.locator('.pdf-page canvas').first().waitFor();
  await page.waitForTimeout(600);
  assert.ok(Math.abs((await card('offer.pdf').boundingBox()).y - before) < 40, 'the card is still there');
  const [list, reading, file] = await columns();
  assert.ok(list[1] <= reading[0] + 1 && reading[1] <= file[0] + 1 && file[1] <= 1500, `side by side: ${[list, reading, file]}`);
  assert.ok(Math.abs((reading[1] - reading[0]) - (file[1] - file[0])) < 12, `the mail and the file are equally wide: ${[reading, file]}`);
  assert.equal(await modal(), 0);
  assert.ok(await page.evaluate(() => document.querySelector('.attachment-main').getBoundingClientRect().bottom <= document.querySelector('.answer.offer').getBoundingClientRect().top), 'and not under the reply bar');
  await picture('pdf');

  // The mail can be answered with the file beside it.
  await page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true }).click();
  await settles(() => page.evaluate(() => !!document.activeElement.closest('.composer')), true, 'the reply has the focus, not the file');
  await page.keyboard.type('Page 3 is wrong');
  await page.getByText('Page 3 is wrong').waitFor();
  assert.equal(await column.count(), 1);

  // To a window and back: the same page at the same zoom, and nothing drawn from the start.
  await column.getByRole('button', { name: 'Zoom in' }).click();
  await column.locator('.pdf-page').nth(2).evaluate((e) => { e.parentElement.scrollTop = e.offsetTop; });
  await settles(where, 'Page 3 of 5');
  await shown.evaluate((e) => { e.dataset.same = 'yes'; });
  await column.getByRole('button', { name: 'Show in a window' }).click();
  await settles(modal, 1);
  await page.waitForTimeout(400);
  assert.deepEqual([await where(), await shown.locator('.viewer-zoom').textContent(), await shown.getAttribute('data-same')], ['Page 3 of 5', '125%', 'yes']);
  assert.equal(await page.evaluate(() => localStorage.getItem('eunite-inbox-preview')), 'window', 'the button is the setting');
  await shown.getByRole('button', { name: 'Show beside the mail' }).click();
  await settles(modal, 0);
  await page.waitForTimeout(400);
  assert.deepEqual([await where(), await shown.getAttribute('data-same')], ['Page 3 of 5', 'yes']);
  await page.getByText('Page 3 is wrong').waitFor();

  // Too narrow for four columns: a window, without the button; wide again: the column.
  await page.setViewportSize({ width: 1000, height: 900 });
  await settles(modal, 1);
  assert.equal(await shown.locator('.preview-turn').isVisible(), false);
  await page.setViewportSize({ width: 1500, height: 900 });
  await settles(modal, 0);
  await column.waitFor();

  // Its border: the arrow keys, and back with a double click.
  const width = async () => { const [, , [left, right]] = await columns(); return right - left; };
  const even = await width();
  const handle = page.getByRole('separator', { name: 'Resize the preview' });
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await width(), even + 16);
  const edge = await handle.boundingBox();
  await page.mouse.move(edge.x + 5, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + 25, edge.y + 200, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs(await width() - (even - 4)) <= 2, `dragged: ${await width()}, was ${even}`);
  await handle.dblclick();
  assert.ok(Math.abs(await width() - even) <= 1);

  // A Word file takes its place, and is not loaded again when it is turned into a window.
  await card('letter.docx').click();
  const inside = page.frameLocator('.document-frame');
  await inside.getByText('Line 3 of the letter').waitFor();
  assert.equal(await shown.count(), 1);
  await shown.locator('.document-frame').evaluate((f) => { f.contentWindow.stays = true; });
  await picture('word');
  await column.getByRole('button', { name: 'Show in a window' }).click();
  await settles(modal, 1);
  assert.equal(await shown.locator('.document-frame').evaluate((f) => f.contentWindow.stays), true);
  await shown.getByRole('button', { name: 'Show beside the mail' }).click();
  await settles(modal, 0);
  assert.equal(await shown.locator('.document-frame').evaluate((f) => f.contentWindow.stays), true);
  assert.ok(await inside.locator('section').first().evaluate((e) => e.getBoundingClientRect().right <= innerWidth + 1), 'the page fits the column');

  for (const [name, ready] of [['photo.png', '1200 × 800 pixels'], ['notes.txt', /Some notes/], ['staff.csv', '007']]) {
    await card(name).click();
    await column.getByText(ready).first().waitFor();
    assert.ok(await column.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight), `${name} stays in its column`);
    await picture(name.split('.')[0]);
  }
  await discard(page.locator('.composer'));

  // Only × closes the column: not Escape, in a Word file neither, and not another mail. The file stays as it was and says where it is from.
  const from = shown.locator('.preview-from');
  const subject = (text) => page.locator('.thread:not(.arriving) h1', { hasText: text }).waitFor();
  await card('letter.docx').click();
  await inside.getByText('Line 3 of the letter').waitFor();
  await inside.locator('section').first().click();
  await page.keyboard.press('Escape');
  await card('offer.pdf').click();
  await column.locator('.pdf-page canvas').first().waitFor();
  await column.locator('.viewer-pane').focus();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.equal(await column.count(), 1, 'Escape leaves it');
  assert.equal(await from.isVisible(), false, 'its own mail is open');
  await column.getByRole('button', { name: 'Zoom in' }).click();
  await column.locator('.pdf-page').nth(2).evaluate((e) => { e.parentElement.scrollTop = e.offsetTop; });
  await settles(where, 'Page 3 of 5');
  await shown.evaluate((e) => { e.dataset.same = 'pdf'; });
  const asItWas = async () => assert.deepEqual([await where(), await shown.locator('.viewer-zoom').textContent(), await shown.getAttribute('data-same')], ['Page 3 of 5', '125%', 'pdf']);
  const address = await page.evaluate(() => location.hash);
  await page.keyboard.press('e');
  await settles(() => page.evaluate((was) => location.hash !== was, address), true, 'the shortcuts work beside a preview');
  await page.getByRole('link', { name: /Another talk/ }).click();
  await subject('Another talk');
  await asItWas();
  assert.match(await from.textContent(), /^From another mail:.*, Files beside$/);
  assert.ok(await column.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight), 'the line has its room');
  await picture('other-mail');
  const lines = await from.evaluate((e) => [e.firstChild.firstChild, e.querySelector('.preview-from-name').firstChild].map((text) => { const r = document.createRange(); r.selectNode(text); return r.getBoundingClientRect().bottom; }));
  assert.ok(Math.abs(lines[0] - lines[1]) < .6, `the words and the link stand on one line: ${lines}`);
  assert.notEqual(await column.locator('.viewer-pane').evaluate((e) => getComputedStyle(e).backgroundColor), await page.locator('.reading').evaluate((e) => getComputedStyle(e).backgroundColor), 'the file has a grey of its own');
  await page.evaluate(() => { location.hash = '#/done'; });
  await page.getByText('Choose a conversation to read it.').waitFor();
  await asItWas();
  await from.getByRole('button').click();
  await subject('Files beside');
  await asItWas();
  assert.equal(await from.isVisible(), false, 'back at its own mail');

  // As a window it closes with Escape, and when another mail opens. Then ×.
  await column.getByRole('button', { name: 'Show in a window' }).click();
  await settles(modal, 1);
  const own = await page.evaluate(() => location.hash);
  await page.evaluate(() => { location.hash = '#/all'; });
  await shown.waitFor({ state: 'detached' });
  await page.evaluate((hash) => { location.hash = hash; }, own);
  await subject('Files beside');
  await card('photo.png').click();
  await settles(modal, 1);
  await page.keyboard.press('Escape');
  await shown.waitFor({ state: 'detached' });
  await card('photo.png').click();
  await shown.getByRole('button', { name: 'Show beside the mail' }).click();
  await column.waitFor();
  await page.getByRole('link', { name: /Another talk/ }).click();
  await subject('Another talk');
  await from.waitFor();
  await card('other.txt').click(); // a file of the mail that is open now takes its place
  await column.getByText('From the other mail').waitFor();
  assert.deepEqual([await shown.count(), await from.isVisible()], [1, false]);
  await column.getByRole('button', { name: 'Close' }).click();
  await shown.waitFor({ state: 'detached' });

  await page.evaluate(() => { localStorage.removeItem('eunite-inbox-preview'); });
  await page.setViewportSize(size ?? { width: 1280, height: 800 });
});

test('ticked conversations are forwarded together, each mail as a file, in one new mail', async () => {
  for (const [n, subject] of [[1, 'Together one'], [2, 'Together two'], [3, 'Together three']]) await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject, text: `text ${n}` });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.evaluate(() => { location.hash = '#/new'; });
  for (const name of ['one', 'two', 'three']) await page.getByRole('checkbox', { name: `Select Together ${name}` }).check();
  await page.locator('.list-tools').screenshot({ path: path.join(import.meta.dirname, '../../test-results/forward-tools.png') });
  await page.locator('.list-tools').getByRole('button', { name: 'Forward' }).click();
  const dialog = page.getByRole('dialog', { name: 'Forward 3 mails' });
  await dialog.waitFor();
  const files = dialog.locator('.files li');
  assert.equal(await files.count(), 3);
  assert.match(await dialog.getByLabel('Subject').inputValue(), /^Fwd: Together (one|two|three) \(\+2 more\)$/);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(import.meta.dirname, '../../test-results/forward-many.png') });
  await dialog.getByRole('button', { name: 'Remove Together two' }).click();
  assert.equal(await files.count(), 2);
  await dialog.getByLabel('To', { exact: true }).fill(KIM);
  await dialog.getByLabel('Subject').fill('Both together');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.rows .pick:checked').count(), 0, 'the ticks are gone once it is sent');
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('link', { name: /Both together/ }).click();
  await settles(async () => (await page.locator('.attachment-name').allTextContents()).sort(), ['Together one.eml', 'Together three.eml'], 'the two mails went along');
  await page.evaluate(() => { location.hash = '#/new'; });
});

test('the sidebar and the list are resized by dragging their borders, and keep their width', async () => {
  await page.setViewportSize({ width: 1400, height: 800 });
  const width = (selector) => page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const drag = async (name, dx) => {
    const box = await page.getByRole('separator', { name }).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + 200, { steps: 5 });
    await page.mouse.up();
  };
  const [nav, list] = [await width('.sidebar'), await width('.queue')];
  await drag('Resize the sidebar', 60);
  await drag('Resize the conversation list', 100);
  assert.equal(await width('.sidebar'), nav + 60);
  assert.equal(await width('.queue'), list + 100);

  await page.reload();
  await page.locator('.queue').waitFor();
  assert.equal(await width('.queue'), list + 100, 'kept after a reload');

  await page.getByRole('separator', { name: 'Resize the conversation list' }).press('ArrowLeft');
  assert.equal(await width('.queue'), list + 84);
  await page.getByRole('separator', { name: 'Resize the conversation list' }).dblclick();
  assert.equal(await width('.queue'), list, 'a double click resets it');
});

test('a signature with a pasted logo is made in Settings and shown in new mail', async () => {
  await openSettings('Writing');
  const editor = page.getByRole('textbox', { name: 'Signature' });
  await editor.click();
  await page.keyboard.type('Ann Support');
  await page.getByRole('button', { name: 'Bold' }).click();
  await page.keyboard.press('Enter');
  // Paste a bitmap, as when a logo is copied from an image editor.
  await editor.evaluate(async (el) => {
    const canvas = document.createElement('canvas');
    canvas.width = 900; canvas.height = 300;
    canvas.getContext('2d').fillRect(0, 0, 900, 300);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const data = new DataTransfer();
    data.items.add(new File([blob], 'logo.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const pasted = editor.locator('img');
  await pasted.waitFor();
  assert.equal(await pasted.evaluate((img) => img.naturalWidth), 600, 'shrunk for the mail');
  await pasted.click();
  await page.getByRole('button', { name: 'Image size: 240px' }).click();
  await page.getByRole('button', { name: 'Small', exact: true }).click();
  await page.getByRole('button', { name: 'Image size: Small' }).waitFor();
  assert.equal(await pasted.getAttribute('width'), '120');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await page.getByRole('link', { name: 'Compose mail' }).click();
  // It is in the message itself: an empty line to write on, then the signature. No checkbox.
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.getByText('Ann Support').waitFor();
  assert.equal(await message.locator('img').getAttribute('width'), '120');
  assert.equal(await message.evaluate((box) => box.firstElementChild.innerHTML), '<br>', 'an empty first line');
  assert.equal(await page.getByRole('checkbox', { name: /signature/ }).count(), 0);
  await discard();
});

test('the signature is in the text of a reply, also when it loads late; deleted by hand it stays out', async () => {
  const message = page.getByRole('textbox', { name: 'Message' });
  const signature = message.getByText('Ann Support');
  const list = async () => { await page.evaluate(() => { location.hash = '#/responded'; }); await page.reload(); await page.getByRole('link', { name: /Report is blank/ }).waitFor(); };
  const openReply = async () => {
    await page.getByRole('link', { name: /Report is blank/ }).click();
    await page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true }).click();
    await message.waitFor();
  };
  const send = async () => {
    const request = page.waitForRequest('**/api/send');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const body = (await request).postData();
    await message.waitFor({ state: 'detached' }); // sent
    const field = (name) => new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`).exec(body)[1];
    return { text: field('html').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'), added: field('signature') };
  };
  const savedDraft = () => page.waitForResponse((r) => r.url().endsWith('/api/draft') && r.request().method() === 'PUT');

  // The cursor is on the empty line above it: just type.
  await list();
  await openReply();
  await signature.waitFor();
  await page.keyboard.type('Signed answer');
  assert.deepEqual(await send(), { text: '|Signed answer|Ann Support|', added: 'false' });

  // The signature cannot be read twice in a row: it is tried again, and put below what is written by then.
  let failures = 0;
  const flaky = (route) => (failures++ < 2 ? route.abort() : route.continue());
  await page.route('**/api/signature', flaky);
  await list();
  await openReply();
  await page.keyboard.type('Quick ');
  await signature.waitFor();
  await page.keyboard.type('answer');
  assert.ok(failures >= 3, 'it tried again');
  assert.deepEqual(await send(), { text: 'Quick answer|Ann Support|', added: 'false' });
  await page.unroute('**/api/signature', flaky);

  // Send pressed at once, while the signature is still being fetched.
  const slow = async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); };
  await page.route('**/api/signature', slow);
  await list();
  await openReply();
  await page.keyboard.type('At once');
  assert.deepEqual(await send(), { text: 'At once|Ann Support|', added: 'false' });
  await page.unroute('**/api/signature', slow);

  // Always failing: the note shows, and the server adds the signature it holds.
  const dead = (route) => route.abort();
  await page.route('**/api/signature', dead);
  await list();
  await openReply();
  await page.keyboard.type('No luck');
  await page.getByText('Your signature could not be loaded here').waitFor({ timeout: 10000 });
  assert.deepEqual(await send(), { text: 'No luck', added: 'true' });
  await page.unroute('**/api/signature', dead);

  // Deleted by hand: it stays out, also after the draft is opened again.
  await list();
  await openReply();
  await signature.waitFor();
  let saved = savedDraft();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('Unsigned');
  await saved;
  await list();
  await openReply();
  await message.getByText('Unsigned').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await signature.count(), 0);
  assert.deepEqual(await send(), { text: 'Unsigned', added: 'false' });

  // A draft from an earlier version has no signature in its text: it gets it. Kept once, never twice.
  await page.evaluate(() => fetch('/api/draft', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'inbox' }, body: JSON.stringify({ key: 'new', data: { subject: 'Old draft', html: 'Written before' } }) }));
  for (let round = 0; round < 2; round += 1) {
    await page.getByRole('link', { name: 'Compose mail' }).click();
    await signature.waitFor();
    assert.match(await message.innerText(), /^Written before!?\s+Ann Support\s*$/);
    if (!round) { saved = savedDraft(); await message.evaluate((box) => { box.focus(); getSelection().collapse(box.firstChild, box.firstChild.data.length); }); await page.keyboard.type('!'); await saved; }
    await page.waitForTimeout(900); // kept by the app; closing would ask, so start again elsewhere
    await page.evaluate(() => { history.replaceState(null, '', '#/all'); location.reload(); });
    await page.locator('.compose-dialog').waitFor({ state: 'detached' });
  }
  await page.getByRole('link', { name: 'Compose mail' }).click();
  await signature.waitFor();
  await discard();

  // Opened and closed with nothing written: no draft is left behind.
  await page.getByRole('link', { name: 'Compose mail' }).click();
  await signature.waitFor();
  await page.getByRole('dialog', { name: 'Compose mail' }).getByRole('button', { name: 'Close' }).click();
  await page.waitForTimeout(900);
  assert.equal(await page.evaluate(() => fetch('/api/draft?key=new').then((r) => r.json()).then((r) => r.data)), null);
  await page.evaluate(() => { location.hash = '#/all'; });
});

test('in a medium window the drawer opens with every row where its icon was, and the menu button closes it', async () => {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.waitForTimeout(350);
  const rows = () => page.locator('.sidebar .nav-item').evaluateAll((all) => Object.fromEntries(all.map((e) => {
    const [row, icon] = [e, e.querySelector('.icon')].map((x) => x.getBoundingClientRect());
    return [e.querySelector('.nav-label').textContent, [row.top + row.height / 2, icon.left + icon.width / 2]];
  })));
  const menu = page.locator('.topbar-start > .icon-button');
  const icons = await rows();
  await page.screenshot({ path: path.join(import.meta.dirname, '../../test-results/drawer-closed.png') });
  await menu.click();
  await page.waitForTimeout(600); // the slide
  assert.equal(await page.locator('.shell.nav-open').count(), 1);
  const open = await rows();
  await page.screenshot({ path: path.join(import.meta.dirname, '../../test-results/drawer.png') });
  const moved = Object.entries(icons).map(([name, [y, x]]) => [name, Math.round(open[name][0] - y), Math.round(open[name][1] - x)]).filter(([name, y, x]) => Math.abs(y) > 1 || (Math.abs(x) > 1 && name !== 'Unfiled')); // folders sit further in: room for the tree's arrows
  await menu.click(); // the same place again
  await page.locator('.shell.slim').waitFor();
  if (size) await page.setViewportSize(size);
  assert.deepEqual(moved, []);
});

test('Compose mail starts at the edge of the list at every width, whether the sidebar is open or collapsed', async () => {
  const size = page.viewportSize();
  const off = async () => (await page.locator('.topbar .compose').boundingBox()).x - (await page.locator('.queue').boundingBox()).x;
  const measured = {};
  await page.mouse.move(600, 400);
  for (const width of [900, 1000, 1179, 1180, 1400]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(350); // the button's own transition
    measured[width] = Math.round(await off());
    await page.screenshot({ path: path.join(import.meta.dirname, `../../test-results/topbar-${width}.png`), clip: { x: 0, y: 0, width, height: 160 } });
  }
  await page.locator('.topbar-start > .icon-button').click(); // collapsed
  await page.waitForTimeout(350);
  measured.collapsed = Math.round(await off());
  assert.equal(await page.locator('.shell.slim').count(), 1);
  await page.locator('.topbar-start > .icon-button').click();
  if (size) await page.setViewportSize(size);
  assert.ok(Object.values(measured).every((x) => Math.abs(x) <= 2), JSON.stringify(measured));
});

test('Compose mail is a circle with an icon, and opens into a pill with its label on hover', async () => {
  const compose = page.locator('.topbar .compose');
  await page.mouse.move(600, 400);
  await page.waitForTimeout(400);
  const circle = await compose.boundingBox();
  assert.ok(Math.abs(circle.width - circle.height) < 2 && circle.height <= 44, `Compose is a circle until hovered: ${circle.width}x${circle.height}`);
  await compose.hover();
  await page.waitForFunction(() => { // fully open: no longer growing
    const { width } = document.querySelector('.topbar .compose').getBoundingClientRect();
    const still = width > 100 && width === globalThis.composeWidth;
    globalThis.composeWidth = width;
    return still;
  }, null, { polling: 100, timeout: 5000 });
  const pill = await compose.boundingBox();
  assert.ok(pill.width > circle.width * 2.5 && pill.height === circle.height && await compose.evaluate((e) => getComputedStyle(e).borderRadius) === '9999px', `hover opens it into a pill: ${pill.width}px`);
  assert.equal(await compose.getByText('Compose mail').evaluate((e) => getComputedStyle(e).opacity), '1');
  await page.mouse.move(600, 400);
});

test('groups and tags are put in the agent’s own order: drag in the sidebar, or Move up / Move down; it is kept', async () => {
  const api = (method, path, body) => page.evaluate(([m, p, b]) => fetch(`/api/${p}`, { method: m, body: b && JSON.stringify(b), headers: b ? { 'Content-Type': 'application/json' } : {} }).then((r) => r.json()), [method, path, body]);
  const made = [];
  for (const name of ['Order one', 'Order two', 'Order three']) made.push((await api('POST', 'tags', { name, color: 'blue' })).id);
  await page.reload();
  const tagNames = () => page.locator('.tag-list:not(.group-list) li[data-id] .nav-label').allTextContents();
  const mine = async () => (await tagNames()).filter((n) => n.startsWith('Order '));
  const kept = async () => (await api('GET', 'tags')).items.map((tag) => tag.name).filter((n) => n.startsWith('Order '));
  /** Shown in the sidebar, and saved. */
  const ordered = async (...names) => { await settles(mine, names, 'in the sidebar'); await settles(kept, names, 'on the server'); };
  await page.locator('.tag-list:not(.group-list) li[data-id]').first().waitFor();
  assert.deepEqual(await mine(), ['Order one', 'Order three', 'Order two'], 'by name at first');

  const row = (name) => page.locator('.tag-list:not(.group-list) li[data-id]', { hasText: name });
  await row('Order two').dragTo(row('Order one'), { targetPosition: { x: 40, y: 2 } }); // upper half: before it
  await ordered('Order two', 'Order one', 'Order three');

  await row('Order two').dragTo(row('Order three'), { targetPosition: { x: 40, y: 20 } }); // lower half: after it
  await ordered('Order one', 'Order three', 'Order two');

  await page.reload();
  await page.locator('.tag-list:not(.group-list) li[data-id]').first().waitFor();
  assert.deepEqual(await mine(), ['Order one', 'Order three', 'Order two'], 'kept after a reload');

  // The menu does the same for keyboards.
  await row('Order two').hover();
  await row('Order two').getByRole('button', { name: /Options for tag/ }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).or(page.getByRole('button', { name: 'Move up' })).click();
  await ordered('Order one', 'Order two', 'Order three');

  // The sidebar was being read again when the row was dropped: that late answer, with the old order, changes nothing.
  let answer; let asked;
  const late = new Promise((resolve) => { answer = resolve; });
  const reading = new Promise((resolve) => { asked = resolve; });
  const hold = async (route) => { if (route.request().method() !== 'GET') return route.continue(); const response = await route.fetch(); asked(); await late; return route.fulfill({ response }); };
  await page.route('**/api/tags', hold, { times: 1 });
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'While dragging', text: 'x' });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await reading;
  await row('Order three').dragTo(row('Order one'), { targetPosition: { x: 40, y: 2 } });
  await ordered('Order three', 'Order one', 'Order two');
  await page.evaluate(() => {
    globalThis.orders = new Set();
    new MutationObserver(() => globalThis.orders.add([...document.querySelectorAll('.tag-list:not(.group-list) li[data-id] .nav-label')].map((e) => e.textContent).filter((n) => n.startsWith('Order ')).join())).observe(document.querySelector('.sidebar'), { childList: true, subtree: true });
  });
  answer();
  await page.waitForFunction(() => globalThis.orders.size > 0);
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => [...globalThis.orders]), ['Order three,Order one,Order two'], 'never the old order again');

  // Groups too.
  const groupNames = () => page.locator('.group-list li[data-id] .nav-label').allTextContents();
  const [firstGroup, ...others] = await groupNames();
  const lastGroup = others.at(-1);
  await page.locator('.group-list li[data-id]', { hasText: lastGroup }).dragTo(page.locator('.group-list li[data-id]').first(), { targetPosition: { x: 40, y: 2 } });
  await page.waitForFunction((n) => document.querySelector('.group-list li[data-id] .nav-label')?.textContent === n, lastGroup);
  assert.deepEqual((await groupNames()).slice(0, 2), [lastGroup, firstGroup]);
  await page.reload();
  await page.locator('.group-list li[data-id]').first().waitFor();
  assert.equal((await groupNames())[0], lastGroup, 'kept after a reload');

  for (const id of made) await api('DELETE', `tags/${id}`);
  await page.evaluate(() => { location.hash = '#/all'; });
});

test('files attached to a new mail show the same type icons as the cards in a mail', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  await page.locator('.compose-dialog input[type=file][multiple]').setInputFiles([
    { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
    { name: 'sheet.xlsx', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('x') },
    { name: `${'8da55b3b716627ab1c884fcf0e7d550c'.repeat(4)}.bin`, mimeType: 'application/octet-stream', buffer: Buffer.from('x') },
  ]);
  const icons = page.locator('.compose-dialog .files .file-icon');
  await icons.nth(2).waitFor();
  assert.deepEqual(await icons.evaluateAll((els) => els.map((e) => [...e.classList].find((c) => c.startsWith('file-kind-')))), ['file-kind-image', 'file-kind-sheet', 'file-kind-other']);
  for (const el of await icons.all()) assert.ok((await el.locator('.icon').boundingBox()).width > 10, 'the icon is drawn');
  // Attach files and the chosen files sit between the Subject and the message.
  const top = async (locator) => (await locator.boundingBox()).y;
  const attach = page.locator('.compose-dialog').getByRole('button', { name: 'Attach files' });
  const places = [await top(page.getByRole('combobox', { name: 'Subject' }).or(page.getByRole('textbox', { name: 'Subject' }))), await top(attach), await top(icons.first()), await top(page.getByRole('textbox', { name: 'Message' }))];
  assert.deepEqual(places, places.toSorted((a, b) => a - b), 'Subject, Attach files, the files, the message');
  assert.equal(await attach.locator('.icon-attach').count(), 1);
  // Outlined rows of one size, however long a name is; Remove stays whole, at the right end.
  const rows = await page.locator('.compose-dialog .files li').evaluateAll((els) => els.map((li) => {
    const [row, remove] = [li, li.querySelector('.link')].map((e) => e.getBoundingClientRect());
    return [getComputedStyle(li).borderTopWidth, Math.round(row.width), Math.round(row.height), Math.round(remove.height), Math.round(row.right - remove.right)].join();
  }));
  assert.equal(new Set(rows).size, 1, `the rows are alike: ${rows.join(' | ')}`);
  assert.match(rows[0], /^1px,/);
  await page.getByRole('button', { name: 'Remove logo.svg' }).click();
  assert.equal(await icons.count(), 2);
  await discard();
});

test('appearance: the theme can follow Windows or macOS; the list can be compact; text size scales the whole screen', async () => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openSettings('Appearance');
  await page.getByRole('radio', { name: /Same as (Windows|macOS)/ }).check();
  await page.getByRole('combobox', { name: 'List density' }).selectOption('compact');
  const compose = page.locator('.topbar .compose');
  assert.equal(await page.locator('nav .compose').count(), 0, 'Compose mail is in the top bar, not the sidebar');
  assert.ok((await compose.boundingBox()).height <= 44 && await compose.evaluate((e) => getComputedStyle(e).borderRadius) === '9999px', 'Compose is round');
  const first = page.locator('nav .small-item').first();
  const size = async () => [(await first.boundingBox()).height, await first.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))];
  await page.getByRole('combobox', { name: 'Text size' }).selectOption('normal');
  await page.getByRole('combobox', { name: 'Sidebar spacing' }).selectOption('compact');
  const normal = await size();
  // Sidebar spacing: Compact is the default; Tightest packs the sidebar closer, and the choice is on <html>.
  const category = page.locator('nav .category').first();
  const compactRows = [normal[0], (await category.boundingBox()).height];
  assert.ok(compactRows[0] < 44 && compactRows[1] < 40, `Compact: Compose ${compactRows[0]}px, a category ${compactRows[1]}px`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.sidebar), 'compact');
  const heights = await page.locator('nav .category, nav .all-mail, nav .small-item, nav .tag-item').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height)));
  assert.ok(heights.length > 8 && new Set(heights).size === 1, `every sidebar row has the same height: ${[...new Set(heights)]}`);
  await page.getByRole('combobox', { name: 'Sidebar spacing' }).selectOption('tightest');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.sidebar), 'tightest');
  assert.ok((await size())[0] < compactRows[0] && (await category.boundingBox()).height < compactRows[1], 'Tightest is shorter still');
  await page.getByRole('combobox', { name: 'Sidebar spacing' }).selectOption('compact');
  // List layout: One line puts sender, subject and date on a single line.
  const row = page.locator('.rows a.row').first();
  const twoLines = (await row.boundingBox()).height;
  await page.getByRole('combobox', { name: 'List layout' }).selectOption('one');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.layout), 'one');
  const oneLine = await row.evaluate((el) => {
    const mid = (q) => { const r = el.querySelector(q).getBoundingClientRect(); return r.top + r.height / 2; };
    return { height: el.getBoundingClientRect().height, who: mid('.row-who'), subject: mid('.row-subject') };
  });
  assert.ok(oneLine.height < 48 && oneLine.height < twoLines, `One line is shorter: ${oneLine.height}px, was ${twoLines}px`);
  assert.ok(Math.abs(oneLine.who - oneLine.subject) < 2, 'sender and subject share a line');
  await page.getByRole('combobox', { name: 'List layout' }).selectOption('two');
  await page.getByRole('combobox', { name: 'Text size' }).selectOption('xsmall');
  const xsmall = await size();
  assert.ok(xsmall[0] < normal[0] && xsmall[1] < normal[1], `extra small text makes the buttons smaller too: ${xsmall} vs ${normal}`);
  await page.getByRole('combobox', { name: 'Text size' }).selectOption('large');
  const large = await size();
  assert.ok(large[0] > normal[0] && large[1] > normal[1], `large text makes the buttons bigger too: ${large} vs ${normal}`);
  const look = () => page.evaluate(() => ({ ...document.documentElement.dataset }));
  const rest = { showGroups: 'on', showFolders: 'on', showTags: 'on', support: 'on', contrast: 'off', mark: 'yellow' }; // not touched here
  assert.deepEqual(await look(), { ...rest, theme: 'dark', density: 'compact', layout: 'two', sidebar: 'compact', text: 'large' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light'); // follows the system while the app is open
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.text === 'small');
  assert.deepEqual(await look(), { ...rest, theme: 'light', density: 'compact', layout: 'two', sidebar: 'tightest', text: 'small' }, 'Cancel puts it all back');
});

test('a select field opens a list like the menus, with the mouse and the keys; Escape closes only the list', async () => {
  await openSettings('Appearance');
  const size = page.getByRole('combobox', { name: 'Text size' });
  const open = () => size.evaluate((e) => e.matches(':open'));
  const was = await size.inputValue();
  await size.click();
  await settles(open, true);
  assert.deepEqual(await size.evaluate((e) => [getComputedStyle(e, '::picker(select)').appearance, getComputedStyle(e.options[0]).borderRadius]), ['base-select', await page.locator('dialog[open] button').last().evaluate((e) => getComputedStyle(e).borderRadius)]);
  await page.keyboard.press('Escape');
  await settles(open, false);
  assert.deepEqual([await page.locator('dialog[open]').count(), await size.inputValue()], [1, was]);
  await size.click();
  await size.locator('option[value="large"]').click();
  await settles(() => size.inputValue(), 'large');
  await page.keyboard.press('Space');
  await settles(open, true);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await settles(() => size.inputValue(), 'normal');
  assert.equal(await page.locator('dialog[open]').count(), 1, 'Enter chooses, it does not save Settings');
  await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('dialog.settings').waitFor({ state: 'detached' });
});

test('the dark theme is chosen in Settings and kept after a reload', async () => {
  await openSettings('Appearance');
  await page.getByRole('radio', { name: /Dark/ }).check();
  assert.equal(await page.locator('input[name="theme"][value="light"]').evaluate((el) => getComputedStyle(el).borderRadius), '50%', 'radio buttons are round');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('heading', { name: 'All mail' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await page.mouse.move(5, 5);
  const box = page.locator('.rows .pick').first();
  const drawn = () => box.evaluate((el) => { const s = getComputedStyle(el); return [s.appearance, s.backgroundColor, s.borderTopColor]; });
  assert.deepEqual(await drawn(), ['none', 'rgba(0, 0, 0, 0)', 'rgb(147, 164, 184)'], 'an empty box is an outline, not a grey fill');
  await box.check();
  assert.equal((await drawn())[0], 'auto', 'a ticked one is the usual blue box');
  const some = page.locator('.list-tools input[type="checkbox"]');
  assert.equal(await some.evaluate((el) => { const was = el.indeterminate; el.indeterminate = true; const scheme = getComputedStyle(el).colorScheme; el.indeterminate = was; return scheme; }), 'light', 'some ticked: a white dash');
  await box.uncheck();
  await openSettings('Notifications');
  await page.locator('#notify-enabled').uncheck();
  assert.deepEqual(await page.locator('.notify-options').evaluate((el) => [getComputedStyle(el).opacity, ...new Set([...el.querySelectorAll('select, input, button')].map((x) => getComputedStyle(x).opacity))]), ['0.5', '1'], 'what is off is faded once');
  await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('dialog.settings').waitFor({ state: 'detached' });
});

test('High contrast is off until chosen in Settings, works in both themes, and is kept after a reload', async () => {
  const look = () => page.evaluate(() => { const { contrast, theme } = document.documentElement.dataset; return { contrast, theme, text: getComputedStyle(document.body).color }; });
  const before = await look();
  assert.equal(before.contrast, 'off');
  await openSettings('Appearance');
  const box = page.getByRole('checkbox', { name: 'High contrast' });
  assert.equal(await box.isChecked(), false);
  await page.getByRole('radio', { name: /^Light/ }).check();
  await box.check();
  await settles(look, { contrast: 'on', theme: 'light', text: 'rgb(0, 0, 0)' }, 'it shows at once');
  await page.getByRole('radio', { name: /^Dark/ }).check();
  await settles(look, { contrast: 'on', theme: 'dark', text: 'rgb(255, 255, 255)' }, 'the dark theme has its own');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await settles(look, before, 'Cancel puts it back');

  await openSettings('Appearance');
  await box.check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('heading', { name: 'All mail' }).waitFor();
  assert.equal((await look()).contrast, 'on');
  await openSettings('Appearance');
  await box.uncheck();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await settles(look, before, 'and off again');
});

test('the window shows the app from its own server on 127.0.0.1', async () => {
  assert.match(new URL(page.url()).origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(await page.evaluate(async () => (await fetch('/api/health')).status), 200);
});

test('Help → Developer tools opens the inspector', async () => {
  const opened = await electronApp.evaluate(async ({ Menu, BrowserWindow }) => {
    const help = Menu.getApplicationMenu().items.find((i) => i.label === 'Help');
    const item = help.submenu.items.find((i) => i.label === 'Developer tools');
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    item.click(undefined, BrowserWindow.getAllWindows()[0], contents);
    for (let i = 0; i < 50 && !contents.isDevToolsOpened(); i += 1) await new Promise((r) => setTimeout(r, 100));
    const open = contents.isDevToolsOpened();
    contents.closeDevTools();
    return open;
  });
  assert.equal(opened, true);
});

test('a very long sender shortens with … and never makes the list scroll sideways', async () => {
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.locator('.row-who').first().waitFor();
  const widths = await page.evaluate(() => {
    document.querySelector('.row-who').textContent = 'customer.support.notifications.automated.no-reply.department-of-finance@very-long-subdomain.example-client-company.co.th';
    const rows = document.querySelector('.rows');
    return { scroll: rows.scrollWidth, client: rows.clientWidth };
  });
  assert.ok(widths.scroll <= widths.client, `list is ${widths.scroll}px wide in ${widths.client}px`);
});

test('the open conversation fills the reading pane: no empty strip on the right', async () => {
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('link', { name: /Report is blank/ }).click();
  await page.locator('.turn').first().waitFor();
  const gaps = await page.evaluate(() => {
    const pane = document.querySelector('.reading');
    const inner = pane.getBoundingClientRect().right - (pane.offsetWidth - pane.clientWidth);
    return [...document.querySelectorAll('.turn')].map((t) => Math.round(inner - t.getBoundingClientRect().right));
  });
  assert.ok(gaps.length > 1 && gaps.every((g) => g === gaps[0] && g <= 40), `space on the right of each mail: ${gaps}`);
});

test('the sorting rules are in Settings and on the sidebar categories', async () => {
  const done = page.locator('nav').getByRole('link', { name: /^Done/ });
  assert.match(await done.getAttribute('title'), /^Done\nThe last turn is our reply, 14 or more days ago\.\nOr you moved it here by hand/);
  await openSettings('Sorting');
  const rules = page.getByRole('group', { name: 'How mail is sorted' });
  await rules.getByText('No turns at all.').waitFor();
  assert.deepEqual(await rules.locator('.rules strong').allTextContents(), ['Other', 'New', 'Waiting for Respond', 'Done', 'Responded']);
  await rules.getByText(/a newer reply from you, to Responded/).waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('the New and Waiting for Respond counts in the sidebar are white on a red circle', async () => {
  for (const key of ['new', 'waiting']) { // Urgent: payroll is new; Fetched by hand came back from snooze to Waiting
    const count = page.locator(`nav a[href="#/${key}"] .count`);
    await page.waitForFunction((k) => Number(document.querySelector(`nav a[href="#/${k}"] .count`).textContent) > 0, key);
    const look = await count.evaluate((e) => { const s = getComputedStyle(e); return [s.color, s.backgroundColor, s.borderRadius]; });
    assert.deepEqual(look, ['rgb(255, 255, 255)', 'rgb(223, 27, 65)', '9999px'], key);
  }
  assert.equal(await page.locator('nav a[href="#/done"] .count').evaluate((e) => getComputedStyle(e).backgroundColor), 'rgba(0, 0, 0, 0)', 'the other counts stay quiet');
});

test('on a Mac, closing the window keeps the app in the Dock, still signed in', { skip: process.platform !== 'darwin' }, async () => {
  const visible = () => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.deepEqual(await visible(), [false], 'the window is hidden, not closed');
  await electronApp.evaluate(({ app }) => app.emit('activate')); // a click on the Dock icon
  assert.deepEqual(await visible(), [true]);
  await page.locator('nav').getByRole('link', { name: /^Waiting for Respond/ }).waitFor();
});

test('a spinner shows while signing in and while the list waits for the mail server', async () => {
  const slow = (ms) => async (route) => { await new Promise((r) => setTimeout(r, ms)); await route.continue(); };
  // The list: a spinner at once, the longer explanation only after 2 s.
  await page.route('**/api/conversations?category=done*', slow(3500));
  await page.evaluate(() => { location.hash = '#/done'; });
  const wait = page.locator('.rows .waiting-row');
  await wait.locator('.spinner').waitFor();
  assert.equal(await wait.locator('.slow').isVisible(), false, 'a quick load shows no explanation');
  await wait.getByText('Getting your mail from the mail server.').waitFor({ timeout: 3000 });
  await wait.waitFor({ state: 'detached', timeout: 5000 });
  await page.unroute('**/api/conversations?category=done*');

  // Sign-in: a spinner in the button while the mail server checks the password.
  await page.getByRole('button', { name: /^Account/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.route('**/api/session', (route) => (route.request().method() === 'POST' ? slow(1500)(route) : route.continue()));
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const busy = page.locator('button[aria-busy="true"]');
  await busy.locator('.spinner').waitFor();
  assert.equal(await busy.textContent(), 'Signing in…');
  assert.equal(await busy.evaluate((b) => getComputedStyle(b).opacity), '1', 'the busy button is not faded like a disabled one');
  await page.locator('nav').getByRole('link', { name: /^Waiting for Respond/ }).waitFor();
  await page.unroute('**/api/session');
});

test('Sign me in automatically: the app signs in by itself after a restart, with no time limit, until Sign out', async () => {
  const file = path.join(dir, 'remember.json');
  const signOut = async () => {
    await page.getByRole('button', { name: /^Account/ }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByLabel('Email').waitFor();
  };
  const restart = async () => { await electronApp.close(); await launch(); };
  const inbox = () => page.locator('nav').getByRole('link', { name: /^Waiting for Respond/ }).waitFor();

  await signOut();
  assert.equal(await page.getByLabel('Sign me in automatically').isChecked(), false, 'unticked unless the agent ticks it');
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('Sign me in automatically').check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await inbox();
  assert.ok(existsSync(file));
  assert.ok(!readFileSync(file, 'utf8').includes(PASSWORD), 'the password is encrypted on disk');

  // What was chosen in Settings is kept too: the page's storage belongs to its address, so the port must stay the same.
  const look = () => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, density: document.documentElement.dataset.density, origin: location.origin }));
  const original = await look();
  await openSettings('Appearance');
  await page.getByRole('radio', { name: /Dark/ }).check();
  await page.getByRole('combobox', { name: 'List density' }).selectOption('comfortable');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  const chosen = { theme: 'dark', density: 'comfortable', origin: original.origin };
  assert.deepEqual(await look(), chosen);

  await restart();
  await inbox(); // no sign-in form
  assert.deepEqual(await look(), chosen, 'the settings are kept after a restart');

  // Settings: the password is kept, with no expiry option.
  await openSettings('Account and data');
  const box = page.getByRole('group', { name: 'Sign-in on this PC' });
  await box.getByText(`Your password is remembered for ${ANN}`).waitFor();
  assert.equal(await box.getByLabel(/Forget my password after/).count(), 0, 'no expiry option');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // A year without the app (an old file with lastActive): still signed in.
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), lastActive: Date.now() - 365 * 86_400_000 }));
  await restart();
  await inbox();
  assert.ok(existsSync(file));

  // Sign out forgets it.
  await signOut();
  assert.equal(existsSync(file), false);
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await inbox();
});

test('Thai: the sign-in screen and Settings switch the language; dates use Buddhist or Gregorian years', async () => {
  const year = new Date().getFullYear();
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('link', { name: /Report is blank/ }).click();
  await page.locator('.turn-head time').first().waitFor();
  const opened = await page.evaluate(() => location.hash);
  await openSettings('General');
  await page.getByLabel('Language', { exact: true }).selectOption('th');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('nav').getByRole('link', { name: /^รอตอบกลับ/ }).waitFor(); // the page reloads in Thai, still signed in
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'th');
  assert.equal(await page.evaluate(() => location.hash), opened);
  await page.locator('.turn-head time').first().waitFor();
  assert.match(await page.locator('.turn-head time').first().textContent(), new RegExp(String(year + 543)), 'Buddhist years in Thai');

  await openSettings('ทั่วไป', 'การตั้งค่า');
  await page.getByLabel('ปีในวันที่').selectOption('gregory');
  await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await page.waitForFunction((y) => document.querySelector('.turn-head time')?.textContent.includes(String(y)), year);

  // The sign-in screen has its own switch, so English is one click away before signing in.
  await page.getByRole('button', { name: /^บัญชี/ }).click();
  await page.getByRole('button', { name: 'ออกจากระบบ' }).click();
  await page.getByRole('heading', { name: 'เข้าสู่ระบบ' }).waitFor();
  await page.getByRole('button', { name: 'English' }).click();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'New', exact: true }).waitFor();
});

test('Update Version: one click installs the new release and the agent stays signed in, without Remember me', async () => {
  // A stand-in for GitHub: the latest release and its file for this PC.
  const { version: current } = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../package.json'), 'utf8'));
  const installer = Buffer.from('a new eUnite Inbox');
  const feed = { version: '9.9.9', body: installer };
  const name = (v) => (process.platform === 'darwin' ? `eUnite-Inbox-${v}-${process.arch}-mac.zip` : `eUnite-Inbox-Setup-${v}.exe`);
  const github = createServer((req, res) => {
    const base = `http://127.0.0.1:${github.address().port}`;
    if (req.url.endsWith('/releases/latest')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ tag_name: `v${feed.version}`, body: 'Notes', html_url: `${base}/release`, assets: [{
        name: name(feed.version), size: installer.length, digest: `sha256:${createHash('sha256').update(installer).digest('hex')}`, browser_download_url: `${base}/file`,
      }] }));
    } else if (feed.hold) { res.write(feed.body.subarray(0, 9)); feed.hold.then(() => res.end(feed.body.subarray(9))); // half of it, the rest when the test says so
    } else res.end(feed.body);
  });
  await new Promise((resolve) => github.listen(0, '127.0.0.1', resolve));
  const env = { EUNITE_INBOX_UPDATE_FEED: `http://127.0.0.1:${github.address().port}`, EUNITE_INBOX_UPDATE_DRY: '1' };
  const remembered = path.join(dir, 'remember.json');
  const handoff = path.join(dir, 'handoff.json');
  const inbox = () => page.locator('nav').getByRole('link', { name: /^Waiting for Respond/ }).waitFor();
  try {
    await electronApp.close();
    await launch(env);
    await page.getByLabel('Email').fill(ANN);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await inbox();
    assert.equal(existsSync(remembered), false, 'Remember me is off');

    // Settings shows this version and the new one.
    await openSettings('Version');
    const box = page.getByRole('group', { name: 'Version' });
    await box.getByText(`eUnite Inbox ${current}`).waitFor();
    await box.getByText('Version 9.9.9 is out.').waitFor();

    // View changelog opens over Settings; this version comes first. × and Escape close only the changelog.
    const shots = path.join(import.meta.dirname, '../../test-results');
    const log = page.getByRole('dialog', { name: 'Changelog' });
    const settings = page.locator('dialog.settings[open]');
    await box.getByRole('button', { name: 'View changelog' }).click();
    assert.equal(await log.getByRole('heading', { level: 3 }).first().textContent(), `Version ${current}This version`);
    assert.equal(await log.locator('.this-version').count(), 1);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shots, 'changelog.png') });
    await page.keyboard.press('End');
    await log.getByRole('heading', { name: 'Version 0.12.0' }).waitFor();
    await settles(() => log.locator('.changelog-list').evaluate((e) => e.scrollTop > 0 && e.scrollWidth <= e.clientWidth), true, 'the keyboard scrolls it');
    assert.ok(await log.getByRole('button', { name: 'Close' }).evaluate((e) => e.getBoundingClientRect().top > 0), '× stays');
    await page.keyboard.press('Escape');
    await log.waitFor({ state: 'detached' });
    assert.equal(await settings.count(), 1, 'Settings is still open');
    await box.getByRole('button', { name: 'View changelog' }).click();
    await log.getByRole('button', { name: 'Close' }).click();
    await log.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Cancel' }).click();

    // A damaged download: an error, still signed in, and the button is back.
    const update = page.getByRole('button', { name: 'Update to 9.9.9' });
    await update.waitFor({ timeout: 30_000 }); // the top bar checks 10 s after start
    // In a narrow window it takes the place of the last fetch time, and never lies over the search box.
    const size = page.viewportSize();
    // Whatever the text size: with a large one it once covered the search at 900 to 1440px.
    const textSize = (value) => page.evaluate((v) => { document.documentElement.dataset.text = v; }, value);
    for (const [width, both, text] of [[900, false, 'small'], [1279, false, 'small'], [1280, true, 'small'], [900, false, 'larger'], [1280, false, 'larger'], [1440, false, 'larger']]) {
      await page.setViewportSize({ width, height: 800 });
      await textSize(text);
      assert.equal(await page.locator('.last-fetch').isVisible(), both, `last fetch at ${width}px, ${text} text`);
      const [compose, search, pill] = [await page.locator('.compose').boundingBox(), await page.locator('.search').boundingBox(), await update.boundingBox()];
      assert.ok(pill.x >= search.x + search.width && search.x >= compose.x + compose.width, `the search has its own place at ${width}px, ${text} text`);
      assert.ok(search.width >= 300, `and room to type: ${search.width}px at ${width}px, ${text} text`);
    }
    await textSize('small');
    await page.setViewportSize(size ?? { width: 1280, height: 800 });
    feed.body = Buffer.from('a new eUnite Inbos');
    await update.click();
    await page.locator('#toast').getByText('The download was damaged. Try again.').waitFor();
    await update.waitFor();
    assert.equal(existsSync(handoff), false, 'no hand-over without a good download');

    // The good one: the app quits to install, and starts again signed in.
    feed.body = installer;
    let rest;
    feed.hold = new Promise((resolve) => { rest = resolve; });
    const exited = new Promise((resolve) => electronApp.process().once('exit', resolve));
    await update.click();
    await page.locator('.topbar').getByRole('button', { name: 'Updating 50%' }).waitFor();
    rest();
    await exited;
    assert.ok(existsSync(handoff), 'the signed-in agent is handed to the new version');
    assert.ok(!readFileSync(handoff, 'utf8').includes(PASSWORD), 'encrypted');
    await launch(env);
    await inbox(); // no sign-in form
    assert.equal(existsSync(handoff), false, 'used once');
    assert.equal(existsSync(remembered), false, 'Remember me is still off');

    // Nothing newer: Settings says so after Check for update.
    feed.version = current;
    await openSettings('Version');
    await page.getByRole('button', { name: 'Check for update' }).click();
    await page.getByRole('group', { name: 'Version' }).getByText('You have the newest version.').waitFor();
    await page.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    github.close();
  }
});

test('keywords of a group: added in its dialog, and marked in the subject, the mail and the file names of its mails only', async () => {
  const html = '<p>Where is my <b>holiday</b> pay? Holidays are near.</p><p>holiday</p><p>pay</p>';
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'About Holiday Pay', html, messageId: '<hp1@client.test>', attachments: [{ filename: 'holiday_pay.pdf', content: 'x' }] });
  await deliver(mail, ANN, 'INBOX', { from: 'lee@else.test', to: ANN, subject: 'Other holiday pay', text: 'holiday pay', messageId: '<hp2@else.test>' });
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.getByRole('link', { name: /Other holiday pay/ }).waitFor();
  await page.getByRole('button', { name: 'New group' }).click();
  const choice = page.getByRole('group', { name: 'Show a conversation when' });
  await page.getByLabel('Keywords', { exact: true }).first().fill('holiday pay');
  await page.keyboard.press('Enter');
  assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'holiday pay');
  assert.equal(await choice.isVisible(), false, 'nothing to choose yet');
  await page.getByLabel('Domains and addresses').fill('@client.test');
  await page.keyboard.press('Enter');
  assert.equal(await choice.getByRole('radio', { name: /and has a keyword/ }).isChecked(), true);
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByRole('heading', { name: 'holiday pay' }).waitFor();
  await page.locator('.rows').getByRole('link', { name: /About Holiday Pay/ }).click();
  await page.locator('.attachment-name mark').waitFor();
  const marked = () => page.evaluate(() => ({
    subject: [...document.querySelectorAll('.thread h1 mark')].map((m) => m.textContent), files: [...document.querySelectorAll('.attachment-name mark')].map((m) => m.textContent),
    text: [...document.querySelector('.paper iframe').contentWindow.CSS.highlights.get('keyword') ?? []].map(String),
  }));
  assert.deepEqual(await marked(), { subject: ['Holiday Pay'], files: ['holiday_pay'], text: ['holiday pay'] }, 'over bold text, not over two paragraphs');
  assert.equal(await page.locator('.thread h1').textContent(), 'About Holiday Pay');
  assert.equal(await page.locator('.rows').getByRole('link', { name: /Other holiday pay/ }).count(), 0, 'both must fit');

  // The group changes while the mail is open: the marks follow, and the mail does not load again.
  await page.evaluate(() => { document.querySelector('.paper iframe').contentWindow.same = true; });
  await page.getByRole('button', { name: 'Options for group holiday pay' }).click();
  await page.getByRole('button', { name: 'Edit group' }).click();
  await page.getByLabel('Keywords', { exact: true }).first().fill('holidays');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await settles(async () => (await marked()).text, ['holiday pay', 'Holidays']);
  assert.equal(await page.evaluate(() => document.querySelector('.paper iframe').contentWindow.same), true);

  // The highlight colour: tried at once, also in the open mail; Cancel puts it back, Save keeps it.
  const colours = () => page.evaluate(() => { const page_ = document.querySelector('.paper iframe').contentDocument; return [getComputedStyle(document.querySelector('.thread h1 mark')).backgroundColor, getComputedStyle(page_.body, '::highlight(keyword)').backgroundColor]; });
  const both = (colour) => [colour, colour];
  assert.deepEqual(await colours(), both('rgb(253, 230, 138)'));
  for (const button of ['Cancel', 'Save']) {
    await openSettings('Appearance');
    await page.getByRole('group', { name: 'Highlight colour' }).getByRole('radio', { name: 'Green' }).check({ force: true });
    await settles(colours, both('rgb(134, 239, 172)'), 'at once');
    await page.getByRole('button', { name: button, exact: true }).click();
    await settles(colours, both(button === 'Save' ? 'rgb(134, 239, 172)' : 'rgb(253, 230, 138)'), button);
  }

  // A mail that is not in the group has no marks, whatever is in it.
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.locator('.rows').getByRole('link', { name: /Other holiday pay/ }).click();
  await page.locator('.thread h1', { hasText: 'Other holiday pay' }).waitFor();
  assert.deepEqual(await marked(), { subject: [], files: [], text: [] });
  await page.getByRole('button', { name: 'Options for group holiday pay' }).click();
  await page.getByRole('button', { name: 'Delete group' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete group' }).click();
  await page.waitForFunction(() => !document.querySelector('dialog')); // Settings may still be fading out
});

test('the header stays at the top of the reading pane; in a small window only Back and the subject do', async () => {
  const size = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const subject = `Long talk ${'about the monthly payroll report '.repeat(12)}`.trim();
  const long = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join('\n\n');
  for (const [i, hoursAgo] of [[1, 2], [2, 1]]) await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: i === 1 ? subject : `Re: ${subject}`, messageId: `<long${i}@client.test>`, ...i === 2 && { inReplyTo: '<long1@client.test>', references: '<long1@client.test>' }, text: long }, { hoursAgo });
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('link', { name: /Long talk/ }).click();
  await page.locator('.turn-actions').nth(1).waitFor();
  const pane = page.locator('.reading');
  const top = (selector) => page.evaluate((s) => Math.round(document.querySelector(s).getBoundingClientRect().top - document.querySelector('.reading').getBoundingClientRect().top), selector);
  const scroll = (to) => pane.evaluate((e, y) => { e.scrollTop = y; }, to);
  const start = await top('.thread h1');
  await scroll(1500);
  assert.equal(await pane.evaluate((e) => e.scrollTop), 1500);
  const moved = start - await top('.thread h1');
  assert.ok(moved > 0 && moved <= 13, `the header stays, a little closer to the edge: ${moved}px`);
  assert.equal(await page.locator('.thread h1').evaluate((e) => Math.round(e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight))), 2, 'a long subject is two lines');
  assert.equal(await page.locator('.thread h1').getAttribute('title'), subject);
  await page.getByRole('button', { name: 'Mark done', exact: true }).click({ trial: true }); // nothing covers it
  const bottom = () => page.locator('.thread > header').evaluate((e) => Math.round((e.offsetHeight ? e : e.firstChild).getBoundingClientRect().bottom));

  // What is scrolled to is not behind the header: a button reached with the keyboard, the reply box.
  await scroll(100000);
  await page.locator('.turn-head').nth(1).focus();
  await page.keyboard.press('Shift+Tab');
  const focused = await page.evaluate(() => document.activeElement.getBoundingClientRect().top);
  assert.ok(focused >= await bottom(), `focus at ${focused}, header ends at ${await bottom()}`);
  await scroll(100000);
  await page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true }).click();
  await page.locator('.compose-top .composer').waitFor();
  await settles(async () => (await page.locator('.compose-top .composer').boundingBox()).y >= await bottom(), true, 'the reply box is below the header');
  await discard();

  await page.setViewportSize({ width: 800, height: 700 });
  await scroll(1500);
  assert.ok(await top('.back') >= 0 && await top('.thread h1') >= 0, 'Back and the subject stay');
  assert.ok(await top('.thread-actions') < 0, 'the buttons scroll away');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.locator('.reading').waitFor({ state: 'hidden' });
  await page.setViewportSize(size);
});

test('a new client mail lands on top of the open conversation, and Collapse all keeps the newest open', async () => {
  await page.evaluate(() => { location.hash = '#/all'; });
  await page.getByRole('link', { name: /Report is blank/ }).click();
  const turns = page.locator('.turns > .turn');
  await turns.nth(1).waitFor();
  const before = await turns.count(); // earlier tests add replies of their own
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Re: Report is blank', inReplyTo: '<blank@client.test>', references: '<blank@client.test>', text: 'Still blank today.' });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.waitForFunction((n) => document.querySelectorAll('.turns > .turn').length === n + 1, before);
  assert.match(await turns.nth(0).locator('.turn-head').textContent(), /^Kim Lee/);
  assert.equal(await turns.nth(0).locator('.turn-head').getAttribute('aria-expanded'), 'true');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Collapse all' }).click();
  assert.deepEqual(await turns.locator('.turn-head').evaluateAll((heads) => heads.map((b) => b.getAttribute('aria-expanded'))), ['true', ...Array(before).fill('false')], 'Collapse all keeps the newest open');
  await turns.nth(2).locator('.turn-head').click();
  assert.equal(await turns.nth(2).locator('.turn-head').getAttribute('aria-expanded'), 'true', 'a click opens an older one');
});
