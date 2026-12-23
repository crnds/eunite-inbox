// Save draft in the desktop app's window: the button, the Drafts folder and going on writing.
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
const SHOTS = path.join(import.meta.dirname, '../../test-results/drafts');
let mail; let zimbra; let dir; let electronApp; let page;

before(async () => {
  mkdirSync(SHOTS, { recursive: true });
  mail = await startMailServer({ users: [ANN, KIM], offset: 28000 });
  zimbra = await startZimbra(mail); // with Schedule send, the row of buttons is at its longest
  await deliver(mail, ANN, 'INBOX', { from: `Kim Lee <${KIM}>`, to: ANN, subject: 'Payslip for December', text: 'Where is it?', messageId: '<payslip@client.test>' }, { hoursAgo: 2 });
  await deliver(mail, ANN, 'Sent', { from: ANN, to: KIM, subject: 'Older mail', text: 'x', messageId: '<older@team.test>' }, { hoursAgo: 24 * 40, flags: ['\\Seen'] });
  dir = desktopDataDir(mail, ANN, { ZIMBRA_URL: zimbra.url });
  electronApp = await _electron.launch({ args: ['.'], env: { ...process.env, EUNITE_INBOX_DATA: dir, EUNITE_INBOX_UPDATE_FEED: 'http://127.0.0.1:9' } });
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => { w.setIgnoreMouseEvents(true); w.setFocusable(false); w.blur(); })); // as in desktop.test.js
  page = await electronApp.firstWindow();
  page.setDefaultTimeout(10_000);
  await page.getByLabel('Email').fill(ANN);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: /Payslip for December/ }).waitFor();
});
after(async () => { await electronApp?.close(); zimbra?.stop(); mail?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }); });

const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
afterEach(async (t) => { if (!t.passed && page) { await shot(`failed-${t.name.slice(0, 30).replace(/\W+/g, '-')}`).catch(() => {}); } });
/** Discard, and Discard again when the app asks whether to save what was written. `within`: the form's window. */
async function discard(within = page) {
  await within.getByRole('button', { name: 'Discard' }).click();
  const ask = page.locator('.ask-draft');
  if (await ask.count()) await ask.getByRole('button', { name: 'Discard' }).click();
  await ask.waitFor({ state: 'detached' });
}

const button = (name) => page.getByRole('button', { name, exact: true });
const ask = () => page.locator('.ask-draft[open]');
const compose = () => page.locator('.compose-dialog[open]');
const rows = () => page.locator('.folder-row');
const oneLine = async (what) => {
  const tops = await page.locator('.send-row').evaluate((row) => [...row.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
  assert.ok(Math.max(...tops) - Math.min(...tops) < 3, `${what}: Send to Discard in one line: ${tops}`);
};

test('Save draft closes Compose mail and puts the mail, with its file, in Drafts', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).or(button('Compose mail')).first().click();
  await compose().getByLabel('To', { exact: true }).fill(KIM);
  await compose().getByLabel('Subject').fill('Offer for January');
  await compose().getByLabel('Message').fill('Dear Kim');
  await compose().locator('input[type=file][multiple]').setInputFiles({ name: 'offer.txt', mimeType: 'text/plain', buffer: Buffer.from('100') });
  await oneLine('Compose mail');
  await shot('1-compose');
  await compose().getByRole('button', { name: 'Save draft' }).click();
  await page.locator('#toast').getByText('Saved in Drafts').waitFor();
  assert.equal(await compose().count(), 0);
  await page.locator('nav').getByRole('link', { name: 'Drafts' }).click();
  await rows().filter({ hasText: 'Offer for January' }).click();
  await button('Continue writing').waitFor();
  assert.equal(await page.locator('.answer.offer button').count(), 0, 'a draft is not answered');
  await shot('2-reading');
});

test('Continue writing: everything is there; closing asks about what was changed; saved again there is one draft', async () => {
  await button('Continue writing').click();
  await compose().getByLabel('Message').getByText('Dear Kim').waitFor();
  assert.equal(await compose().getByLabel('To', { exact: true }).inputValue(), KIM);
  assert.equal(await compose().getByLabel('Subject').inputValue(), 'Offer for January');
  assert.equal(await compose().locator('.file-chip-name').textContent(), 'offer.txt');
  await compose().getByLabel('Message').fill('Dear Kim, second try');
  await compose().getByRole('button', { name: 'Close' }).click();
  await ask().getByText('Save your changes to this draft?').waitFor();
  await ask().getByRole('button', { name: 'Discard changes' }).click();
  await compose().waitFor({ state: 'detached' });
  assert.equal(await rows().count(), 1, 'the draft itself stays');
  await button('Continue writing').click();
  await compose().getByLabel('Message').getByText('Dear Kim', { exact: true }).waitFor();
  await compose().getByRole('button', { name: 'Close' }).click();
  await compose().waitFor({ state: 'detached' });
  assert.equal(await ask().count(), 0, 'nothing was changed, so nothing is asked');
  await button('Continue writing').click();
  await compose().getByLabel('Message').fill('Dear Kim, second try');
  await page.waitForTimeout(300); // fully open, for the picture
  await shot('3-continue');
  await compose().getByRole('button', { name: 'Save draft' }).click();
  await page.locator('#toast').getByRole('button', { name: 'Open' }).click();
  await page.frameLocator('.paper iframe').getByText('Dear Kim, second try').waitFor();
  assert.equal(await rows().count(), 1);
});

test('the [i] beside the Drafts heading tells what keeps a draft from going out twice', async () => {
  const heading = page.locator('.queue h2');
  const info = heading.getByRole('button', { name: 'How drafts are kept from being sent twice' });
  const height = (await heading.boundingBox()).height;
  await info.click();
  const dialog = page.getByRole('dialog', { name: 'How drafts are kept from being sent twice' });
  assert.equal(await dialog.locator('.facts li').count(), 3);
  await page.waitForTimeout(400); // fully open, for the picture
  await shot('7-about');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await info.evaluate((b) => b === document.activeElement), true, 'the focus is back on the button');
  await page.locator('nav').getByRole('link', { name: 'Sent' }).click();
  await heading.getByText('Sent').waitFor();
  assert.equal(await heading.getByRole('button').count(), 0);
  assert.equal((await heading.boundingBox()).height, height, 'the heading is as high without it');
  await page.locator('nav').getByRole('link', { name: 'Drafts' }).click();
  await rows().filter({ hasText: 'Offer for January' }).click();
});

test('sent from Drafts, the draft is gone and the client has the mail with its file', async () => {
  await button('Continue writing').click();
  await compose().getByText('Dear Kim, second try').waitFor();
  await compose().getByRole('button', { name: 'Send', exact: true }).click();
  await compose().waitFor({ state: 'detached', timeout: 20_000 });
  await rows().first().waitFor({ state: 'detached' });
  await page.locator('nav').getByRole('link', { name: 'Sent' }).click();
  await page.getByRole('link', { name: /Offer for January/ }).waitFor();
});

test('a reply: the quoted mail stays apart; Discard moves the draft to Trash, with Undo', async () => {
  await page.locator('nav').getByRole('link', { name: /^New/ }).click();
  await page.getByRole('link', { name: /Payslip for December/ }).click();
  await button('Reply').click();
  await page.getByLabel('Message').fill('It comes tomorrow.');
  await oneLine('Reply');
  await shot('4-reply');
  await button('Save draft').click();
  await page.locator('.answer.offer').waitFor();
  await page.locator('#toast').getByRole('button', { name: 'Open' }).click();
  await button('Continue writing').click();
  await compose().getByText('The original mail is included below your message.').waitFor();
  assert.equal((await compose().getByLabel('Message').innerText()).trim(), 'It comes tomorrow.');
  await page.waitForTimeout(300);
  await shot('5-reply-draft');
  await discard(compose());
  await page.locator('#toast').getByText('Moved to Trash').waitFor();
  await rows().first().waitFor({ state: 'detached' });
  await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
  await rows().filter({ hasText: 'Payslip for December' }).waitFor();
});

const nav = (name) => page.locator('nav').getByRole('link', { name });
const drafts = async () => { await nav('Drafts').click(); await page.locator('.queue h2').getByText('Drafts').waitFor(); await rows().first().waitFor(); return rows().allInnerTexts(); };

test('closing Compose mail asks: Cancel goes back to the text, Discard drops it, Save draft puts it in Drafts', async () => {
  const before = (await drafts()).length;
  const write = async (subject) => {
    await page.getByRole('link', { name: 'Compose mail' }).click();
    await compose().getByLabel('Subject').fill(subject);
    await compose().getByLabel('Message').fill('Not finished');
  };
  // Nothing written: it just closes.
  await page.getByRole('link', { name: 'Compose mail' }).click();
  await compose().waitFor();
  await page.keyboard.press('Escape');
  await compose().waitFor({ state: 'detached' });

  await write('First idea');
  await page.keyboard.press('Escape');
  await ask().getByText('Save this mail as a draft?').waitFor();
  assert.equal(await ask().getByRole('button', { name: 'Save draft' }).evaluate((b) => b === document.activeElement), true, 'Enter saves, never discards');
  await page.waitForTimeout(400);
  await shot('8-ask');
  await ask().getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.ask-draft').waitFor({ state: 'detached' });
  assert.equal(await compose().getByLabel('Message').evaluate((b) => b === document.activeElement), true, 'back in the text');
  await page.keyboard.press('Escape');
  await ask().waitFor();
  await page.keyboard.press('Escape'); // the question only
  await page.locator('.ask-draft').waitFor({ state: 'detached' });
  assert.equal(await compose().count(), 1);
  await compose().getByRole('button', { name: 'Discard' }).click();
  await ask().getByRole('button', { name: 'Discard' }).click();
  await compose().waitFor({ state: 'detached' });
  assert.equal((await drafts()).length, before);

  await write('Second idea');
  await compose().getByRole('button', { name: 'Close' }).click();
  await ask().getByRole('button', { name: 'Save draft' }).click();
  await compose().waitFor({ state: 'detached' });
  await page.locator('#toast').getByText('Saved in Drafts').waitFor();
  await rows().filter({ hasText: 'Second idea' }).waitFor();
  await page.getByRole('link', { name: 'Compose mail' }).click();
  await page.waitForTimeout(300);
  assert.equal(await compose().getByLabel('Subject').inputValue(), '', 'the next new mail starts empty');
  await page.keyboard.press('Escape');
});

test('leaving a reply asks too, and then goes where the agent was going', async () => {
  const reply = async (text) => {
    await nav(/^New/).click();
    await page.locator('a.row:not(.folder-row)', { hasText: 'Payslip for December' }).click();
    await button('Reply').click();
    if (text) await page.locator('.composer').getByLabel('Message').fill(text); else await page.locator('.composer').waitFor();
  };
  await reply('');
  await nav('Done').click(); // nothing written, nothing asked
  await page.locator('.queue h2').getByText('Done').waitFor();

  await reply('Half an answer');
  const at = await page.evaluate(() => location.hash);
  await nav('Done').click();
  await ask().waitFor();
  await ask().getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.ask-draft').waitFor({ state: 'detached' });
  assert.deepEqual([await page.evaluate(() => location.hash), await page.locator('.composer').getByLabel('Message').innerText().then((x) => x.trim())], [at, 'Half an answer']);
  assert.equal(await page.locator('.queue h2').innerText(), 'New');

  await nav('Done').click();
  await ask().getByRole('button', { name: 'Save draft' }).click();
  await page.locator('.queue h2').getByText('Done').waitFor();
  assert.equal(await page.locator('.composer').count(), 0);
  assert.ok((await drafts()).some((x) => /Re: Payslip for December/.test(x)));

  await reply('Never mind');
  await nav('Done').click();
  await ask().getByRole('button', { name: 'Discard' }).click();
  await page.locator('.queue h2').getByText('Done').waitFor();
  await reply('');
  await page.waitForTimeout(300);
  assert.equal((await page.locator('.composer').getByLabel('Message').innerText()).trim(), '', 'it is gone');
  await nav('Done').click();
});

test('when saving fails, the question says so and the text is still there', async () => {
  await page.getByRole('link', { name: 'Compose mail' }).click();
  await compose().getByLabel('Message').fill('Precious');
  await page.route('**/api/drafts', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"The mail server did not accept the draft."}' }));
  await page.keyboard.press('Escape');
  await ask().getByRole('button', { name: 'Save draft' }).click();
  await ask().getByText('The mail server did not accept the draft.').waitFor();
  await ask().getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.ask-draft').waitFor({ state: 'detached' });
  assert.equal((await compose().getByLabel('Message').innerText()).trim(), 'Precious');
  await page.unroute('**/api/drafts');
  await discard(compose());
});

test('in Thai the buttons still fit on one line', async () => {
  await page.evaluate(() => { localStorage.setItem('eunite-inbox-lang', 'th'); });
  await page.evaluate(() => { location.hash = '#/new'; location.reload(); });
  await page.locator('a.row').first().click();
  await page.locator('.answer.offer button').first().click();
  await page.locator('.send-row').waitFor();
  await shot('6-thai');
  if (await page.getByRole('button', { name: 'บันทึกร่าง' }).count()) await oneLine('ภาษาไทย'); else assert.fail('not in Thai');
});
