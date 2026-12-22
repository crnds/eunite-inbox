// The desktop app as agents use it: Electron window, its own server, a local test mail server.
// EUNITE_INBOX_APP=<path to the built app's program> runs the same tests against a built app.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { startMailServer, deliver, PASSWORD } from '../tools/greenmail.js';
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
  // Record links the app hands to the default browser instead of opening them.
  await electronApp.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (url) => { globalThis.opened.push(url); }; });
  page = await electronApp.firstWindow();
}

/** Opens Settings on one of its sections (the list on the left; Settings remembers the last one, so always pick). */
async function openSettings(section, settings = 'Settings') {
  await page.getByRole('button', { name: settings, exact: true }).click();
  await page.getByRole('tab', { name: section, exact: true }).click();
}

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
  await page.getByRole('button', { name: 'Discard' }).click();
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
  await page.getByText('Last fetch: just now').waitFor();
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

test('new mail: suggested recipients, a draft that survives a reload, and saved replies', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  // Compose mail is a window of its own, not the reading pane: closing it keeps the draft and leaves the list as it was.
  const dialog = page.getByRole('dialog', { name: 'Compose mail' });
  await dialog.waitFor();
  assert.equal(await page.locator('.reading .composer').count(), 0, 'not in the reading pane');
  await page.getByLabel('Subject').fill('Kept when closed');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(() => !/\/new$/.test(location.hash)); // closing leaves the compose address
  await page.getByRole('link', { name: 'Compose mail' }).click();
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

  await page.getByRole('button', { name: 'Saved replies' }).click();
  await page.getByRole('button', { name: 'Save this message as a reply…' }).click();
  await page.getByLabel('Name').fill('Patience');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved reply added').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();

  await page.getByRole('link', { name: 'Compose mail' }).click();
  const message = page.getByRole('textbox', { name: 'Message' });
  await page.waitForTimeout(300);
  assert.equal((await message.innerText()).trim(), '', 'a discarded draft is gone');
  await page.getByRole('button', { name: 'Saved replies' }).click();
  await page.getByRole('button', { name: 'Patience' }).click();
  await message.getByText('Thanks for your patience.').waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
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
  await page.getByRole('button', { name: 'Discard' }).click();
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

test('the mail server\'s folders are listed small under the categories; delete goes to Trash', async () => {
  await deliver(mail, ANN, 'INBOX', { from: KIM, to: ANN, subject: 'Throw away', text: 'x', attachments: [{ filename: 'a.txt', content: 'first file' }, { filename: 'b.txt', content: 'second' }] });
  await page.getByRole('button', { name: 'Fetch new mail' }).click();
  await page.locator('nav .folder-list').getByRole('link', { name: /^Inbox( \d|$)/ }).waitFor();
  await page.getByRole('link', { name: /Throw away/ }).click();

  await page.getByRole('button', { name: 'Preview a.txt' }).click();
  await page.locator('.preview-text', { hasText: 'first file' }).waitFor();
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
  await page.getByRole('button', { name: 'Small', exact: true }).click();
  assert.equal(await pasted.getAttribute('width'), '120');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await page.getByRole('link', { name: 'Compose mail' }).click();
  const preview = page.locator('.signature-preview');
  await preview.getByText('Ann Support').waitFor();
  assert.equal(await preview.locator('img').getAttribute('width'), '120');
  await page.getByRole('checkbox', { name: 'Add my signature' }).uncheck();
  await page.getByRole('button', { name: 'Discard' }).click();
});

test('a reply is signed even when the signature loads late or fails at first; unticking leaves it out', async () => {
  const sentSignature = async (arrange, act) => {
    let body = null;
    const capture = (route) => { body = route.request().postData(); return route.continue(); };
    await page.route('**/api/send', capture);
    await page.evaluate(() => { location.hash = '#/responded'; });
    await arrange();
    await page.getByRole('link', { name: /Report is blank/ }).click();
    await page.locator('.answer.offer').getByRole('button', { name: 'Reply', exact: true }).click();
    await page.getByLabel('Message').fill('Signed answer');
    await act();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    for (let i = 0; i < 100 && body === null; i += 1) await page.waitForTimeout(100);
    await page.unroute('**/api/send', capture);
    assert.ok(body, 'the mail was sent');
    return /name="signature"\r\n\r\n(true|false)/.exec(body)[1];
  };
  const reload = async () => { await page.reload(); await page.getByRole('link', { name: /Report is blank/ }).waitFor(); };

  // Normal: the preview shows, the mail is signed.
  assert.equal(await sentSignature(reload, () => page.locator('.signature-preview').getByText('Ann Support').waitFor()), 'true');

  // The signature cannot be read twice in a row: it is retried, then shown.
  let failures = 0;
  const flaky = (route) => (failures++ < 2 ? route.abort() : route.continue());
  await page.route('**/api/signature', flaky);
  assert.equal(await sentSignature(reload, () => page.locator('.signature-preview').getByText('Ann Support').waitFor()), 'true');
  assert.ok(failures >= 3, 'it tried again');
  await page.unroute('**/api/signature', flaky);

  // Send pressed at once, while the signature is still being fetched.
  const slow = async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); };
  await page.route('**/api/signature', slow);
  assert.equal(await sentSignature(reload, async () => {}), 'true');
  await page.unroute('**/api/signature', slow);

  // Always failing: the note shows and the mail is still signed (the server holds the signature).
  const dead = (route) => route.abort();
  await page.route('**/api/signature', dead);
  assert.equal(await sentSignature(reload, () => page.getByText('Your signature could not be loaded here').waitFor({ timeout: 10000 })), 'true');
  await page.unroute('**/api/signature', dead);

  // Left out by the agent.
  assert.equal(await sentSignature(reload, async () => {
    await page.locator('.signature-preview').getByText('Ann Support').waitFor();
    await page.getByRole('checkbox', { name: 'Add my signature' }).uncheck();
  }), 'false');
  await page.evaluate(() => { location.hash = '#/all'; });
});

test('Compose mail is a circle with an icon, and opens into a pill with its label on hover', async () => {
  const compose = page.locator('.topbar .compose');
  await page.mouse.move(600, 400);
  await page.waitForTimeout(400);
  const circle = await compose.boundingBox();
  assert.ok(Math.abs(circle.width - circle.height) < 2 && circle.height <= 44, `Compose is a circle until hovered: ${circle.width}x${circle.height}`);
  await compose.hover();
  await page.waitForTimeout(500);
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
  await page.locator('.tag-list:not(.group-list) li[data-id]').first().waitFor();
  assert.deepEqual(await mine(), ['Order one', 'Order three', 'Order two'], 'by name at first');

  const row = (name) => page.locator('.tag-list:not(.group-list) li[data-id]', { hasText: name });
  await row('Order two').dragTo(row('Order one'), { targetPosition: { x: 40, y: 2 } }); // upper half: before it
  await page.waitForFunction(async () => (await fetch('/api/tags').then((r) => r.json())).items.map((t) => t.name).filter((n) => n.startsWith('Order '))[0] === 'Order two');
  assert.deepEqual(await mine(), ['Order two', 'Order one', 'Order three']);

  await row('Order two').dragTo(row('Order three'), { targetPosition: { x: 40, y: 20 } }); // lower half: after it
  await page.waitForFunction(async () => (await fetch('/api/tags').then((r) => r.json())).items.map((t) => t.name).filter((n) => n.startsWith('Order ')).join() === 'Order one,Order three,Order two');
  assert.deepEqual(await mine(), ['Order one', 'Order three', 'Order two']);

  await page.reload();
  await page.locator('.tag-list:not(.group-list) li[data-id]').first().waitFor();
  assert.deepEqual(await mine(), ['Order one', 'Order three', 'Order two'], 'kept after a reload');

  // The menu does the same for keyboards.
  await row('Order two').hover();
  await row('Order two').getByRole('button', { name: /Options for tag/ }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).or(page.getByRole('button', { name: 'Move up' })).click();
  await page.waitForFunction(async () => (await fetch('/api/tags').then((r) => r.json())).items.map((t) => t.name).filter((n) => n.startsWith('Order ')).join() === 'Order one,Order two,Order three');
  assert.deepEqual(await mine(), ['Order one', 'Order two', 'Order three']);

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
    { name: 'notes.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('x') },
  ]);
  const icons = page.locator('.compose-dialog .files .file-icon');
  await icons.nth(2).waitFor();
  assert.deepEqual(await icons.evaluateAll((els) => els.map((e) => [...e.classList].find((c) => c.startsWith('file-kind-')))), ['file-kind-image', 'file-kind-sheet', 'file-kind-other']);
  for (const el of await icons.all()) assert.ok((await el.locator('.icon').boundingBox()).width > 10, 'the icon is drawn');
  await page.getByRole('button', { name: 'Remove logo.svg' }).click();
  assert.equal(await icons.count(), 2);
  await page.getByRole('button', { name: 'Discard' }).click();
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
  assert.deepEqual(await look(), { theme: 'dark', density: 'compact', layout: 'two', sidebar: 'compact', text: 'large' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light'); // follows the system while the app is open
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.text === 'small');
  assert.deepEqual(await look(), { theme: 'light', density: 'compact', layout: 'two', sidebar: 'tightest', text: 'small' }, 'Cancel puts it all back');
});

test('the dark theme is chosen in Settings and kept after a reload', async () => {
  await openSettings('Appearance');
  await page.getByRole('radio', { name: /Dark/ }).check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await page.getByRole('heading', { name: 'All mail' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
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

  await restart();
  await inbox(); // no sign-in form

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
    await page.getByRole('button', { name: 'Cancel' }).click();

    // A damaged download: an error, still signed in, and the button is back.
    const update = page.getByRole('button', { name: 'Update to 9.9.9' });
    await update.waitFor({ timeout: 30_000 }); // the top bar checks 10 s after start
    feed.body = Buffer.from('a new eUnite Inbos');
    await update.click();
    await page.locator('#toast').getByText('The download was damaged. Try again.').waitFor();
    await update.waitFor();
    assert.equal(existsSync(handoff), false, 'no hand-over without a good download');

    // The good one: the app quits to install, and starts again signed in.
    feed.body = installer;
    const exited = new Promise((resolve) => electronApp.process().once('exit', resolve));
    await update.click();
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
