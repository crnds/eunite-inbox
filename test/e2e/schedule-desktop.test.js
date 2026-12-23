// Schedule send in the desktop app's window, with the stand-in for Zimbra (test/tools/zimbra.js).
import test, { after, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { startMailServer, deliver, PASSWORD } from '../tools/greenmail.js';
import { startZimbra } from '../tools/zimbra.js';
import { desktopDataDir } from '../tools/desktop-dev.js';

const ANN = 'ann@team.test';
const KIM = 'kim@client.test';
const SHOTS = path.join(import.meta.dirname, '../../test-results/schedule');
let mail; let zimbra; let dir; let electronApp; let page;

before(async () => {
  mkdirSync(SHOTS, { recursive: true });
  mail = await startMailServer({ users: [ANN, KIM], offset: 24000 });
  zimbra = await startZimbra(mail);
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Payslip for December', text: 'Where is it?', messageId: '<payslip@client.test>' }, { hoursAgo: 2 });
  // As on a real Zimbra account, Sent is there before the first sign-in.
  await deliver(mail, ANN, 'Sent', { from: ANN, to: KIM, subject: 'Older mail', text: 'x', messageId: '<older@team.test>' }, { hoursAgo: 24 * 40, flags: ['\\Seen'] });
  dir = desktopDataDir(mail, ANN, { ZIMBRA_URL: zimbra.url });
  electronApp = await _electron.launch({ args: ['.'], env: { ...process.env, EUNITE_INBOX_DATA: dir, EUNITE_INBOX_UPDATE_FEED: 'http://127.0.0.1:9' } });
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => { w.setIgnoreMouseEvents(true); w.setFocusable(false); w.blur(); })); // as in desktop.test.js
  page = await electronApp.firstWindow();
  page.setDefaultTimeout(10_000);
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: /Payslip for December/ }).click();
});
after(async () => { await electronApp?.close(); zimbra?.stop(); mail?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }); });

const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
afterEach(async (t) => { if (!t.passed && page) { await shot(`failed-${t.name.slice(0, 30).replace(/\W+/g, '-')}`).catch(() => {}); } });
const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
/** In the date and time dialog: tomorrow at 9:00. `button`: the dialog's own button. */
async function tomorrow(button = 'Schedule send') {
  const nine = new Date(); nine.setDate(nine.getDate() + 1); nine.setHours(9, 0, 0, 0);
  await page.getByLabel('Date and time').fill(local(nine));
  await page.locator('dialog[open]', { has: page.locator('#chosen-time') }).getByRole('button', { name: button }).click();
}
/** Discard, and Discard again when the app asks whether to save what was written. `within`: the form's window. */
async function discard(within = page) {
  await within.getByRole('button', { name: 'Discard' }).click();
  const ask = page.locator('.ask-draft');
  if (await ask.count()) await ask.getByRole('button', { name: 'Discard' }).click();
  await ask.waitFor({ state: 'detached' });
}

const note = () => page.locator('.scheduled-note');
const row = () => page.locator('nav').getByRole('link', { name: /^Scheduled/ });

test('schedule a reply; the conversation and the sidebar say so, and it is not Responded yet', async () => {
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.getByLabel('Message').fill('It comes tomorrow.');
  await page.locator('.composer input[type=file][multiple]').setInputFiles({ name: 'pay.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  const later = page.getByRole('button', { name: 'Schedule send' });
  const [send, arrow] = [await page.getByRole('button', { name: 'Send', exact: true }).boundingBox(), await later.boundingBox()];
  assert.ok(Math.abs(send.height - arrow.height) < 1 && arrow.x - send.x - send.width < 3, 'one button in two parts');
  for (const name of ['Send', 'Send and mark done']) assert.equal(await page.getByRole('button', { name, exact: true }).locator('.icon-send').count(), 1, `a paper plane in ${name}`);
  const tops = await page.locator('.send-row').evaluate((row) => [...row.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
  assert.ok(Math.max(...tops) - Math.min(...tops) < 3, `Send to Discard in one line: ${tops}`);
  await later.click();
  await page.getByRole('button', { name: 'Schedule Mail' }).waitFor();
  assert.equal(await page.locator('.popover:not([data-leaving]) button').count(), 1, 'one choice, which opens the date and time');
  await page.waitForTimeout(400); // fully open, for the picture
  await shot('0-menu');
  await page.getByRole('button', { name: 'Schedule Mail' }).click();
  await page.getByLabel('Date and time').waitFor();
  assert.match(await page.getByLabel('Date and time').inputValue(), /T09:00$/);
  await shot('1-dialog');
  await tomorrow();
  await note().getByText(/^Reply scheduled for .*09:00/).waitFor();
  assert.equal(await note().getByRole('button', { name: 'Send now' }).locator('.icon-send').count(), 1);
  assert.notEqual(await row().locator('.icon').evaluate((e) => getComputedStyle(e).maskImage), 'none', 'the icon is drawn');
  assert.equal(await page.locator('.composer').count(), 0, 'the reply box is closed');
  await row().locator('.count').getByText('1').waitFor();
  assert.equal(await page.locator('.thread').getAttribute('data-status'), 'new');
  assert.equal(zimbra.drafts.size, 1);
  await page.waitForTimeout(400);
  await shot('2-conversation');
  assert.ok(await note().locator('p').evaluate((p) => p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight) < 1.5), 'the notice in one line');
});

test('Cancel sending gives the text back in the reply box and says to attach the files again', async () => {
  await note().getByRole('button', { name: 'Cancel sending' }).click();
  await page.getByText('Cancelled. Your text is back; attach the files again.').waitFor();
  await page.getByLabel('Message').getByText('It comes tomorrow.').waitFor();
  assert.equal(await note().count(), 0);
  assert.equal(zimbra.drafts.size, 0);
  assert.equal(zimbra.trash.size, 1);
});

test('a time of one’s own; from the Scheduled list: change it, open the conversation, send now', async () => {
  await page.getByRole('button', { name: 'Schedule send' }).click();
  await page.getByRole('button', { name: 'Schedule Mail' }).click();
  await page.getByLabel('Date and time').fill('2020-01-01T09:00');
  await page.locator('dialog[open]').getByRole('button', { name: 'Schedule send' }).click();
  await page.getByText('Choose a time in the future.').waitFor();
  const soon = new Date(Date.now() + 3 * 24 * 3600_000);
  await page.getByLabel('Date and time').fill(local(soon));
  await shot('3-own-time');
  await page.locator('dialog[open]').getByRole('button', { name: 'Schedule send' }).click();
  await note().waitFor();
  assert.equal([...zimbra.drafts.values()][0].at, new Date(local(soon)).getTime(), 'the time on this computer’s clock');

  await row().click();
  await page.getByRole('heading', { name: 'Scheduled' }).waitFor();
  const item = page.locator('.scheduled-row');
  await item.getByText('Re: Payslip for December').waitFor();
  await item.getByRole('button', { name: 'Change time' }).click();
  assert.equal(await page.getByLabel('Date and time').inputValue(), local(soon), 'it starts at the time it has now');
  await tomorrow('Change time');
  await item.getByText(/09:00/).waitFor();
  assert.equal(zimbra.drafts.size, 1, 'moved, not added');
  await shot('4-list');
  await item.getByRole('link').click();
  await note().getByText(/^Scheduled for .*09:00/).waitFor();
  await page.locator('.turn').getByText('Not sent yet').waitFor();
  await page.frameLocator('.turn iframe').getByText('It comes tomorrow.').waitFor();
  assert.ok(await item.locator('a[aria-current]').count(), 'its row is marked');
  await shot('9-read-reply');
  await page.getByRole('button', { name: 'Open the conversation' }).click();
  await page.locator('.thread[data-status="new"]').waitFor();
  await note().getByText(/^Reply scheduled for/).waitFor();
  await item.getByRole('link').click();
  await page.locator('.turn').getByText('Not sent yet').waitFor();
  await item.getByRole('button', { name: 'Send now' }).click();
  await page.getByText('Nothing is scheduled.', { exact: false }).waitFor();
  await page.locator('.thread[data-status="responded"]').waitFor({ timeout: 20_000 });
  assert.equal(zimbra.sent.length, 1);
  const times = page.locator('.people.timed');
  await times.getByText('Scheduled time').waitFor();
  assert.match(await times.innerText(), /Scheduled time\s+\w+,? \d+ \w+ \d{4},? (at )?09:00\s+Actual sent time\s+.*\d\d:\d\d:\d\d/);
  await shot('8-times');
});

test('Compose mail: scheduled, then Undo opens it again as it was', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const dialog = page.locator('.compose-dialog');
  await dialog.getByLabel('To', { exact: true }).fill(KIM);
  await dialog.getByLabel('Subject').fill('New year holidays');
  await dialog.getByLabel('Message').fill('We are closed on 1 January.');
  await dialog.getByRole('button', { name: 'Schedule send' }).click();
  await page.getByRole('button', { name: 'Schedule Mail' }).click();
  await page.waitForTimeout(400);
  await shot('5-compose');
  await tomorrow();
  await page.getByText(/^Scheduled for/).waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
  await page.locator('.compose-dialog[open]').getByText('We are closed on 1 January.').waitFor();
  assert.equal(await page.locator('.compose-dialog[open]').getByLabel('Subject').inputValue(), 'New year holidays');
  assert.equal(zimbra.drafts.size, 0);
  await discard(page.locator('.compose-dialog[open]'));
});

test('a new mail that is waiting opens in the reading pane, survives a reload, and closes when it is cancelled', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  const dialog = page.locator('.compose-dialog[open]');
  await dialog.getByLabel('To', { exact: true }).fill(KIM);
  await dialog.getByLabel('Subject').fill('Office move');
  await dialog.getByLabel('Message').fill('We move in March.');
  await dialog.locator('input[type=file][multiple]').setInputFiles({ name: 'map.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await dialog.getByRole('button', { name: 'Schedule send' }).click();
  await page.getByRole('button', { name: 'Schedule Mail' }).click();
  await tomorrow();
  await row().click();
  await page.locator('.scheduled-row').getByRole('link', { name: /Office move/ }).click();
  const read = async () => {
    await page.frameLocator('.turn iframe').getByText('We move in March.').waitFor();
    await note().getByText(/^Scheduled for .*09:00/).waitFor();
    await page.locator('.attachment').getByText('map.txt').waitFor();
  };
  await read();
  assert.equal(await page.locator('.thread').getByRole('button', { name: /Reply|Forward|Open the conversation/ }).count(), 0, 'nothing to answer yet');
  await shot('10-read-new');
  await page.reload();
  await read();
  await note().getByRole('button', { name: 'Cancel sending' }).click();
  await dialog.getByText('We move in March.').waitFor();
  assert.equal(await page.locator('.thread').count(), 0, 'the mail is no longer shown as waiting');
  await discard(dialog);
});

test('a mail that did not go out is shown as not sent, in red; Thai and the dark theme', async () => {
  zimbra.stuck = true;
  await page.evaluate(() => { location.hash = '#/responded'; });
  await page.getByRole('link', { name: /Payslip for December/ }).click();
  await page.getByRole('button', { name: 'Reply', exact: true }).first().click();
  await page.getByLabel('Message').fill('Once more.');
  await page.getByRole('button', { name: 'Schedule send' }).click();
  await page.getByRole('button', { name: 'Schedule Mail' }).click();
  await tomorrow();
  await note().waitFor();
  for (const d of zimbra.drafts.values()) d.at = Date.now() - 10 * 60_000;
  await page.evaluate(() => { location.hash = '#/scheduled'; });
  await page.locator('.scheduled-row').getByText(/^Not sent\. It was due/).waitFor();
  assert.ok(await row().locator('.count.alert').count(), 'and the sidebar count is red');
  await shot('6-late');
  await page.evaluate(() => { localStorage.setItem('eunite-inbox-lang', 'th'); });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.reload();
  await page.locator('.scheduled-row').getByText(/^ยังไม่ได้ส่ง/).waitFor();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.locator('.scheduled-row').getByRole('link').click();
  await note().waitFor();
  await shot('7-thai-dark');
});
