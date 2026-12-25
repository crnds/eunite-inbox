// Backup and restore.

import { FOLDER_DEPTH, TAG_COLORS } from '../db.js';
import { normalizeMember, isTeamMember, MAX_MEMBERS } from '../mail/groups.js';
import { cleanSignature, isEmptySignature, MAX_SIGNATURE_BYTES } from '../mail/signature.js';
import { readKeywords, MAX_KEYWORDS } from '../../public/js/keywords.js';
import { HttpError } from './shared.js';

export function backupRoutes(app, { config, db }) {
  // ---- backup: tags, hand moves, reply templates and the signature, to take to another PC ----

  app.get('/api/backup', async (req, reply) => {
    const day = new Date().toISOString().slice(0, 10);
    reply.header('Content-Disposition', `attachment; filename="eunite-inbox-backup-${day}.json"`).type('application/json; charset=utf-8');
    return JSON.stringify({ app: 'eUnite Inbox', version: 1, account: req.mailbox.address, exportedAt: Date.now(), ...db.backup(req.mailbox.account.id) }, null, 1);
  });

  app.post('/api/backup', { bodyLimit: 40 * 1024 * 1024, schema: { body: { type: 'object', required: ['version'], properties: { version: { const: 1 } } } } }, async (req) => {
    if (req.mailbox.loadingOlder) throw new HttpError(409, 'Older mail is still loading. Restore when “Loading older mail” is gone, so every conversation can be found.');
    const body = req.body;
    const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
    const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
    const STATES = ['waiting', 'responded', 'done', 'other', 'snoozed'];
    // A folder path from the top; a name that is not usable drops the whole path.
    const path = (value) => {
      const names = list(value, FOLDER_DEPTH).map((n) => text(n, 200).replace(/\s+/g, ' ').trim().slice(0, 40));
      return names.every(Boolean) ? names : [];
    };
    const data = {
      folders: list(body.folders, 2000).map((f) => ({ path: path(f?.path), color: TAG_COLORS.includes(f?.color) ? f.color : 'gray' })).filter((f) => f.path.length),
      tags: list(body.tags, 500).map((t) => ({ name: text(t?.name, 200).replace(/\s+/g, ' ').trim().slice(0, 40), color: TAG_COLORS.includes(t?.color) ? t.color : 'gray' })).filter((t) => t.name),
      groups: list(body.groups, 500).map((g) => ({
        name: text(g?.name, 200).replace(/\s+/g, ' ').trim().slice(0, 40),
        members: list(g?.members, MAX_MEMBERS).map(normalizeMember).filter((m) => m && !isTeamMember(m, config.teamDomains)),
        color: TAG_COLORS.includes(g?.color) ? g.color : 'gray',
        keywords: readKeywords(list(g?.keywords, MAX_KEYWORDS).filter((k) => typeof k === 'string').join('\n')).keywords,
        match: g?.match === 'either' ? 'either' : 'both',
        filter: { awaiting: g?.filter?.awaiting === true, answered: g?.filter?.answered === true },
      })).filter((g) => g.name),
      replies: list(body.replies, 1000).map((r) => ({ name: text(r?.name, 200).replace(/\s+/g, ' ').trim().slice(0, 80), body: text(r?.body, 5000) })).filter((r) => r.name && r.body.trim()),
      signature: '',
      conversations: list(body.conversations, 200_000).map((c) => {
        const ids = (value) => list(value, 1000).filter((id) => typeof id === 'string' && id.length <= 1000);
        const m = c?.manual;
        const manual = m && STATES.includes(m.state) && Number.isFinite(m.at) && (m.state !== 'snoozed' || Number.isFinite(m.until))
          ? { state: m.state, at: m.at, until: m.state === 'snoozed' ? m.until : null, through: ids(m.through) } : null;
        return { messages: ids(c?.messages), tags: list(c?.tags, 100).filter((n) => typeof n === 'string').map((n) => n.slice(0, 40)), folder: path(c?.folder), manual };
      }).filter((c) => c.messages.length),
    };
    const signature = cleanSignature(text(body.signature, MAX_SIGNATURE_BYTES));
    if (!isEmptySignature(signature) && Buffer.byteLength(signature) <= MAX_SIGNATURE_BYTES) data.signature = signature;
    const result = db.restore(req.mailbox.account.id, data);
    req.mailbox.emit('change');
    req.mailbox.lookForKeywords();
    return result;
  });
}
