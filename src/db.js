// All storage. Holds headers, attachment names and manual moves only; mail bodies are never written here.
// Every query is scoped by account id.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { baseSubject, isReplySubject, matchBySubject } from './mail/threads.js';
import { keywordKey, MAX_KEYWORDS } from '../public/js/keywords.js';

const SCHEMA = `
-- since: mail older than this was in the mailbox long before the agent started using the app.
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, address TEXT NOT NULL UNIQUE, since INTEGER NOT NULL
);
-- older_than: uids below it are still to be loaded, newest first; 0 when the whole folder is in.
CREATE TABLE IF NOT EXISTS folders (
  account_id INTEGER NOT NULL REFERENCES accounts(id), path TEXT NOT NULL,
  uidvalidity TEXT NOT NULL, last_uid INTEGER NOT NULL, older_than INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, path)
);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id),
  manual_state TEXT, manual_through INTEGER, manual_at INTEGER, manual_until INTEGER -- until: when a snooze ends
);
-- AUTOINCREMENT matters: manual_through compares ids, so an id must never be reused.
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id),
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  folder TEXT NOT NULL, uid INTEGER, message_id TEXT NOT NULL, mine INTEGER NOT NULL,
  from_name TEXT NOT NULL, from_address TEXT NOT NULL, reply_to TEXT NOT NULL, recipients TEXT NOT NULL,
  subject TEXT NOT NULL, subject_key TEXT NOT NULL, received_at INTEGER NOT NULL,
  auto INTEGER NOT NULL, seen INTEGER NOT NULL, has_attachments INTEGER NOT NULL,
  backfilled INTEGER NOT NULL DEFAULT 0, -- older mail loaded after newer: it never ends a manual move
  files TEXT, -- the attachments' names, a JSON list, for the keywords of groups; null: not read yet
  UNIQUE (account_id, folder, uid)
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages (account_id, conversation_id);
CREATE INDEX IF NOT EXISTS messages_subject ON messages (account_id, subject_key, received_at);
CREATE INDEX IF NOT EXISTS messages_message_id ON messages (account_id, message_id);
CREATE TABLE IF NOT EXISTS links (
  account_id INTEGER NOT NULL, ref TEXT NOT NULL,
  message_row INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (account_id, ref, message_row)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS links_message ON links (message_row);
-- Tags the agent made. Like manual moves, they live only in this app.
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL, color TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS tags_name ON tags (account_id, name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS conversation_tags (
  account_id INTEGER NOT NULL,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (conversation_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS conversation_tags_tag ON conversation_tags (tag_id);
-- Folders the agent made, a tree (parent_id NULL: directly under Inbox). Only in this app, never on the mail server.
-- (The folders table above is the mail server's.) A conversation is in one folder at most: the key of conversation_folder.
CREATE TABLE IF NOT EXISTS user_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id),
  parent_id INTEGER REFERENCES user_folders(id) ON DELETE CASCADE, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL DEFAULT 'gray'
);
CREATE UNIQUE INDEX IF NOT EXISTS user_folders_name ON user_folders (account_id, ifnull(parent_id, 0), name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS conversation_folder (
  conversation_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL,
  folder_id INTEGER NOT NULL REFERENCES user_folders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS conversation_folder_folder ON conversation_folder (folder_id);
-- Groups the agent made: a name and its members, each a domain ('@abc.com') or one address. Matched on every read
-- (src/mail/groups.js), never stored per conversation. awaiting/answered: the group's filter (Waiting for Respond,
-- Responded; filterLets in src/mail/view.js); neither or both shows every conversation.
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id), name TEXT NOT NULL,
  awaiting INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL DEFAULT 'gray', combine TEXT NOT NULL DEFAULT 'both'
);
CREATE UNIQUE INDEX IF NOT EXISTS groups_name ON groups (account_id, name COLLATE NOCASE);
-- The team's starting groups (DEFAULT_GROUPS) this account was given, by name: each once, so one the agent
-- deleted or renamed stays that way, and one added to the team settings later still arrives.
CREATE TABLE IF NOT EXISTS seeded_groups (
  account_id INTEGER NOT NULL REFERENCES accounts(id), name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (account_id, name)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS group_members (
  account_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  member TEXT NOT NULL,
  PRIMARY KEY (group_id, member)
) WITHOUT ROWID;
-- A group's keywords, as typed (public/js/keywords.js). groups.combine: with members too, 'both' must fit or 'either' is enough.
CREATE TABLE IF NOT EXISTS group_keywords (
  account_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  PRIMARY KEY (group_id, keyword)
) WITHOUT ROWID;
-- Which mails have a keyword (lower case) in their text, never the text itself. By folder and uid, not by message row, so mail
-- that is loaded later has its hits already. keyword_scans: how far a folder was looked through (src/mail/keyword-scan.js).
CREATE TABLE IF NOT EXISTS keyword_hits (
  account_id INTEGER NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL, keyword TEXT NOT NULL,
  PRIMARY KEY (account_id, folder, uid, keyword)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS keyword_scans (
  account_id INTEGER NOT NULL, folder TEXT NOT NULL, keyword TEXT NOT NULL, through INTEGER NOT NULL,
  PRIMARY KEY (account_id, folder, keyword)
) WITHOUT ROWID;
-- The agent's signature, cleaned HTML with pasted images as data: URLs. Not mail: nothing from the server.
CREATE TABLE IF NOT EXISTS signatures (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id), html TEXT NOT NULL
);
-- The agent's own texts: reply templates and unsent drafts. Not mail from the server.
CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL, body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drafts (
  account_id INTEGER NOT NULL REFERENCES accounts(id), key TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, key)
) WITHOUT ROWID;
-- Mails waiting on the mail server to go out (src/mail/schedule.js): the Message-ID they answer, and the agent's own text for Cancel.
CREATE TABLE IF NOT EXISTS scheduled (
  account_id INTEGER NOT NULL REFERENCES accounts(id), draft_id TEXT NOT NULL, source TEXT, key TEXT, draft TEXT, files INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, draft_id)
) WITHOUT ROWID;
-- The time chosen for each mail scheduled from this app, kept after it went out and shown on the sent mail.
-- marker: the mail's outer MIME boundary (markerOf in src/mail/schedule.js).
CREATE TABLE IF NOT EXISTS scheduled_times (
  account_id INTEGER NOT NULL REFERENCES accounts(id), marker TEXT NOT NULL, draft_id TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (account_id, marker)
) WITHOUT ROWID;
`;

export const TAG_COLORS = ['gray', 'red', 'orange', 'green', 'teal', 'blue', 'purple', 'pink'];

export class DuplicateTag extends Error {}
export class DuplicateGroup extends Error {}
/** A folder change that cannot be made; the message is for the agent. */
export class FolderRefused extends Error {}
export const FOLDER_DEPTH = 8;
const duplicateFolder = (error) => (/UNIQUE constraint failed/.test(error.message) ? new FolderRefused('There is already a folder with this name here.') : error);
const duplicateGroup = (error) => (/UNIQUE constraint failed: groups/.test(error.message) ? new DuplicateGroup('A group with this name already exists.') : error);
const duplicate = (error) => (/UNIQUE constraint failed: tags/.test(error.message) ? new DuplicateTag('A tag with this name already exists.') : error);

const toMessage = (r) => ({
  id: r.id,
  conversationId: r.conversation_id,
  folder: r.folder,
  uid: r.uid,
  messageId: r.message_id,
  mine: !!r.mine,
  fromName: r.from_name,
  from: r.from_address,
  replyTo: JSON.parse(r.reply_to),
  recipients: JSON.parse(r.recipients),
  get to() { return this.recipients.map((p) => p.address); },
  subject: r.subject,
  receivedAt: r.received_at,
  auto: r.auto,
  seen: !!r.seen,
  hasAttachments: !!r.has_attachments,
  backfilled: !!r.backfilled,
  files: r.files ? JSON.parse(r.files) : [],
});

/** Brings a database made by an older version up to date. */
function upgrade(db) {
  const has = (table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!has('conversations', 'manual_until')) db.exec('ALTER TABLE conversations ADD COLUMN manual_until INTEGER');
  // groups_seeded: the team's default groups were given once; one the agent deleted does not come back.
  if (!has('accounts', 'groups_seeded')) db.exec('ALTER TABLE accounts ADD COLUMN groups_seeded INTEGER NOT NULL DEFAULT 0');
  // poll_seconds: how often the agent wants the mail server checked; null until they choose, then the app's own setting counts.
  if (!has('accounts', 'poll_seconds')) db.exec('ALTER TABLE accounts ADD COLUMN poll_seconds INTEGER');
  if (!has('groups', 'awaiting')) db.exec('ALTER TABLE groups ADD COLUMN awaiting INTEGER NOT NULL DEFAULT 0; ALTER TABLE groups ADD COLUMN answered INTEGER NOT NULL DEFAULT 0');
  if (!has('groups', 'color')) db.exec("ALTER TABLE groups ADD COLUMN color TEXT NOT NULL DEFAULT 'gray'"); // one of TAG_COLORS
  if (!has('groups', 'combine')) db.exec("ALTER TABLE groups ADD COLUMN combine TEXT NOT NULL DEFAULT 'both'"); // 'both' or 'either'
  if (!has('messages', 'files')) db.exec('ALTER TABLE messages ADD COLUMN files TEXT');
  // position: the order the agent gave their groups and tags in the sidebar; 0 everywhere means by name.
  if (!has('groups', 'position')) db.exec('ALTER TABLE groups ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
  if (!has('user_folders', 'position')) db.exec('ALTER TABLE user_folders ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
  if (!has('user_folders', 'color')) db.exec("ALTER TABLE user_folders ADD COLUMN color TEXT NOT NULL DEFAULT 'gray'"); // one of TAG_COLORS
  if (!has('tags', 'position')) db.exec('ALTER TABLE tags ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
  if (!has('messages', 'backfilled')) db.exec('ALTER TABLE messages ADD COLUMN backfilled INTEGER NOT NULL DEFAULT 0');
  if (!has('folders', 'older_than')) {
    // Versions before 0.3 loaded only the last 30 days. Go through each folder again for the older mail.
    db.exec('ALTER TABLE folders ADD COLUMN older_than INTEGER NOT NULL DEFAULT 0; UPDATE folders SET older_than = last_uid + 1');
  }
}

const toManual = (r) => (r?.manual_state ? { state: r.manual_state, through: r.manual_through, at: r.manual_at, ...(r.manual_until ? { until: r.manual_until } : {}) } : null);

export function openDatabase(dataDir) {
  const memory = dataDir === ':memory:';
  if (!memory) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = memory ? ':memory:' : path.join(dataDir, 'inbox.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  upgrade(db);
  if (!memory) chmodSync(file, 0o600);

  const cache = new Map();
  const q = (sql) => cache.get(sql) ?? cache.set(sql, db.prepare(sql)).get(sql);

  // Conversations changed since the view last asked (takeTouched), so it re-sorts only those. 'all' after a rebuild.
  const touched = new Map();
  const touch = (accountId, ...ids) => {
    const set = touched.get(accountId);
    if (set === 'all') return;
    if (!set) touched.set(accountId, new Set(ids.filter((id) => id != null)));
    else for (const id of ids) if (id != null) set.add(id);
  };
  const touchAll = (accountId) => touched.set(accountId, 'all');
  const conversationOf = (accountId, messageRow) => q('SELECT conversation_id AS id FROM messages WHERE id = ? AND account_id = ?').get(messageRow, accountId)?.id;
  const marks = (items) => items.map(() => '?').join(',');

  /** The account's groups by name, each with its members in alphabetical order (domains first). */
  function groupsOf(accountId) {
    const groups = q('SELECT id, name, color, awaiting, answered, combine FROM groups WHERE account_id = ? ORDER BY position, name COLLATE NOCASE, id').all(accountId)
      .map((g) => ({ id: g.id, name: g.name, color: g.color, members: [], keywords: [], match: g.combine, filter: { awaiting: !!g.awaiting, answered: !!g.answered } }));
    const byId = new Map(groups.map((g) => [g.id, g]));
    for (const r of q('SELECT group_id, member FROM group_members WHERE account_id = ? ORDER BY member').all(accountId)) byId.get(r.group_id)?.members.push(r.member);
    for (const r of q('SELECT group_id, keyword FROM group_keywords WHERE account_id = ? ORDER BY keyword COLLATE NOCASE').all(accountId)) byId.get(r.group_id)?.keywords.push(r.keyword);
    return groups;
  }
  /** Where a new group or tag goes: last once the agent has put them in an order, else by name (0). */
  const nextPosition = (table, accountId) => {
    const top = q(`SELECT max(position) AS top FROM ${table} WHERE account_id = ?`).get(accountId).top ?? 0;
    return top > 0 ? top + 1 : 0;
  };
  /** Saves the order the agent dragged to. Ids not in the list (or not this account's) follow in their current order. */
  const saveOrder = (table, accountId, ids) => {
    const current = q(`SELECT id FROM ${table} WHERE account_id = ? ORDER BY position, name COLLATE NOCASE, id`).all(accountId).map((r) => r.id);
    const first = [...new Set(ids)].filter((id) => current.includes(id));
    transaction(() => [...first, ...current.filter((id) => !first.includes(id))].forEach((id, i) => q(`UPDATE ${table} SET position = ? WHERE id = ? AND account_id = ?`).run(i + 1, id, accountId)));
  };
  const setFilter = (accountId, groupId, { awaiting = false, answered = false } = {}) => {
    q('UPDATE groups SET awaiting = ?, answered = ? WHERE id = ? AND account_id = ?').run(+awaiting, +answered, groupId, accountId);
  };
  const setMembers = (accountId, groupId, members) => {
    q('DELETE FROM group_members WHERE group_id = ? AND account_id = ?').run(groupId, accountId);
    for (const m of new Set(members)) q('INSERT INTO group_members (account_id, group_id, member) VALUES (?, ?, ?)').run(accountId, groupId, m);
  };
  /** Each keyword once, however it is spelled. */
  const setKeywords = (accountId, groupId, keywords) => {
    q('DELETE FROM group_keywords WHERE group_id = ? AND account_id = ?').run(groupId, accountId);
    for (const k of new Map(keywords.map((x) => [keywordKey(x), x])).values()) q('INSERT INTO group_keywords (account_id, group_id, keyword) VALUES (?, ?, ?)').run(accountId, groupId, k);
  };
  const setMatch = (accountId, groupId, match) => q('UPDATE groups SET combine = ? WHERE id = ? AND account_id = ?').run(match === 'either' ? 'either' : 'both', groupId, accountId);
  /** The keywords of all groups, each once, lower case. */
  const keywordsOf = (accountId) => [...new Set(q('SELECT keyword FROM group_keywords WHERE account_id = ?').all(accountId).map((r) => keywordKey(r.keyword)))];
  /** What was found for keywords no group has any more goes. */
  const forgetKeywords = (accountId) => {
    const kept = JSON.stringify(keywordsOf(accountId));
    for (const table of ['keyword_hits', 'keyword_scans']) q(`DELETE FROM ${table} WHERE account_id = ? AND keyword NOT IN (SELECT value FROM json_each(?))`).run(accountId, kept);
  };

  const userFoldersOf = (accountId) => q('SELECT id, parent_id AS parent, name, color FROM user_folders WHERE account_id = ? ORDER BY position, name COLLATE NOCASE, id').all(accountId).map((r) => ({ ...r }));
  const folderOf = (accountId, conversationId) => q('SELECT folder_id AS id FROM conversation_folder WHERE account_id = ? AND conversation_id = ?').get(accountId, conversationId)?.id ?? null;
  /** The folder itself and everything inside it. */
  const subtree = (all, id) => [id, ...all.filter((f) => f.parent === id).flatMap((f) => subtree(all, f.id))];
  const levelOf = (all, id) => (id === null ? 0 : 1 + levelOf(all, all.find((f) => f.id === id).parent));
  const heightOf = (all, id) => 1 + Math.max(0, ...all.filter((f) => f.parent === id).map((f) => heightOf(all, f.id)));
  const fileIn = (accountId, conversationId, folderId) => {
    touch(accountId, conversationId);
    if (folderId === null) q('DELETE FROM conversation_folder WHERE conversation_id = ? AND account_id = ?').run(conversationId, accountId);
    else q('INSERT INTO conversation_folder (conversation_id, account_id, folder_id) VALUES (?, ?, ?) ON CONFLICT (conversation_id) DO UPDATE SET folder_id = excluded.folder_id').run(conversationId, accountId, folderId);
  };
  /** As nextPosition, among the folders of one level: last once they have an order, else by name (0). */
  const nextInLevel = (accountId, parent) => {
    const top = q('SELECT max(position) AS top FROM user_folders WHERE account_id = ? AND ifnull(parent_id, 0) = ?').get(accountId, parent ?? 0).top ?? 0;
    return top > 0 ? top + 1 : 0;
  };
  const insertFolder = (accountId, name, parent, position = nextInLevel(accountId, parent), color = 'gray') =>
    Number(q('INSERT INTO user_folders (account_id, parent_id, name, position, color) VALUES (?, ?, ?, ?, ?)').run(accountId, parent, name, position, color).lastInsertRowid);

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function findConversation(accountId, self, m) {
    const refs = [m.messageId, ...m.links].slice(0, 200);
    const linked = db.prepare(
      `SELECT DISTINCT m.conversation_id AS id FROM links l JOIN messages m ON m.id = l.message_row
       WHERE l.account_id = ? AND l.ref IN (${marks(refs)}) ORDER BY id`).all(accountId, ...refs).map((r) => r.id);
    if (linked.length) return linked;
    const candidates = q(`SELECT * FROM messages WHERE account_id = ? AND subject_key = ? ORDER BY received_at DESC LIMIT 50`)
      .all(accountId, baseSubject(m.subject)).map(toMessage)
      .map((c) => ({ conversationId: c.conversationId, subjectKey: baseSubject(c.subject), reply: isReplySubject(c.subject), addresses: [c.from, ...c.to], receivedAt: c.receivedAt }));
    const match = matchBySubject({ ...m, to: m.recipients.map((p) => p.address) }, candidates, self);
    return match ? [match] : [];
  }

  /** A late mail can prove that two conversations are one. A manual move survives only if both agree. */
  function merge(accountId, [keep, ...rest]) {
    touch(accountId, keep, ...rest);
    const manual = (id) => toManual(q('SELECT * FROM conversations WHERE id = ? AND account_id = ?').get(id, accountId));
    for (const id of rest) {
      if (manual(id)?.state !== manual(keep)?.state) {
        q('UPDATE conversations SET manual_state = NULL WHERE id = ? AND account_id = ?').run(keep, accountId);
      }
      q('UPDATE messages SET conversation_id = ? WHERE conversation_id = ? AND account_id = ?').run(keep, id, accountId);
      // Tags add up: the merged conversation keeps every tag either part had.
      q(`INSERT OR IGNORE INTO conversation_tags (account_id, conversation_id, tag_id)
         SELECT account_id, ?, tag_id FROM conversation_tags WHERE conversation_id = ? AND account_id = ?`).run(keep, id, accountId);
      // One folder only: the one kept stays where it is, else it goes where the other was.
      q('UPDATE OR IGNORE conversation_folder SET conversation_id = ? WHERE conversation_id = ? AND account_id = ?').run(keep, id, accountId);
      q('DELETE FROM conversations WHERE id = ? AND account_id = ?').run(id, accountId);
    }
    return keep;
  }

  function addMessage(accountId, self, m) {
    // Already here: after an upgrade a folder is read again from the top.
    if (q('SELECT 1 FROM messages WHERE account_id = ? AND folder = ? AND uid = ?').get(accountId, m.folder, m.uid)) return;
    // After a folder rebuild the same mail returns with a new uid: keep its row, so manual moves survive.
    const known = q('SELECT id, conversation_id FROM messages WHERE account_id = ? AND folder = ? AND message_id = ? AND uid IS NULL').get(accountId, m.folder, m.messageId);
    if (known) {
      touch(accountId, known.conversation_id);
      q('UPDATE messages SET uid = ?, seen = ? WHERE id = ?').run(m.uid, +m.seen, known.id);
      return;
    }
    const found = findConversation(accountId, self, m);
    const conversationId = found.length
      ? merge(accountId, found)
      : Number(q('INSERT INTO conversations (account_id) VALUES (?)').run(accountId).lastInsertRowid);
    touch(accountId, conversationId);
    const row = q(`INSERT OR IGNORE INTO messages
      (account_id, conversation_id, folder, uid, message_id, mine, from_name, from_address, reply_to, recipients,
       subject, subject_key, received_at, auto, seen, has_attachments, backfilled, files) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(accountId, conversationId, m.folder, m.uid, m.messageId, +m.mine, m.fromName, m.from, JSON.stringify(m.replyTo),
        JSON.stringify(m.recipients), m.subject, baseSubject(m.subject), m.receivedAt, m.auto, +m.seen, +m.hasAttachments, +!!m.backfilled, m.files ? JSON.stringify(m.files) : null);
    if (!row.changes) return;
    for (const ref of new Set([m.messageId, ...m.links])) {
      q('INSERT OR IGNORE INTO links (account_id, ref, message_row) VALUES (?,?,?)').run(accountId, ref, row.lastInsertRowid);
    }
  }

  return {
    close: () => db.close(),

    account(address, since) {
      q('INSERT OR IGNORE INTO accounts (address, since) VALUES (?, ?)').run(address, since);
      return { ...q('SELECT * FROM accounts WHERE address = ?').get(address) };
    },
    setPollSeconds: (accountId, seconds) => q('UPDATE accounts SET poll_seconds = ? WHERE id = ?').run(seconds, accountId),

    folder: (accountId, folder) => q('SELECT uidvalidity, last_uid AS lastUid, older_than AS olderThan FROM folders WHERE account_id = ? AND path = ?').get(accountId, folder),

    /** How many mails of each folder are in the app: folder -> count. For the mailbox numbers in Settings and the log. */
    mailCounts: (accountId) => new Map(q('SELECT folder, count(*) AS n FROM messages WHERE account_id = ? AND uid IS NOT NULL GROUP BY folder').all(accountId).map((r) => [r.folder, r.n])),

    /** Whether older mail is still being loaded into any folder. */
    loadingOlder: (accountId) => !!q('SELECT 1 FROM folders WHERE account_id = ? AND older_than > 0').get(accountId),

    knownUids: (accountId, folder) =>
      q('SELECT id, uid, seen FROM messages WHERE account_id = ? AND folder = ? AND uid IS NOT NULL ORDER BY uid').all(accountId, folder),

    /** Applies one sync round atomically. Returns whether anything visible changed. */
    applySync(accountId, self, { folders, added, removed, seen }) {
      return transaction(() => {
        const emptied = new Set();
        if (folders.some((f) => f.reset)) touchAll(accountId);
        for (const f of folders) {
          if (!f.reset) continue;
          q('UPDATE messages SET uid = NULL WHERE account_id = ? AND folder = ?').run(accountId, f.path);
          for (const table of ['keyword_hits', 'keyword_scans']) q(`DELETE FROM ${table} WHERE account_id = ? AND folder = ?`).run(accountId, f.path); // the uids are other mails now
        }
        for (const m of [...added].sort((a, b) => a.receivedAt - b.receivedAt)) addMessage(accountId, self, m);
        for (const id of removed) {
          const conversation = conversationOf(accountId, id);
          if (conversation === undefined) continue;
          touch(accountId, conversation);
          emptied.add(conversation);
          q('DELETE FROM keyword_hits WHERE account_id = ? AND (folder, uid) IN (SELECT folder, uid FROM messages WHERE id = ? AND account_id = ?)').run(accountId, id, accountId);
          q('DELETE FROM messages WHERE id = ? AND account_id = ?').run(id, accountId);
        }
        for (const s of seen) {
          touch(accountId, conversationOf(accountId, s.id));
          q('UPDATE messages SET seen = ? WHERE id = ? AND account_id = ?').run(+s.seen, s.id, accountId);
        }
        for (const f of folders) {
          if (f.reset) {
            for (const r of q('SELECT DISTINCT conversation_id AS id FROM messages WHERE account_id = ? AND folder = ? AND uid IS NULL').all(accountId, f.path)) emptied.add(r.id);
            q('DELETE FROM messages WHERE account_id = ? AND folder = ? AND uid IS NULL').run(accountId, f.path);
          }
          q(`INSERT INTO folders (account_id, path, uidvalidity, last_uid, older_than) VALUES (?,?,?,?,?)
             ON CONFLICT (account_id, path) DO UPDATE SET uidvalidity = excluded.uidvalidity, last_uid = excluded.last_uid, older_than = excluded.older_than`)
            .run(accountId, f.path, f.uidvalidity, f.lastUid, f.olderThan ?? 0);
        }
        // Only conversations that lost mail can be empty; the account id lets the check use the index.
        for (const id of emptied) {
          q('DELETE FROM conversations WHERE id = ? AND account_id = ? AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.account_id = ? AND m.conversation_id = ?)').run(id, accountId, accountId, id);
        }
        return added.length + removed.length + seen.length > 0 || folders.some((f) => f.reset);
      });
    },

    /** @returns {Array<{id:number, manual:object|null, tags:number[], keywords:string[], messages:object[]}>} keywords: of groups, found in the text of its mails */
    conversations(accountId) {
      const byId = new Map(q('SELECT * FROM conversations WHERE account_id = ?').all(accountId)
        .map((c) => [c.id, { id: c.id, manual: toManual(c), tags: [], userFolder: null, keywords: [], messages: [] }]));
      for (const row of q('SELECT conversation_id, folder_id FROM conversation_folder WHERE account_id = ?').all(accountId)) {
        const found = byId.get(row.conversation_id);
        if (found) found.userFolder = row.folder_id;
      }
      for (const row of q('SELECT * FROM messages WHERE account_id = ? ORDER BY received_at, id').all(accountId)) {
        byId.get(row.conversation_id)?.messages.push(toMessage(row));
      }
      for (const row of q('SELECT conversation_id, tag_id FROM conversation_tags WHERE account_id = ? ORDER BY tag_id').all(accountId)) {
        byId.get(row.conversation_id)?.tags.push(row.tag_id);
      }
      for (const row of q(`SELECT DISTINCT m.conversation_id AS id, h.keyword FROM keyword_hits h
        JOIN messages m ON m.account_id = h.account_id AND m.folder = h.folder AND m.uid = h.uid WHERE h.account_id = ?`).all(accountId)) byId.get(row.id)?.keywords.push(row.keyword);
      return [...byId.values()].filter((c) => c.messages.length);
    },

    conversation(accountId, id) {
      const row = q('SELECT * FROM conversations WHERE account_id = ? AND id = ?').get(accountId, id);
      if (!row) return null;
      const messages = q('SELECT * FROM messages WHERE account_id = ? AND conversation_id = ? ORDER BY received_at, id').all(accountId, id).map(toMessage);
      const tags = q('SELECT tag_id FROM conversation_tags WHERE account_id = ? AND conversation_id = ? ORDER BY tag_id').all(accountId, id).map((r) => r.tag_id);
      const keywords = q(`SELECT DISTINCT h.keyword FROM messages m JOIN keyword_hits h ON h.account_id = m.account_id AND h.folder = m.folder AND h.uid = m.uid
        WHERE m.account_id = ? AND m.conversation_id = ?`).all(accountId, id).map((r) => r.keyword); // in the text of its mails
      return { id, manual: toManual(row), tags, userFolder: folderOf(accountId, id), keywords, messages };
    },

    /** What a search looks at, for many conversations in one go: Map(conversation id -> its mails, oldest first). */
    headersOf(accountId, ids) {
      const found = new Map(ids.map((id) => [id, []]));
      const sql = 'SELECT conversation_id AS id, mine, from_name, from_address, recipients, subject, received_at FROM messages WHERE account_id = ?';
      // Few: each through the index. Many: one pass over the account's mails is quicker than thousands of look-ups.
      const rows = ids.length <= 3000 ? q(`${sql} AND conversation_id IN (SELECT value FROM json_each(?)) ORDER BY received_at, id`).all(accountId, JSON.stringify(ids)) : q(`${sql} ORDER BY received_at, id`).all(accountId);
      for (const r of rows) found.get(r.id)?.push({ mine: !!r.mine, fromName: r.from_name, from: r.from_address, recipients: JSON.parse(r.recipients), subject: r.subject, receivedAt: r.received_at });
      return found;
    },

    /** Which conversations changed since the last call: a Set of ids, or 'all'. The first call is always 'all'. */
    takeTouched(accountId) {
      const set = touched.has(accountId) ? touched.get(accountId) : 'all';
      touched.set(accountId, new Set());
      return set;
    },

    /** Conversations with a mail whose subject, sender or recipients contain `text` (lower case). */
    conversationsMatching(accountId, text) {
      return new Set(q(`SELECT DISTINCT conversation_id AS id FROM messages WHERE account_id = ? AND (instr(lower(subject), ?) > 0
        OR instr(lower(from_address), ?) > 0 OR instr(lower(from_name), ?) > 0 OR instr(lower(recipients), ?) > 0)`).all(accountId, text, text, text, text).map((r) => r.id));
    },

    // ---- backup: what only this app knows, matched to mail by Message-ID so it fits another PC's database ----

    backup(accountId) {
      const tagNames = new Map(q('SELECT id, name FROM tags WHERE account_id = ?').all(accountId).map((t) => [t.id, t.name]));
      const conversations = [];
      // Folders travel as their names from the top, since ids differ on another PC.
      const allFolders = userFoldersOf(accountId);
      const pathOf = (id) => { const found = allFolders.find((x) => x.id === id); return found ? [...pathOf(found.parent), found.name] : []; };
      for (const c of q(`SELECT * FROM conversations WHERE account_id = ? AND (manual_state IS NOT NULL
        OR EXISTS (SELECT 1 FROM conversation_tags t WHERE t.conversation_id = conversations.id AND t.account_id = conversations.account_id)
        OR EXISTS (SELECT 1 FROM conversation_folder f WHERE f.conversation_id = conversations.id AND f.account_id = conversations.account_id))`).all(accountId)) {
        const messages = q('SELECT id, message_id FROM messages WHERE account_id = ? AND conversation_id = ? ORDER BY id').all(accountId, c.id);
        if (!messages.length) continue;
        const manual = toManual(c);
        conversations.push({
          messages: [...new Set(messages.map((m) => m.message_id))],
          tags: q('SELECT tag_id FROM conversation_tags WHERE account_id = ? AND conversation_id = ?').all(accountId, c.id).map((r) => tagNames.get(r.tag_id)).filter(Boolean),
          folder: pathOf(folderOf(accountId, c.id)),
          // `through` as the mails that existed at the click, since row ids differ on another PC.
          manual: manual && { state: manual.state, at: manual.at, until: manual.until ?? null, through: [...new Set(messages.filter((m) => m.id <= manual.through).map((m) => m.message_id))] },
        });
      }
      return {
        tags: q('SELECT name, color FROM tags WHERE account_id = ? ORDER BY position, name').all(accountId).map((r) => ({ ...r })),
        folders: (function inOrder(parent) { return allFolders.filter((x) => x.parent === parent).flatMap((x) => [{ path: pathOf(x.id), color: x.color }, ...inOrder(x.id)]); })(null),
        groups: groupsOf(accountId).map(({ name, color, members, keywords, match, filter }) => ({ name, color, members, keywords, match, filter })),
        replies: q('SELECT name, body FROM replies WHERE account_id = ? ORDER BY name').all(accountId).map((r) => ({ ...r })),
        signature: q('SELECT html FROM signatures WHERE account_id = ?').get(accountId)?.html ?? '',
        conversations,
      };
    },

    /**
     * Adds a backup to what is here; nothing here is removed. Values are already checked by the caller.
     * A hand move replaces this PC's only if it is newer. Returns what was added.
     */
    restore(accountId, data) {
      return transaction(() => {
        const result = { tags: 0, folders: 0, groups: 0, replies: 0, signature: false, conversations: 0, unmatched: 0 };
        const tagIds = new Map(q('SELECT id, name FROM tags WHERE account_id = ?').all(accountId).map((t) => [t.name.toLowerCase(), t.id]));
        for (const t of data.tags) {
          if (tagIds.has(t.name.toLowerCase())) continue;
          tagIds.set(t.name.toLowerCase(), Number(q('INSERT INTO tags (account_id, name, color, position) VALUES (?, ?, ?, ?)').run(accountId, t.name, t.color, nextPosition('tags', accountId)).lastInsertRowid));
          result.tags += 1;
        }
        // Folders by path: the missing ones are added.
        const folderAt = (names, color) => { // the colour is for the last one, if it is new
          let parent = null;
          for (const [i, name] of names.entries()) {
            const found = q('SELECT id FROM user_folders WHERE account_id = ? AND ifnull(parent_id, 0) = ? AND name = ? COLLATE NOCASE').get(accountId, parent ?? 0, name);
            if (!found) result.folders += 1;
            // A new one goes after those of its level, so the backup's order is kept.
            parent = found?.id ?? insertFolder(accountId, name, parent, q('SELECT coalesce(max(position), 0) + 1 AS n FROM user_folders WHERE account_id = ? AND ifnull(parent_id, 0) = ?').get(accountId, parent ?? 0).n, i === names.length - 1 ? color : undefined);
          }
          return parent;
        };
        for (const folder of data.folders ?? []) folderAt(folder.path, folder.color); // one already here keeps its own
        // Groups by name: a missing one is added, one that is here gets the members it lacks.
        const groupIds = new Map(q('SELECT id, name FROM groups WHERE account_id = ?').all(accountId).map((g) => [g.name.toLowerCase(), g.id]));
        for (const g of data.groups ?? []) {
          let id = groupIds.get(g.name.toLowerCase());
          if (!id) {
            id = Number(q('INSERT INTO groups (account_id, name, color, position) VALUES (?, ?, ?, ?)').run(accountId, g.name, g.color ?? 'gray', nextPosition('groups', accountId)).lastInsertRowid);
            setFilter(accountId, id, g.filter); // a group already here keeps its own filter
            setMatch(accountId, id, g.match);
            groupIds.set(g.name.toLowerCase(), id);
            result.groups += 1;
          }
          for (const m of g.members) q('INSERT OR IGNORE INTO group_members (account_id, group_id, member) VALUES (?, ?, ?)').run(accountId, id, m);
          const here = q('SELECT keyword FROM group_keywords WHERE group_id = ? AND account_id = ?').all(id, accountId).map((r) => r.keyword);
          if (g.keywords?.length) setKeywords(accountId, id, [...g.keywords, ...here].slice(-MAX_KEYWORDS)); // in the spelling that is here
        }
        for (const r of data.replies) {
          if (q('SELECT 1 FROM replies WHERE account_id = ? AND name = ? AND body = ?').get(accountId, r.name, r.body)) continue;
          q('INSERT INTO replies (account_id, name, body) VALUES (?, ?, ?)').run(accountId, r.name, r.body);
          result.replies += 1;
        }
        if (data.signature && !q('SELECT 1 FROM signatures WHERE account_id = ? AND html <> ?').get(accountId, '')) {
          q('INSERT INTO signatures (account_id, html) VALUES (?, ?) ON CONFLICT (account_id) DO UPDATE SET html = excluded.html').run(accountId, data.signature);
          result.signature = true;
        }
        const find = (ids) => (ids.length ? db.prepare(`SELECT id, conversation_id FROM messages WHERE account_id = ? AND message_id IN (${marks(ids)})`).all(accountId, ...ids) : []);
        for (const c of data.conversations) {
          const rows = find(c.messages);
          const here = [...new Set(rows.map((r) => r.conversation_id))];
          if (!here.length) { result.unmatched += 1; continue; }
          result.conversations += 1;
          const through = c.manual ? Math.max(0, ...find(c.manual.through).map((r) => r.id)) : 0;
          for (const id of here) {
            touch(accountId, id);
            for (const name of c.tags) {
              const tagId = tagIds.get(name.toLowerCase());
              if (tagId) q('INSERT OR IGNORE INTO conversation_tags (account_id, conversation_id, tag_id) VALUES (?, ?, ?)').run(accountId, id, tagId);
            }
            if (c.folder?.length && folderOf(accountId, id) === null) fileIn(accountId, id, folderAt(c.folder)); // one already filed stays
            if (!c.manual || !through) continue;
            const mine = q('SELECT manual_at FROM conversations WHERE id = ? AND account_id = ?').get(id, accountId);
            if (mine?.manual_at && mine.manual_at >= c.manual.at) continue;
            q('UPDATE conversations SET manual_state = ?, manual_through = ?, manual_at = ?, manual_until = ? WHERE id = ? AND account_id = ?')
              .run(c.manual.state, through, c.manual.at, c.manual.until, id, accountId);
          }
        }
        return result;
      });
    },

    // ---- signature ----

    signature: (accountId) => q('SELECT html FROM signatures WHERE account_id = ?').get(accountId)?.html ?? '',
    setSignature(accountId, html) {
      q('INSERT INTO signatures (account_id, html) VALUES (?, ?) ON CONFLICT (account_id) DO UPDATE SET html = excluded.html').run(accountId, html);
    },

    // ---- reply templates and drafts ----

    replies: (accountId) => q('SELECT id, name, body FROM replies WHERE account_id = ? ORDER BY name COLLATE NOCASE, id').all(accountId).map((r) => ({ ...r })),
    addReply(accountId, name, body) {
      const id = Number(q('INSERT INTO replies (account_id, name, body) VALUES (?, ?, ?)').run(accountId, name, body).lastInsertRowid);
      return { id, name, body };
    },
    updateReply(accountId, id, name, body) {
      q('UPDATE replies SET name = ?, body = ? WHERE id = ? AND account_id = ?').run(name, body, id, accountId);
      const row = q('SELECT id, name, body FROM replies WHERE id = ? AND account_id = ?').get(id, accountId);
      return row ? { ...row } : null;
    },
    deleteReply: (accountId, id) => q('DELETE FROM replies WHERE id = ? AND account_id = ?').run(id, accountId).changes > 0,

    draft: (accountId, key) => { const row = q('SELECT data FROM drafts WHERE account_id = ? AND key = ?').get(accountId, key); return row ? JSON.parse(row.data) : null; },
    saveDraft(accountId, key, data, at) {
      q('INSERT INTO drafts (account_id, key, data, updated_at) VALUES (?,?,?,?) ON CONFLICT (account_id, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
        .run(accountId, key, JSON.stringify(data), at);
    },
    deleteDraft: (accountId, key) => q('DELETE FROM drafts WHERE account_id = ? AND key = ?').run(accountId, key).changes > 0,

    // ---- scheduled mail ----

    addScheduled(accountId, id, { source = null, key = null, draft = null, files = 0 }, at) {
      q('INSERT OR REPLACE INTO scheduled (account_id, draft_id, source, key, draft, files, created_at) VALUES (?,?,?,?,?,?,?)').run(accountId, id, source, key, draft && JSON.stringify(draft), files, at);
    },
    scheduled(accountId, id) {
      const row = q('SELECT source, key, draft, files FROM scheduled WHERE account_id = ? AND draft_id = ?').get(accountId, id);
      return row ? { source: row.source, key: row.key, draft: row.draft && JSON.parse(row.draft), files: row.files } : null;
    },
    deleteScheduled: (accountId, id) => q('DELETE FROM scheduled WHERE account_id = ? AND draft_id = ?').run(accountId, id).changes > 0,
    /** Forgets what the mail server no longer holds (sent, or deleted elsewhere). Rows newer than its list stay. */
    pruneScheduled(accountId, ids, before) {
      const kept = new Set(ids);
      for (const { id } of q('SELECT draft_id AS id FROM scheduled WHERE account_id = ? AND created_at < ?').all(accountId, before)) {
        if (!kept.has(id)) q('DELETE FROM scheduled WHERE account_id = ? AND draft_id = ?').run(accountId, id);
      }
    },

    // The chosen time of a scheduled mail; unlike the rows above it stays when the mail has gone out.
    keepScheduledTime: (accountId, marker, id, at) => { q('INSERT OR REPLACE INTO scheduled_times (account_id, marker, draft_id, at) VALUES (?,?,?,?)').run(accountId, marker, id, at); },
    moveScheduledTime: (accountId, id, at) => { q('UPDATE scheduled_times SET at = ? WHERE account_id = ? AND draft_id = ? AND at <> ?').run(at, accountId, id, at); },
    dropScheduledTime: (accountId, id) => { q('DELETE FROM scheduled_times WHERE account_id = ? AND draft_id = ?').run(accountId, id); },
    scheduledTime: (accountId, marker) => q('SELECT at FROM scheduled_times WHERE account_id = ? AND marker = ?').get(accountId, marker)?.at ?? null,

    /** People this agent has written to or heard from whose name or address contains `text`, most used first. */
    contacts(accountId, text, self, limit = 8) {
      const needle = text.toLowerCase();
      const found = new Map();
      const rows = q(`SELECT from_name, from_address, recipients FROM messages
        WHERE account_id = ? AND (instr(lower(from_address), ?) > 0 OR instr(lower(from_name), ?) > 0 OR instr(lower(recipients), ?) > 0)
        ORDER BY received_at DESC LIMIT 500`).all(accountId, needle, needle, needle);
      for (const r of rows) {
        for (const p of [{ name: r.from_name, address: r.from_address }, ...JSON.parse(r.recipients)]) {
          const address = p.address?.toLowerCase();
          if (!address || address === self) continue;
          if (!address.includes(needle) && !(p.name ?? '').toLowerCase().includes(needle)) continue;
          const hit = found.get(address) ?? { name: '', address, uses: 0 };
          hit.uses += 1;
          hit.name ||= p.name ?? '';
          found.set(address, hit);
        }
      }
      return [...found.values()].sort((a, b) => b.uses - a.uses).slice(0, limit).map(({ name, address }) => ({ name, address }));
    },

    setSeen(accountId, folder, uid, seen) {
      const row = q('SELECT conversation_id AS id FROM messages WHERE account_id = ? AND folder = ? AND uid = ?').get(accountId, folder, uid);
      if (row) touch(accountId, row.id);
      return q('UPDATE messages SET seen = ? WHERE account_id = ? AND folder = ? AND uid = ?').run(+seen, accountId, folder, uid).changes > 0;
    },

    // ---- the agent's folders ----

    userFolders: (accountId) => userFoldersOf(accountId),

    /** @returns the new folder, or null when this account has no such parent. @throws FolderRefused */
    createUserFolder(accountId, name, parent = null, color = 'gray') {
      return transaction(() => {
        const all = userFoldersOf(accountId);
        if (parent !== null && !all.some((f) => f.id === parent)) return null;
        if (levelOf(all, parent) >= FOLDER_DEPTH) throw new FolderRefused('Folders can be nested up to 8 levels.');
        try { return { id: insertFolder(accountId, name, parent, undefined, color), parent, name, color }; } catch (error) { throw duplicateFolder(error); }
      });
    },

    /** Renames, recolours, moves (parent null: directly under Inbox), or several of these. @returns the folder, or null when gone. @throws FolderRefused */
    updateUserFolder(accountId, id, { name, parent, color }) {
      return transaction(() => {
        const all = userFoldersOf(accountId);
        const folder = all.find((f) => f.id === id);
        if (!folder || (parent != null && !all.some((f) => f.id === parent))) return null;
        const next = { id, parent: parent === undefined ? folder.parent : parent, name: name ?? folder.name, color: color ?? folder.color };
        if (next.parent !== folder.parent) {
          if (subtree(all, id).includes(next.parent)) throw new FolderRefused('A folder cannot be moved into itself.');
          if (levelOf(all, next.parent) + heightOf(all, id) > FOLDER_DEPTH) throw new FolderRefused('Folders can be nested up to 8 levels.');
        }
        const position = next.parent === folder.parent ? null : nextInLevel(accountId, next.parent); // moved: last in its new level
        try { q('UPDATE user_folders SET parent_id = ?, name = ?, color = ?, position = coalesce(?, position) WHERE id = ? AND account_id = ?').run(next.parent, next.name, next.color, position, id, accountId); } catch (error) { throw duplicateFolder(error); }
        return next;
      });
    },

    /** Saves the order of the folders in one level. Ids of another level (or account) are ignored; those not named follow. */
    setUserFolderOrder(accountId, parent, ids) {
      const level = userFoldersOf(accountId).filter((f) => f.parent === parent).map((f) => f.id);
      const first = [...new Set(ids)].filter((id) => level.includes(id));
      transaction(() => [...first, ...level.filter((id) => !first.includes(id))].forEach((id, i) => q('UPDATE user_folders SET position = ? WHERE id = ? AND account_id = ?').run(i + 1, id, accountId)));
    },

    /** Deletes a folder and those inside it. Their conversations go to the folder above; no mail is deleted. */
    deleteUserFolder(accountId, id) {
      return transaction(() => {
        const all = userFoldersOf(accountId);
        const folder = all.find((f) => f.id === id);
        if (!folder) return false;
        for (const inside of subtree(all, id)) {
          for (const row of q('SELECT conversation_id AS id FROM conversation_folder WHERE folder_id = ? AND account_id = ?').all(inside, accountId)) fileIn(accountId, row.id, folder.parent);
        }
        q('DELETE FROM user_folders WHERE id = ? AND account_id = ?').run(id, accountId);
        return true;
      });
    },

    /** Puts conversations in a folder (null: back under Inbox). @returns how many, or null when there is no such folder. */
    fileConversations(accountId, ids, folderId) {
      return transaction(() => {
        if (folderId !== null && !q('SELECT 1 FROM user_folders WHERE id = ? AND account_id = ?').get(folderId, accountId)) return null;
        const here = [...new Set(ids)].filter((id) => q('SELECT 1 FROM conversations WHERE id = ? AND account_id = ?').get(id, accountId));
        for (const id of here) fileIn(accountId, id, folderId);
        return here.length;
      });
    },

    // ---- groups: no touch(), since which conversations are in a group is worked out on every read ----

    groups: (accountId) => groupsOf(accountId),
    setGroupOrder: (accountId, ids) => saveOrder('groups', accountId, ids),
    setTagOrder: (accountId, ids) => saveOrder('tags', accountId, ids),

    /** @throws DuplicateGroup */
    createGroup(accountId, name, members, filter, color = 'gray', keywords = [], match = 'both') {
      return transaction(() => {
        let id;
        try { id = Number(q('INSERT INTO groups (account_id, name, color, position) VALUES (?, ?, ?, ?)').run(accountId, name, color, nextPosition('groups', accountId)).lastInsertRowid); } catch (error) { throw duplicateGroup(error); }
        setMembers(accountId, id, members);
        setKeywords(accountId, id, keywords);
        setMatch(accountId, id, match);
        setFilter(accountId, id, filter);
        return groupsOf(accountId).find((g) => g.id === id);
      });
    },

    /** @returns the changed group, or null when this account has no such group. @throws DuplicateGroup */
    updateGroup(accountId, id, { name, members, keywords, match, filter, color }) {
      return transaction(() => {
        if (!q('SELECT 1 FROM groups WHERE id = ? AND account_id = ?').get(id, accountId)) return null;
        try { if (name !== undefined) q('UPDATE groups SET name = ? WHERE id = ? AND account_id = ?').run(name, id, accountId); } catch (error) { throw duplicateGroup(error); }
        if (color !== undefined) q('UPDATE groups SET color = ? WHERE id = ? AND account_id = ?').run(color, id, accountId);
        if (members !== undefined) setMembers(accountId, id, members);
        if (keywords !== undefined) { setKeywords(accountId, id, keywords); forgetKeywords(accountId); }
        if (match !== undefined) setMatch(accountId, id, match);
        if (filter !== undefined) setFilter(accountId, id, filter);
        return groupsOf(accountId).find((g) => g.id === id);
      });
    },

    deleteGroup(accountId, id) {
      const gone = q('DELETE FROM groups WHERE id = ? AND account_id = ?').run(id, accountId).changes > 0;
      if (gone) forgetKeywords(accountId);
      return gone;
    },

    // ---- the keywords of groups in the mail text (src/mail/keyword-scan.js) ----

    keywords: (accountId) => keywordsOf(accountId),
    /** How far each keyword was looked for in a folder: Map(keyword -> uid). One that is missing was never looked for there. */
    keywordScans: (accountId, folder) => new Map(q('SELECT keyword, through FROM keyword_scans WHERE account_id = ? AND folder = ?').all(accountId, folder).map((r) => [r.keyword, r.through])),
    /** Written only when the keyword was looked for in all of it, so a search that broke off is done again. Not for a keyword that went meanwhile. */
    setKeywordScan(accountId, folder, keyword, through) {
      if (keywordsOf(accountId).includes(keyword)) q('INSERT INTO keyword_scans (account_id, folder, keyword, through) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET through = excluded.through').run(accountId, folder, keyword, through);
    },
    /** @param {Array<{uid: number, keyword: string}>} hits @returns whether any of them is new */
    addKeywordHits(accountId, folder, hits) {
      return transaction(() => {
        const wanted = new Set(keywordsOf(accountId));
        let added = false;
        for (const { uid, keyword } of hits) {
          if (!wanted.has(keyword) || !q('INSERT OR IGNORE INTO keyword_hits (account_id, folder, uid, keyword) VALUES (?,?,?,?)').run(accountId, folder, uid, keyword).changes) continue;
          added = true;
          touch(accountId, q('SELECT conversation_id AS id FROM messages WHERE account_id = ? AND folder = ? AND uid = ?').get(accountId, folder, uid)?.id);
        }
        return added;
      });
    },
    /** The mails of a folder with a uid above `uid`, at most `limit` of them. */
    uidsAfter: (accountId, folder, uid, limit) => q('SELECT uid FROM messages WHERE account_id = ? AND folder = ? AND uid > ? ORDER BY uid LIMIT ?').all(accountId, folder, uid, limit).map((r) => r.uid),
    /** Mails with attachments whose names were never read (mail loaded by an older version), newest first. */
    withoutFileNames: (accountId, folder, limit) => q('SELECT uid FROM messages WHERE account_id = ? AND folder = ? AND uid IS NOT NULL AND has_attachments = 1 AND files IS NULL ORDER BY uid DESC LIMIT ?').all(accountId, folder, limit).map((r) => r.uid),
    /** @param {Map<number, string[]>} names uid -> file names */
    setFileNames(accountId, folder, names) {
      transaction(() => {
        for (const [uid, files] of names) {
          q('UPDATE messages SET files = ? WHERE account_id = ? AND folder = ? AND uid = ?').run(JSON.stringify(files), accountId, folder, uid);
          touch(accountId, q('SELECT conversation_id AS id FROM messages WHERE account_id = ? AND folder = ? AND uid = ?').get(accountId, folder, uid)?.id);
        }
      });
    },

    /**
     * The team's starting groups (config.defaultGroups: { name, members, filter, plain }), each given once by name.
     * One the agent deleted or renamed stays that way; one added to the team settings later is given at the next sign-in.
     * Before 0.12 the groups were given all at once (groups_seeded) and only as single domains: those, the `plain` ones,
     * count as given already, so a deleted one does not come back.
     */
    seedGroups(accountId, defaults) {
      transaction(() => {
        const before012 = q('SELECT groups_seeded FROM accounts WHERE id = ?').get(accountId)?.groups_seeded
          && !q('SELECT 1 FROM seeded_groups WHERE account_id = ?').get(accountId);
        q('UPDATE accounts SET groups_seeded = 1 WHERE id = ?').run(accountId);
        for (const g of defaults) {
          if (q('SELECT 1 FROM seeded_groups WHERE account_id = ? AND name = ?').get(accountId, g.name)) continue;
          q('INSERT INTO seeded_groups (account_id, name) VALUES (?, ?)').run(accountId, g.name);
          if (before012 && g.plain) continue;
          if (q('SELECT 1 FROM groups WHERE account_id = ? AND name = ? COLLATE NOCASE').get(accountId, g.name)) continue;
          const id = Number(q('INSERT INTO groups (account_id, name, position) VALUES (?, ?, ?)').run(accountId, g.name, nextPosition('groups', accountId)).lastInsertRowid);
          setMembers(accountId, id, g.members);
          setFilter(accountId, id, g.filter);
        }
      });
    },

    // ---- tags ----

    tags: (accountId) => q('SELECT id, name, color FROM tags WHERE account_id = ? ORDER BY position, name COLLATE NOCASE, id').all(accountId).map((r) => ({ ...r })),

    /** @throws DuplicateTag */
    createTag(accountId, name, color) {
      try {
        const id = Number(q('INSERT INTO tags (account_id, name, color, position) VALUES (?, ?, ?, ?)').run(accountId, name, color, nextPosition('tags', accountId)).lastInsertRowid);
        return { id, name, color };
      } catch (error) { throw duplicate(error); }
    },

    /** @returns the changed tag, or null when this account has no such tag. @throws DuplicateTag */
    updateTag(accountId, id, { name, color }) {
      try {
        q('UPDATE tags SET name = coalesce(?, name), color = coalesce(?, color) WHERE id = ? AND account_id = ?').run(name ?? null, color ?? null, id, accountId);
      } catch (error) { throw duplicate(error); }
      const row = q('SELECT id, name, color FROM tags WHERE id = ? AND account_id = ?').get(id, accountId);
      return row ? { ...row } : null;
    },

    deleteTag(accountId, id) {
      touch(accountId, ...q('SELECT conversation_id AS id FROM conversation_tags WHERE tag_id = ? AND account_id = ?').all(id, accountId).map((r) => r.id));
      return q('DELETE FROM tags WHERE id = ? AND account_id = ?').run(id, accountId).changes > 0;
    },

    /** Replaces a conversation's tags. Ids of other accounts' tags are ignored. Returns null when the conversation is gone. */
    setTags(accountId, conversationId, tagIds) {
      return transaction(() => {
        if (!q('SELECT 1 FROM conversations WHERE id = ? AND account_id = ?').get(conversationId, accountId)) return null;
        touch(accountId, conversationId);
        q('DELETE FROM conversation_tags WHERE conversation_id = ? AND account_id = ?').run(conversationId, accountId);
        for (const tagId of new Set(tagIds)) {
          q(`INSERT INTO conversation_tags (account_id, conversation_id, tag_id)
             SELECT account_id, ?, id FROM tags WHERE id = ? AND account_id = ?`).run(conversationId, tagId, accountId);
        }
        return q('SELECT tag_id FROM conversation_tags WHERE account_id = ? AND conversation_id = ? ORDER BY tag_id').all(accountId, conversationId).map((r) => r.tag_id);
      });
    },

    /** `through` is the newest message the agent could see when they clicked. */
    move(accountId, id, state, through, at, until = null) {
      touch(accountId, id);
      return q('UPDATE conversations SET manual_state = ?, manual_through = ?, manual_at = ?, manual_until = ? WHERE id = ? AND account_id = ?')
        .run(state, through, at, until, id, accountId).changes > 0;
    },

    findMessage(accountId, messageId) {
      const row = q('SELECT * FROM messages WHERE account_id = ? AND message_id = ? ORDER BY mine DESC LIMIT 1').get(accountId, messageId);
      return row ? toMessage(row) : null;
    },

    conversationsByUid(accountId, folder, uids) {
      return new Map(q('SELECT uid, conversation_id AS id FROM messages WHERE account_id = ? AND folder = ? AND uid IN (SELECT value FROM json_each(?))')
        .all(accountId, folder, JSON.stringify(uids)).map((r) => [r.uid, r.id]));
    },

    /** What the list of a folder shows of these mails and never changes: Map(uid -> header). Those not loaded yet are missing. */
    headersByUid(accountId, folder, uids) {
      return new Map(q(`SELECT uid, mine, from_name, from_address, recipients, subject, received_at, has_attachments FROM messages
        WHERE account_id = ? AND folder = ? AND uid IN (SELECT value FROM json_each(?))`).all(accountId, folder, JSON.stringify(uids))
        .map((r) => [r.uid, { uid: r.uid, mine: !!r.mine, hasAttachments: !!r.has_attachments, from: { name: r.from_name, address: r.from_address }, to: JSON.parse(r.recipients), subject: r.subject, receivedAt: r.received_at }]));
    },

    markSeen(accountId, folder, uid) {
      const changed = q('UPDATE messages SET seen = 1 WHERE account_id = ? AND folder = ? AND uid = ? AND seen = 0').run(accountId, folder, uid).changes > 0;
      if (changed) touch(accountId, q('SELECT conversation_id AS id FROM messages WHERE account_id = ? AND folder = ? AND uid = ?').get(accountId, folder, uid)?.id);
      return changed;
    },

    /** The display name this agent last used, e.g. from Outlook. */
    senderName: (accountId) =>
      q(`SELECT from_name AS name FROM messages WHERE account_id = ? AND mine = 1 AND from_name <> '' ORDER BY received_at DESC LIMIT 1`).get(accountId)?.name ?? '',
  };
}
