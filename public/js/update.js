// Update Version (desktop app only): the top bar offers a newer release, Settings shows the version.
// One click downloads it, saves open drafts, and the app restarts into it still signed in.
import { h, api, toast, spinner } from './util.js';
import { flushDrafts } from './composer.js';
import { openDialog } from './ui.js';
import { t, serverText, lang, dateLocale } from './i18n.js';
import { CHANGELOG } from './changelog.js';

const CHECK_AFTER_MS = 10_000;
const PROGRESS_EVERY_MS = 400;
const CHECK_EVERY_MS = 30 * 60 * 1000; // a release published during the day shows within half an hour

/** /api/update: { available, current, latest, newer, page, error }. force asks GitHub again. */
export async function checkUpdate(force = false) {
  try { return await api('GET', `update${force ? '?check=1' : ''}`); } catch { return { available: false }; }
}

/** "Updating 60%" on the button (in the top bar of a phone only "60%") while the new version downloads. Returns what ends it. */
function showProgress(button) {
  let shown = 0;
  let timer;
  const words = h('span', { class: 'wide-only' });
  const short = h('span', { class: 'phone-only' });
  const write = () => { words.textContent = t('Updating {percent}%', { percent: shown }); short.textContent = `${shown}%`; };
  write();
  button.replaceChildren(spinner(), words, short);
  const ask = async () => {
    const { percent } = await api('GET', 'update/progress').catch(() => ({})); // the next question may get through
    if (percent > shown) { shown = percent; write(); }
    if (timer) timer = setTimeout(ask, PROGRESS_EVERY_MS);
  };
  timer = setTimeout(ask, PROGRESS_EVERY_MS);
  return () => { clearTimeout(timer); timer = null; };
}

/** Installs `version`: the page is replaced by a notice, since the app quits right after. */
export async function updateNow(version, button) {
  const label = [...button.childNodes];
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  const progressEnds = showProgress(button);
  try {
    await flushDrafts();
    const answer = await api('POST', 'update');
    progressEnds();
    document.getElementById('app').replaceChildren(h('main', { class: 'sign-in' },
      h('p', { class: 'resuming', role: 'status' }, spinner(), t('Installing version {version}. eUnite Inbox restarts by itself and you stay signed in.', { version: answer.version ?? version }))));
  } catch (error) {
    progressEnds();
    toast(error.message);
    button.replaceChildren(...label);
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

/** The top bar's "Update to x.y.z": hidden until a newer version is released. Checks soon after start, then every half hour. */
export function updateButton() {
  const button = h('button', { type: 'button', class: 'primary update-button', hidden: true });
  const show = (info) => {
    if (!info.available || !info.newer) { button.hidden = true; return; }
    button.replaceChildren(h('span', { class: 'wide-only' }, t('Update to {version}', { version: info.latest })), h('span', { class: 'phone-only' }, t('Update')));
    button.title = t('Install version {version} now. eUnite Inbox restarts and you stay signed in.', { version: info.latest });
    button.onclick = () => updateNow(info.latest, button);
    button.hidden = false;
  };
  const check = async () => { if (button.isConnected && !button.disabled) show(await checkUpdate()); };
  setTimeout(check, CHECK_AFTER_MS);
  const every = setInterval(() => { if (button.isConnected) check(); else clearInterval(every); }, CHECK_EVERY_MS);
  return button;
}

/** View changelog: every version and what changed in it, newest first; it opens over Settings. */
function showChangelog(current) {
  const thai = lang() === 'th' ? 1 : 0;
  const day = (date) => new Date(`${date}T00:00`).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
  openDialog({
    title: t('Changelog'), wide: true, kind: 'changelog', tools: [],
    body: h('div', { class: 'changelog-list', tabindex: '0', autofocus: true, role: 'region', 'aria-label': t('Changelog') }, CHANGELOG.map(({ version, date, changes }) => h('section', {},
      h('h3', {}, t('Version {version}', { version }), version === current && h('span', { class: 'this-version' }, t('This version'))),
      h('time', { datetime: date }, day(date)),
      h('ul', {}, changes.map((texts) => h('li', {}, texts[thai])))))),
  });
}

/** Settings → Version, shown at once with this app's version; what GitHub says follows. Not on a shared server, which updates on its own schedule. */
export function versionSection(current) {
  let info = {};
  const status = h('p', { class: 'hint update-status', role: 'status' });
  const install = h('button', { type: 'button', class: 'primary', hidden: true });
  const notes = h('a', { href: info.page ?? '#', target: '_blank', rel: 'noopener', hidden: true }, t('What’s new'));
  const draw = () => {
    status.textContent = info.error ? serverText(info.error)
      : info.newer ? t('Version {version} is out.', { version: info.latest })
        : t('You have the newest version.');
    install.hidden = !info.newer;
    install.replaceChildren(t('Update now'));
    install.onclick = () => updateNow(info.latest, install);
    notes.hidden = !info.newer || !info.page;
    if (info.page) notes.href = info.page;
  };
  const check = async () => {
    checkButton.disabled = true;
    status.replaceChildren(spinner(), t('Checking for a new version…'));
    info = await checkUpdate(true);
    checkButton.disabled = false;
    if (!info.available) info = { error: t('The update server is not reachable. Try again later.') };
    draw();
  };
  const checkButton = h('button', { type: 'button', onclick: check }, t('Check for update'));
  check(); // opening Settings asks GitHub, never an old answer
  return h('fieldset', { class: 'notify-settings version-settings' }, h('legend', {}, t('Version')),
    h('p', {}, t('eUnite Inbox {version}', { version: current })), status,
    h('div', { class: 'backup-row' }, install, checkButton, h('button', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => showChangelog(current) }, t('View changelog')), notes),
    h('p', { class: 'hint' }, t('New versions come from eUnite’s page on GitHub. Updating keeps your mail, tags, drafts and settings, and you stay signed in.')));
}
