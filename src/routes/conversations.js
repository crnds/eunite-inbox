// The lists of conversations, one conversation, and what the agent does with it.

import { NotFound } from '../mail/sync.js';
import { ALL, VIEWS, listArrivals, listConversations, listTagged, listGrouped, listFiled, showConversation } from '../mail/view.js';
import { MAX_MAILS } from '../mail/forward.js';
import { HttpError, idParams } from './shared.js';

export function conversationRoutes(app, { config, db }) {
  // ---- conversations ----

  app.get('/api/conversations', {
    schema: { querystring: { type: 'object', properties: {
      category: { enum: [...VIEWS, ALL] }, tag: { type: 'integer' }, group: { type: 'integer' }, userFolder: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 5000, default: 100 },
      unread: { type: 'boolean' }, attachments: { type: 'boolean' }, reverse: { type: 'boolean' }, plain: { type: 'boolean' },
    } } },
  }, async (req) => {
    const { category, tag, group, userFolder, limit, unread, attachments, reverse, plain } = req.query;
    const filters = { unread, attachments, reverse };
    if (!category && tag === undefined && group === undefined && userFolder === undefined) throw new HttpError(400, 'Choose a category, a tag or a group.');
    // On the very first visit, wait for the newest mail instead of showing an empty list.
    if (!db.folder(req.mailbox.account.id, config.incomingFolders[0])) await req.mailbox.sync();
    if (userFolder > 0 && !db.userFolders(req.mailbox.account.id).some((f) => f.id === userFolder)) throw new NotFound('This folder no longer exists.');
    const found = userFolder !== undefined ? listFiled(config, db, req.mailbox, userFolder, limit, Date.now(), filters)
      : group !== undefined ? listGrouped(config, db, req.mailbox, group, limit, Date.now(), filters, plain)
      : tag !== undefined ? listTagged(config, db, req.mailbox, tag, limit, Date.now(), filters)
        : listConversations(config, db, req.mailbox, category, limit, Date.now(), filters);
    if (!found) throw new NotFound('This group no longer exists.');
    const keywords = group !== undefined ? db.groups(req.mailbox.account.id).find((g) => g.id === group)?.keywords ?? [] : [];
    return { ...found, loadingOlder: req.mailbox.loadingOlder, keywordsPending: req.mailbox.lookingFor(keywords) };
  });

  // For noticing new mail: every unread conversation that waits for the agent, and the newest of them to show.
  app.get('/api/arrivals', { schema: { querystring: { type: 'object', properties: { plain: { type: 'boolean' } } } } }, async (req) => {
    if (!db.folder(req.mailbox.account.id, config.incomingFolders[0])) await req.mailbox.sync(); // the very first visit: what is there already is not new
    return { ...listArrivals(config, db, req.mailbox, Date.now(), req.query.plain), loadingOlder: req.mailbox.loadingOlder };
  });

  app.get('/api/conversations/:id', { schema: { params: idParams } }, async (req) => {
    const found = showConversation(config, db, req.mailbox, req.params.id);
    if (!found) throw new NotFound('This conversation is no longer in the mailbox.');
    return found;
  });

  app.post('/api/conversations/:id/move', {
    schema: { params: idParams, body: { type: 'object', required: ['to', 'lastId'], properties: { to: { enum: ['waiting', 'done', 'other', 'snoozed', 'auto'] }, lastId: { type: 'integer' }, until: { type: 'integer' } } } },
  }, async (req) => {
    const state = req.body.to === 'auto' ? null : req.body.to; // auto: forget the manual move, sort by the rules
    const until = state === 'snoozed' ? req.body.until : null;
    if (state === 'snoozed' && !(until > Date.now())) throw new HttpError(400, 'Choose a time in the future.');
    if (!db.move(req.mailbox.account.id, req.params.id, state, req.body.lastId, Date.now(), until)) throw new NotFound('This conversation is no longer in the mailbox.');
    req.mailbox.emit('change', 'mail');
    return { status: showConversation(config, db, req.mailbox, req.params.id).status };
  });

  // Mark conversations read or unread: on the mail server too, so Outlook and phones agree.
  app.post('/api/conversations/read', {
    schema: { body: { type: 'object', required: ['ids', 'seen'], properties: { ids: { type: 'array', maxItems: 5000, items: { type: 'integer' } }, seen: { type: 'boolean' } } } },
  }, async (req) => {
    const accountId = req.mailbox.account.id;
    const items = req.body.ids.flatMap((id) => db.conversation(accountId, id)?.messages ?? []).filter((m) => !m.mine && m.uid != null && m.seen !== req.body.seen)
      .map((m) => ({ folder: m.folder, uid: m.uid }));
    if (items.length) await req.mailbox.setSeen(items, req.body.seen);
    return { changed: items.length };
  });

  // Every mail of these conversations with its size, to forward them together.
  app.post('/api/conversations/mails', {
    schema: { body: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', maxItems: 5000, items: { type: 'integer' } } } } },
  }, async (req) => {
    const accountId = req.mailbox.account.id;
    const mails = req.body.ids.flatMap((id) => db.conversation(accountId, id)?.messages ?? []).filter((m) => m.uid != null)
      .map((m) => ({ folder: m.folder, uid: m.uid, subject: m.subject, from: { name: m.fromName, address: m.from }, date: m.receivedAt }));
    if (mails.length > MAX_MAILS) throw new HttpError(400, `Up to ${MAX_MAILS} mails can be forwarded together. These conversations have ${mails.length}.`);
    const items = await req.mailbox.withSizes(mails);
    if (!items.length) throw new NotFound('These mails are no longer in the mailbox.');
    return { items };
  });

  app.put('/api/conversations/:id/tags', {
    schema: { params: idParams, body: { type: 'object', required: ['tags'], properties: { tags: { type: 'array', maxItems: 100, items: { type: 'integer' } } } } },
  }, async (req) => {
    const tags = db.setTags(req.mailbox.account.id, req.params.id, req.body.tags);
    if (!tags) throw new NotFound('This conversation is no longer in the mailbox.');
    req.mailbox.emit('change', 'mail');
    return { tags };
  });
}
