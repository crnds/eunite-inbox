// What is on the screen now and what the app knows, shared by the parts of the page, and how the address (#/…) reads as that.

import { CATEGORIES, ALL_MAIL, SNOOZED, SCHEDULED, FOLDER_ROLES } from './labels.js';
import { SCHEDULED_FOLDER } from './scheduled.js';
import { supportMode } from './settings.js';
import { t } from './i18n.js';

export const PAGE = 100;
export const NO_FILTERS = { unread: false, attachments: false, reverse: false };
export const SUPPORT = supportMode(); // customer-support mode: the 5 categories and their tools (Settings turns it off for a plain mail client)
export const HOME = SUPPORT ? 'new' : 'all';

/** What the parts of the page share. Read it when it is used: it changes while a request is on its way. */
export const app = {
  ui: null, // elements of the signed-in screen
  settings: null, // from /api/session
  events: null,
  state: { category: HOME, tag: null, group: null, folder: null, filed: null, open: null, query: '', limit: PAGE, filters: NO_FILTERS },
  folders: [], // the mail server's folders, from /api/folders
  foldersLoaded: false,
  online: true, // whether the app reaches the mail server
  list: { items: [], counts: {}, tagCounts: {}, groupCounts: {}, total: 0 },
  tags: [], // the agent's own tags, from /api/tags
  groups: [], // the agent's groups (a client's domains and addresses), from /api/groups
  userFolders: [], // the agent's own folder tree, from /api/user-folders (`folders` above is the mail server's)
  scheduled: { items: [], error: null }, // mails the mail server sends later, from /api/scheduled
  thread: null,
  request: 0, // guards against answers arriving out of order
  lastSync: null, // when the mail server was last read, from the server
  dragged: null, // the conversation being dragged onto a category
  lastTicked: null, // index of the row ticked last, for Shift+click ranges
  shownAddress: '#/', // what is on the screen, also while the address already says something else
  /** Compose mail is a window of its own (a modal dialog), never the reading pane. Closing it asks whether to save what was written. */
  newMailDialog: null,
  newMailForm: null,
};

export const selected = new Set(); // ids of the conversations ticked for a batch action
/** The client is waiting for us: their first mail (New), or they wrote again (Waiting). */
export const unanswered = (status) => status === 'new' || status === 'waiting';

// ---- addresses: #/scheduled, #/scheduled/12, #/new, #/waiting/12, #/waiting/new (compose), #/all, #/tag/3, #/tag/3/12, #/group/2, #/group/2/12, #/my-folder/0 (not filed), #/my-folder/4/12, #/search/word, #/search/word/INBOX/5 ----

const openFrom = (part) => (part === 'new' ? { compose: true } : part ? { id: Number(part) } : null);
export function readAddress() {
  const [first = HOME, ...rest] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (first === 'search' && rest[0]) {
    const open = rest.length === 2 ? { id: Number(rest[1]) } : rest.length > 2 ? { folder: rest.slice(1, -1).join('/'), uid: Number(rest.at(-1)) } : null;
    return { category: 'search', tag: null, group: null, query: rest[0], open };
  }
  if (first === 'tag' && Number(rest[0])) return { category: 'tag', tag: Number(rest[0]), group: null, folder: null, query: '', open: openFrom(rest[1]) };
  if (first === 'group' && Number(rest[0])) return { category: 'group', tag: null, group: Number(rest[0]), folder: null, query: '', open: openFrom(rest[1]) };
  if (first === 'my-folder' && /^\d+$/.test(rest[0])) return { category: 'filed', tag: null, group: null, folder: null, filed: Number(rest[0]), query: '', open: openFrom(rest[1]) };
  // #/folder/<path>, #/folder/<path>/12 (a conversation), #/folder/<path>/m/5 (one mail by uid)
  if (first === 'folder' && rest[0]) return { category: 'folder', tag: null, group: null, folder: rest[0], query: '', open: rest[1] === 'm' ? { folder: rest[0], uid: Number(rest[2]) } : openFrom(rest[1]) };
  // #/scheduled/m/257: the waiting mail itself; #/scheduled/12: a conversation
  if (first === 'scheduled' && app.settings?.canSchedule) return { category: 'scheduled', tag: null, group: null, folder: null, query: '', open: rest[0] === 'm' ? { folder: SCHEDULED_FOLDER, uid: Number(rest[1]) } : openFrom(rest[0]) };
  const category = SUPPORT ? (first in CATEGORIES || first === 'all' || first === 'snoozed' ? first : 'new') : 'all';
  return { category, tag: null, group: null, folder: null, query: '', open: openFrom(rest[0]) };
}
export const base = () => (app.state.category === 'search' ? `#/search/${encodeURIComponent(app.state.query)}` : app.state.category === 'tag' ? `#/tag/${app.state.tag}` : app.state.category === 'group' ? `#/group/${app.state.group}` : app.state.category === 'filed' ? `#/my-folder/${app.state.filed}`
  : app.state.category === 'folder' ? `#/folder/${encodeURIComponent(app.state.folder)}` : `#/${app.state.category}`);
export const viewOf = (key) => CATEGORIES[key] ?? (key === 'snoozed' ? SNOOZED : key === 'scheduled' ? SCHEDULED : ALL_MAIL);
export const folderRole = () => app.folders.find((f) => f.path === app.state.folder)?.role ?? null;
export const folderName = (f) => FOLDER_ROLES[f.role] ?? f.path.split(f.delimiter || '/').join(' / ');
export const sameOpen = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const tagById = (id) => app.tags.find((tg) => tg.id === id);
export const groupById = (id) => app.groups.find((g) => g.id === id);
/** The group's own filter as the heading shows it, or '' when it shows every conversation. */
export const groupFilterName = (group) => {
  if (!SUPPORT) return '';
  const { awaiting, answered } = group.filter ?? {};
  return awaiting === answered ? '' : awaiting ? t('Waiting for Respond') : t('Responded');
};

export const filterQuery = () => Object.entries(app.state.filters).filter(([, on]) => on).map(([key]) => `&${key}=true`).join('');

export const terms = () => (app.state.category === 'search' ? app.list.terms ?? [] : []);
export const chosen = () => app.list.items.filter((c) => selected.has(c.id));
