// What the agent sorts mail with, only in this app: folders, tags and groups.

import { DuplicateTag, DuplicateGroup, FolderRefused, TAG_COLORS } from '../db.js';
import { normalizeMember, isTeamMember, MAX_MEMBERS } from '../mail/groups.js';
import { NotFound } from '../mail/sync.js';
import { readKeywords, MAX_KEYWORDS } from '../../public/js/keywords.js';
import { HttpError, idParams } from './shared.js';

export function organizeRoutes(app, { config, db }) {
  // ---- the agent's folders (only in this app): a tree, one folder per conversation ----

  const folderName = { type: 'string', minLength: 1, maxLength: 200 };
  const parentFolder = { type: ['integer', 'null'] };
  const folderColor = { enum: TAG_COLORS };
  const cleanFolderName = (name) => {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean) throw new HttpError(400, 'Give the folder a name.');
    if (clean.length > 40) throw new HttpError(400, 'Folder names can be up to 40 characters.');
    return clean;
  };
  const folderWork = (req, work) => {
    try {
      const result = work(req.mailbox.account.id);
      if (result === null || result === false) throw new NotFound('This folder no longer exists.');
      req.mailbox.emit('change', 'folders');
      return result;
    } catch (error) {
      if (error instanceof FolderRefused) throw new HttpError(409, error.message);
      throw error;
    }
  };

  app.get('/api/user-folders', async (req) => ({ items: db.userFolders(req.mailbox.account.id) }));

  app.post('/api/user-folders', { schema: { body: { type: 'object', required: ['name'], properties: { name: folderName, parent: parentFolder, color: folderColor } } } },
    async (req) => folderWork(req, (account) => db.createUserFolder(account, cleanFolderName(req.body.name), req.body.parent ?? null, req.body.color)));

  app.put('/api/user-folders/order', { schema: { body: { type: 'object', required: ['parent', 'ids'], additionalProperties: false, properties: { parent: parentFolder, ids: { type: 'array', maxItems: 1000, items: { type: 'integer' } } } } } }, async (req) => {
    db.setUserFolderOrder(req.mailbox.account.id, req.body.parent, req.body.ids);
    req.mailbox.emit('change', 'folders');
    return { items: db.userFolders(req.mailbox.account.id) };
  });

  app.patch('/api/user-folders/:id', { schema: { params: idParams, body: { type: 'object', properties: { name: folderName, parent: parentFolder, color: folderColor } } } },
    async (req) => folderWork(req, (account) => db.updateUserFolder(account, req.params.id, { name: req.body.name === undefined ? undefined : cleanFolderName(req.body.name), parent: req.body.parent, color: req.body.color })));

  app.delete('/api/user-folders/:id', { schema: { params: idParams } },
    async (req) => folderWork(req, (account) => db.deleteUserFolder(account, req.params.id) && { ok: true }));

  app.put('/api/conversations/folder', {
    schema: { body: { type: 'object', required: ['ids', 'folder'], properties: { ids: { type: 'array', maxItems: 5000, items: { type: 'integer' } }, folder: parentFolder } } },
  }, async (req) => folderWork(req, (account) => {
    const changed = db.fileConversations(account, req.body.ids, req.body.folder);
    return changed === null ? null : { changed };
  }));

  // ---- tags ----

  const tagName = { type: 'string', minLength: 1, maxLength: 200 };
  const tagColor = { enum: TAG_COLORS };
  const cleanName = (name, kind = 'tag') => {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean) throw new HttpError(400, `Give the ${kind} a name.`);
    if (clean.length > 40) throw new HttpError(400, `${kind === 'tag' ? 'Tag' : 'Group'} names can be up to 40 characters.`);
    return clean;
  };
  const tagWork = (work) => {
    try { return work(); } catch (error) {
      if (error instanceof DuplicateTag) throw new HttpError(409, 'You already have a tag with this name.');
      throw error;
    }
  };

  app.get('/api/tags', async (req) => ({ items: db.tags(req.mailbox.account.id), colors: TAG_COLORS }));

  app.post('/api/tags', {
    schema: { body: { type: 'object', required: ['name', 'color'], properties: { name: tagName, color: tagColor } } },
  }, async (req) => {
    const tag = tagWork(() => db.createTag(req.mailbox.account.id, cleanName(req.body.name), req.body.color));
    req.mailbox.emit('change', 'tags');
    return tag;
  });

  // The order the agent dragged their tags to in the sidebar.
  app.put('/api/tags/order', { schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: { type: 'array', maxItems: 1000, items: { type: 'integer' } } } } } }, async (req) => {
    db.setTagOrder(req.mailbox.account.id, req.body.ids);
    return { items: db.tags(req.mailbox.account.id) };
  });

  app.patch('/api/tags/:id', {
    schema: { params: idParams, body: { type: 'object', properties: { name: tagName, color: tagColor } } },
  }, async (req) => {
    const { name, color } = req.body;
    const tag = tagWork(() => db.updateTag(req.mailbox.account.id, req.params.id, { name: name === undefined ? undefined : cleanName(name), color }));
    if (!tag) throw new NotFound('This tag no longer exists.');
    req.mailbox.emit('change', 'tags');
    return tag;
  });

  app.delete('/api/tags/:id', { schema: { params: idParams } }, async (req) => {
    if (!db.deleteTag(req.mailbox.account.id, req.params.id)) throw new NotFound('This tag no longer exists.');
    req.mailbox.emit('change', 'tags');
    return { ok: true };
  });

  // ---- groups: conversations by client domain or address and by keyword, matched on every read (src/mail/groups.js) ----

  // filter: Waiting for Respond / Responded, shown by the group only (filterLets in src/mail/view.js); never the categories.
  const groupFilter = { type: 'object', additionalProperties: false, properties: { awaiting: { type: 'boolean' }, answered: { type: 'boolean' } } };
  const groupBody = { type: 'object', properties: { name: tagName, members: { type: 'array', items: { type: 'string', maxLength: 320 } }, keywords: { type: 'array', items: { type: 'string', maxLength: 200 } }, match: { enum: ['both', 'either'] }, filter: groupFilter, color: tagColor } };
  const groupLimit = 512 * 1024; // the usual 64 KB is too little for a long list of members
  const cleanMembers = (members) => {
    if (members.length > MAX_MEMBERS) throw new HttpError(400, 'A group can have up to 1,000 domains and addresses.');
    const clean = [];
    for (const text of members) {
      const member = normalizeMember(text);
      if (!member) throw new HttpError(400, `“${text.trim()}” is not a domain like @abc.com or an email address like john@abc.com.`);
      if (isTeamMember(member, config.teamDomains)) throw new HttpError(400, `${member} is your team’s own address, so it would match almost every conversation.`);
      if (!clean.includes(member)) clean.push(member);
    }
    return clean;
  };
  const cleanKeywords = (keywords) => {
    const { keywords: clean, wrong } = readKeywords(keywords.join('\n'));
    if (wrong.length) throw new HttpError(400, `“${wrong[0].slice(0, 80)}” cannot be a keyword: it needs 2 to 80 characters, with a letter or a number.`);
    if (clean.length > MAX_KEYWORDS) throw new HttpError(400, 'A group can have up to 50 keywords.');
    return clean;
  };
  const groupWork = (work) => {
    try { return work(); } catch (error) {
      if (error instanceof DuplicateGroup) throw new HttpError(409, 'You already have a group with this name.');
      throw error;
    }
  };

  app.get('/api/groups', async (req) => ({ items: db.groups(req.mailbox.account.id) }));

  app.post('/api/groups', { bodyLimit: groupLimit, schema: { body: { ...groupBody, required: ['name'] } } }, async (req) => {
    const group = groupWork(() => db.createGroup(req.mailbox.account.id, cleanName(req.body.name, 'group'), cleanMembers(req.body.members ?? []), req.body.filter, req.body.color, cleanKeywords(req.body.keywords ?? []), req.body.match));
    req.mailbox.emit('change', 'groups');
    req.mailbox.lookForKeywords();
    return group;
  });

  app.put('/api/groups/order', { schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: { type: 'array', maxItems: 1000, items: { type: 'integer' } } } } } }, async (req) => {
    db.setGroupOrder(req.mailbox.account.id, req.body.ids);
    return { items: db.groups(req.mailbox.account.id) };
  });

  app.patch('/api/groups/:id', { bodyLimit: groupLimit, schema: { params: idParams, body: groupBody } }, async (req) => {
    const { name, members, keywords, match, filter, color } = req.body;
    const group = groupWork(() => db.updateGroup(req.mailbox.account.id, req.params.id, {
      name: name === undefined ? undefined : cleanName(name, 'group'), members: members === undefined ? undefined : cleanMembers(members),
      keywords: keywords === undefined ? undefined : cleanKeywords(keywords), match, filter, color,
    }));
    if (!group) throw new NotFound('This group no longer exists.');
    req.mailbox.emit('change', 'groups');
    if (keywords) req.mailbox.lookForKeywords();
    return group;
  });

  app.delete('/api/groups/:id', { schema: { params: idParams } }, async (req) => {
    if (!db.deleteGroup(req.mailbox.account.id, req.params.id)) throw new NotFound('This group no longer exists.');
    req.mailbox.emit('change', 'groups');
    return { ok: true };
  });
}
