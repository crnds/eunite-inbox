// What happens to conversations: moving, tags, read and unread, delete and spam, one or many at once.

import { h, api, toast } from './util.js';
import { MOVED } from './labels.js';
import { snoozeMenu, wakeText } from './snooze.js';
import { forwarded } from './composer.js';
import { icon, openMenu, openDialog } from './ui.js';
import { pickTags } from './tags.js';
import { t } from './i18n.js';
import { app, SUPPORT, selected, base, chosen } from './state.js';
import { go, openNext } from './navigation.js';
import { newTag, loadFolders } from './sidebar.js';
import { chooseFolder } from './own-folders.js';
import { loadList, filterButtons } from './list.js';
import { showNewMail } from './reading.js';
import { refresh } from './live.js';

export function syncPicks() {
  [...app.ui.rows.children].forEach((li) => {
    const box = li.querySelector('.pick');
    if (!box) return;
    const on = selected.has(Number(li.dataset.id));
    li.classList.toggle('is-picked', on);
    box.checked = on;
  });
  drawTools();
}

export function tick(event, c) {
  const at = app.list.items.findIndex((x) => x.id === c.id);
  const on = event.target.checked;
  if (event.shiftKey && app.lastTicked !== null) {
    const [from, to] = [app.lastTicked, at].sort((a, b) => a - b);
    for (const x of app.list.items.slice(from, to + 1)) { if (on) selected.add(x.id); else selected.delete(x.id); }
  } else if (on) selected.add(c.id); else selected.delete(c.id);
  app.lastTicked = at;
  syncPicks();
}

function drawTools() {
  const filtered = app.state.filters.unread || app.state.filters.attachments;
  const shown = app.state.category !== 'folder' && app.state.category !== 'scheduled' && app.list.loaded && (app.list.items.length > 0 || filtered || (app.state.category === 'search' && Array.isArray(app.list.server) && app.list.server.length > 0));
  app.ui.tools.hidden = !shown;
  if (!shown) return;
  const n = selected.size;
  const all = h('input', { type: 'checkbox', 'aria-label': t('Select all conversations in the list'), checked: n > 0 && n === app.list.items.length,
    onchange: (e) => { selected.clear(); app.lastTicked = null; if (e.target.checked) for (const c of app.list.items) selected.add(c.id); syncPicks(); } });
  all.indeterminate = n > 0 && n < app.list.items.length;
  const moveTargets = [['waiting', t('Move to Waiting')], ['other', t('Move to Other')]].filter(([to]) => to !== app.state.category);
  app.ui.tools.replaceChildren(all, ...(n ? [
    h('span', { class: 'picked-count' }, t('{n} selected', { n })),
    SUPPORT && app.state.category !== 'done' && h('button', { type: 'button', class: 'tool', onclick: () => bulkMove('done') }, t('Mark done')),
    SUPPORT && h('button', { type: 'button', class: 'tool', 'aria-haspopup': 'true', onclick: (e) => openMenu(e.currentTarget, t('Move to'), moveTargets.map(([to, label]) => ({ label, run: () => bulkMove(to) }))) }, t('Move to…')),
    h('button', { type: 'button', class: 'tool', 'aria-haspopup': 'dialog', onclick: (e) => bulkTags(e.currentTarget) }, t('Tags')),
    h('button', { type: 'button', class: 'tool tool-folder', 'aria-haspopup': 'dialog', onclick: (e) => chooseFolder(e.currentTarget, chosen()) }, t('Folder')),
    h('button', { type: 'button', class: 'tool', 'aria-haspopup': 'dialog', title: t('Forward the selected conversations in one mail'), onclick: bulkForward }, t('Forward')),
    h('button', { type: 'button', class: 'tool tool-more', 'aria-haspopup': 'true', 'aria-label': t('More actions'), title: t('More actions'), onclick: (e) => openMenu(e.currentTarget, t('More actions'), [
      { label: t('Mark as read'), run: () => bulkRead(true) }, { label: t('Mark as unread'), run: () => bulkRead(false) },
      SUPPORT && { label: t('Snooze…'), icon: 'snooze', run: () => snoozeMenu(app.ui.tools.querySelector('.tool-more'), (until) => bulkMove('snoozed', until)) },
      { label: t('Report spam'), icon: 'spam', run: () => bulkMail('junk') },
      { label: t('Delete'), icon: 'trash', danger: true, run: () => bulkMail('trash') },
      { label: t('Clear selection'), run: () => { selected.clear(); syncPicks(); } },
    ].filter(Boolean)) }, icon('more')),
  ] : filterButtons()));
}

const undoTo = (c) => (c.reason === 'manual' && c.status !== 'responded' && !(c.status === 'snoozed' && c.since <= Date.now()) ? c.status : 'auto');
const undoUntil = (c) => (c.status === 'snoozed' ? c.since : undefined); // a snooze comes back with its wake time
const MOVED_MANY = { done: '{n} conversations marked done', waiting: '{n} conversations moved to Waiting', other: '{n} conversations moved to Other', snoozed: '{n} conversations snoozed' };

export async function bulkMove(to, until) {
  const items = chosen().filter((c) => c.status !== to || to === 'snoozed');
  if (!items.length) return;
  const results = await Promise.allSettled(items.map((c) => api('POST', `conversations/${c.id}/move`, { to, lastId: c.lastId, until })));
  const moved = items.filter((_, i) => results[i].status === 'fulfilled');
  const failed = items.length - moved.length;
  selected.clear();
  const undo = async () => {
    await Promise.allSettled(moved.map((c) => api('POST', `conversations/${c.id}/move`, { to: undoTo(c), lastId: c.lastId, until: undoUntil(c) })));
    refresh('mail');
  };
  toast(`${t(MOVED_MANY[to], { n: moved.length })}${failed ? `. ${t('{n} could not be moved.', { n: failed })}` : ''}`, moved.length ? { label: t('Undo'), run: undo } : undefined);
  if (app.state.open?.id && moved.some((c) => c.id === app.state.open.id) && app.state.category !== 'all') go(base());
  refresh('mail');
}

// ---- delete and spam: the mails move to Trash or Junk on the mail server ----

const MAIL_MOVED = { trash: 'Moved to Trash', junk: 'Reported as spam', inbox: 'Moved to the inbox', delete: 'Deleted for good' }; // translated when shown

/** @param target {ids} for whole conversations or {items} for mails. Resolves true when moved. */
export async function moveMail(target, to) {
  try {
    const { moved } = await api('POST', 'mail/move', { ...target, to });
    // Undo moves each mail back where it came from; it needs the new uids, which most servers give.
    const back = moved.length && moved.every((m) => m.uid) ? async () => {
      const groups = new Map();
      for (const m of moved) groups.set(m.from, [...(groups.get(m.from) ?? []), { folder: m.folder, uid: m.uid }]);
      try { for (const [from, items] of groups) await api('POST', 'mail/move', { items, to: from }); } catch (error) { toast(error.message); }
      refresh();
    } : null;
    toast(t(MAIL_MOVED[to] ?? 'Moved'), back ? { label: t('Undo'), run: back } : undefined);
    loadFolders(); // Trash or Junk may have just been made
    return true;
  } catch (error) { toast(error.message); return false; }
}

const confirmForever = () => new Promise((resolve) => {
  let yes = false;
  openDialog({ title: t('Delete this mail for good?'), body: h('p', {}, t('It is removed from the mail server and cannot be brought back.')), submit: t('Delete for good'), danger: true,
    onSubmit: () => { yes = true; }, onClose: () => resolve(yes) });
});

/** From the ⋯ menu of an open conversation or mail. */
export async function mailAction(kind, data) {
  const to = { delete: 'trash', spam: 'junk', notspam: 'inbox', restore: 'inbox', forever: 'delete' }[kind];
  if (to === 'delete' && !(await confirmForever())) return;
  const whole = !!data.status;
  if (!(await moveMail(whole ? { ids: [data.id] } : { items: data.messages.map((m) => ({ folder: m.folder, uid: m.uid })) }, to))) return;
  if (whole && app.state.category !== 'folder') openNext(data.id); else { go(base()); refresh(); }
}

async function bulkMail(to) {
  const ids = chosen().map((c) => c.id);
  selected.clear();
  if (await moveMail({ ids }, to) && app.state.open?.id && ids.includes(app.state.open.id)) go(base());
  refresh();
}

/** One new mail with every mail of the ticked conversations attached, each as it came (.eml). */
export async function bulkForward() {
  const items = chosen();
  if (!items.length) return;
  const ids = items.map((c) => c.id);
  let mails;
  try { ({ items: mails } = await api('POST', 'conversations/mails', { ids })); } catch (error) { toast(error.message); return; }
  showNewMail({
    to: [], mails, title: t('Forward {n} mails', { n: mails.length }), draft: `mails:${[...ids].sort((a, b) => a - b).join(',')}`,
    subject: `${forwarded(items[0].subject)}${items.length > 1 ? ` (+${items.length - 1} more)` : ''}`, // goes to clients, so English
    onGone: () => { selected.clear(); syncPicks(); },
  });
}

async function bulkRead(seen) {
  const ids = chosen().map((c) => c.id);
  try {
    await api('POST', 'conversations/read', { ids, seen });
    toast(seen ? t('{n} conversations marked read', { n: ids.length }) : t('{n} conversations marked unread', { n: ids.length }));
  } catch (error) { toast(error.message); }
  selected.clear();
  refresh();
}

function bulkTags(anchor) {
  const items = chosen();
  const onAll = app.tags.filter((tg) => items.every((c) => c.tags.includes(tg.id))).map((tg) => tg.id);
  let current = new Set(onAll);
  pickTags(anchor, {
    tags: app.tags, selected: onAll,
    onCreate: (name) => newTag(name),
    async onChange(ids) {
      const next = new Set(ids);
      const added = [...next].filter((id) => !current.has(id));
      const removed = [...current].filter((id) => !next.has(id));
      try {
        await Promise.all(chosen().map((c) => {
          const set = new Set(c.tags);
          for (const id of added) set.add(id);
          for (const id of removed) set.delete(id);
          return api('PUT', `conversations/${c.id}/tags`, { tags: [...set] });
        }));
        current = next;
        await loadList();
      } catch (error) { toast(error.message); throw error; }
    },
  });
}

/** From the open conversation: unread again (back to the list), or read. */
export async function toggleUnread(c) {
  const seen = !!c.unread;
  try {
    await api('POST', 'conversations/read', { ids: [c.id], seen });
    toast(seen ? t('Marked read') : t('Marked unread'));
    if (!seen) go(base());
    refresh('mail');
  } catch (error) { toast(error.message); }
}

/** From the buttons in the open conversation, or by dragging any row onto a category. */
export async function move(conversation, to, until) {
  const { id, lastId, status } = conversation;
  const wasOpen = app.state.open?.id === id;
  try {
    await api('POST', `conversations/${id}/move`, { to, lastId, until });
    const undo = async () => {
      try {
        await api('POST', `conversations/${id}/move`, { to: undoTo(conversation), lastId, until: undoUntil(conversation) });
        if (wasOpen) go(`#/${status}/${id}`); else refresh('mail');
      } catch (error) { toast(error.message); }
    };
    toast(to === 'snoozed' ? t('Snoozed until {time}', { time: wakeText(until) }) : MOVED[to], { label: t('Undo'), run: undo });
    if (wasOpen) openNext(id); else refresh('mail');
  } catch (error) { toast(error.message); }
}
