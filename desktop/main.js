// eUnite Inbox for Windows and macOS: runs the app's own server on 127.0.0.1 and shows it in a window.
// Nothing is installed on the mail server; the app reaches it over IMAP/SMTP like Outlook does.
import { app, BrowserWindow, Menu, dialog, nativeImage, safeStorage, session, shell } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';
import { appPort } from './port.js';
import { rememberStore } from './remember.js';
import { createUpdater } from './updater.js';

const NAME = 'eUnite Inbox';
const REQUIRED = ['IMAP_HOST', 'SMTP_HOST', 'ALLOWED_USERS', 'TEAM_DOMAINS'];
const OUTSIDE = new Set(['http:', 'https:', 'mailto:']);
const LOG_LIMIT = 5 * 1024 * 1024;
const MAC = process.platform === 'darwin';

app.setName(NAME);
// Tests and desktop:dev point the app at a throwaway folder.
if (process.env.EUNITE_INBOX_DATA) app.setPath('userData', path.resolve(process.env.EUNITE_INBOX_DATA));

const primary = app.requestSingleInstanceLock(); // one process per PC: two would share the database
if (!primary) app.exit(0);

let server = null;
let window = null;
let stopping = false;
let quitting = false;
let pageUrl = null;

const dataDir = () => app.getPath('userData');
const logDir = () => path.join(dataDir(), 'logs');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** Team settings built into the installer, overridden by settings.json in this PC's data folder. */
function settings(port) {
  const own = path.join(dataDir(), 'settings.json');
  const values = { ...readJson(path.join(import.meta.dirname, 'settings.json')), ...(existsSync(own) ? readJson(own) : {}) };
  const missing = REQUIRED.filter((key) => !String(values[key] ?? '').trim());
  if (missing.length) throw new Error(`The team settings are missing ${missing.join(', ')}.\nAsk your administrator for an updated installer.`);
  // Lists (DEFAULT_GROUPS) are passed on as JSON; everything else as text.
  const env = Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('//')).map(([key, value]) => [key, typeof value === 'object' && value ? JSON.stringify(value) : String(value)]));
  return { ...env, PUBLIC_URL: `http://127.0.0.1${port ? `:${port}` : ''}`, HOST: '127.0.0.1', PORT: String(port), DATA_DIR: dataDir() };
}

function logFile() {
  mkdirSync(logDir(), { recursive: true });
  const file = path.join(logDir(), 'inbox.log');
  if (existsSync(file) && statSync(file).size > LOG_LIMIT) renameSync(file, path.join(logDir(), 'inbox.old.log'));
  return file;
}

function openOutside(url) {
  try { if (OUTSIDE.has(new URL(url).protocol)) shell.openExternal(url); } catch { /* not a URL: ignore */ }
}

function windowState(save) {
  const file = path.join(dataDir(), 'window.json');
  if (save) return writeFileSync(file, JSON.stringify({ ...save.getNormalBounds(), maximized: save.isMaximized() }));
  try { return readJson(file); } catch { return { width: 1280, height: 820 }; }
}

function createWindow(url) {
  const state = windowState();
  window = new BrowserWindow({
    ...state, minWidth: 360, minHeight: 480, title: NAME, backgroundColor: '#f6f9fc', show: false,
    icon: path.join(import.meta.dirname, '../build/icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  if (state.maximized) window.maximize();
  window.once('ready-to-show', () => window.show());
  window.on('close', (event) => {
    windowState(window);
    // On a Mac, closing the window keeps the app in the Dock, still signed in and fetching mail.
    if (MAC && !quitting) { event.preventDefault(); window.hide(); }
  });
  window.on('closed', () => { window = null; });

  const { webContents } = window;
  const origin = new URL(url).origin;
  // Links in mails open as popups from the sandboxed mail frame: send them to the default browser.
  webContents.setWindowOpenHandler(({ url: target }) => { openOutside(target); return { action: 'deny' }; });
  webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin === origin) return;
    event.preventDefault();
    openOutside(target);
  });
  watchBadge();
  window.loadURL(url);
}

// The number of waiting mails is in the page title, "(3) eUnite Inbox". Show it on the taskbar icon too.
let badge = 0;
async function drawBadge(count) {
  if (!window) return;
  if (process.platform !== 'win32') { app.setBadgeCount(count); return; }
  if (!count) { window.setOverlayIcon(null, ''); return; }
  const text = count > 99 ? '99+' : String(count);
  const size = text.length > 2 ? 13 : text.length > 1 ? 17 : 21;
  // The page draws the circle; nothing is loaded and no preload is needed.
  const png = await window.webContents.executeJavaScript(`(() => { const c = document.createElement('canvas'); c.width = c.height = 32;
    const x = c.getContext('2d'); x.fillStyle = '#df1b41'; x.beginPath(); x.arc(16, 16, 16, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#fff'; x.font = 'bold ${size}px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(${JSON.stringify(text)}, 16, 17); return c.toDataURL('image/png'); })()`);
  window?.setOverlayIcon(nativeImage.createFromDataURL(png), `${count} waiting for a reply`);
}

function watchBadge() {
  window.webContents.on('page-title-updated', (_event, title) => {
    const count = Number(/^\((\d+)\)/.exec(title)?.[1] ?? 0);
    if (count === badge) return;
    const grew = count > badge;
    badge = count;
    drawBadge(count).catch(() => {});
    if (grew && window && !window.isFocused()) window.flashFrame(true); // the taskbar button blinks (the Dock icon bounces) until the window is used
  });
  window.on('focus', () => window?.flashFrame(false));
}

function buildMenu() {
  const about = () => dialog.showMessageBox(window, { type: 'info', title: NAME, message: NAME, detail: `Version ${app.getVersion()}` });
  const logs = { label: 'Open log folder', click: () => shell.openPath(logDir()) };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(MAC ? [{
      label: NAME,
      submenu: [{ label: `About ${NAME}`, click: about }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }],
    }] : []),
    { label: 'File', submenu: MAC ? [logs, { type: 'separator' }, { role: 'close' }] : [logs, { type: 'separator' }, { role: 'quit' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }],
    },
    // Developer tools (Chrome's inspector) in the installed app too, to look into problems on an agent's PC.
    ...(MAC ? [{ role: 'windowMenu' }] : []),
    {
      label: 'Help',
      submenu: [{ label: 'Developer tools', accelerator: MAC ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', role: 'toggleDevTools' }, ...(MAC ? [] : [{ type: 'separator' }, { label: `About ${NAME}`, click: about }])],
    },
  ]));
}

async function start() {
  let url;
  try {
    const config = loadConfig(settings(await appPort(dataDir()))); // the same port every time: see port.js
    // Remember me: the password encrypted by the system (Keychain, DPAPI); see remember.js.
    const remember = rememberStore({ dir: dataDir(), crypt: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (buffer) => safeStorage.decryptString(buffer),
    } });
    // Update Version: new versions from GitHub Releases; see updater.js. The two variables are for tests.
    const updater = createUpdater({
      current: app.getVersion(), dir: path.join(dataDir(), 'update'), packaged: app.isPackaged,
      feed: process.env.EUNITE_INBOX_UPDATE_FEED || undefined, dry: process.env.EUNITE_INBOX_UPDATE_DRY === '1',
      quit: () => app.quit(), openPage: openOutside,
    });
    ({ app: server, url } = await startServer(config, { logger: { file: logFile() }, remember, updater }));
  } catch (error) {
    dialog.showErrorBox(`${NAME} could not start`, error.message);
    app.exit(1);
    return;
  }
  // Only desktop notices are allowed: the app's own page asks for them to tell agents about new mail.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => allow(permission === 'notifications'));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'notifications');
  session.defaultSession.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), item.getFilename()) });
  });
  // The address stays the same, so files of the version before an update must not come from the cache. What the page saved stays.
  await session.defaultSession.clearCache().catch(() => {});
  buildMenu();
  pageUrl = url;
  createWindow(url);
}

app.on('second-instance', () => {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});

app.on('window-all-closed', () => app.quit());

// Clicking the Dock icon brings the window back.
app.on('activate', () => {
  if (window) window.show();
  else if (pageUrl) createWindow(pageUrl);
});

// Close the mail connections before the process ends.
app.on('before-quit', (event) => {
  quitting = true;
  if (!server || stopping) return;
  event.preventDefault();
  stopping = true;
  server.close().finally(() => app.quit());
});

if (primary) app.whenReady().then(start);
