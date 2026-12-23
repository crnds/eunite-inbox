// The order of each list, as the agent last chose it: kept per account on this computer (localStorage), so it is the
// same after another tab, a restart or an update. Lists the agent never turned around keep their default.
const keyFor = (account) => `eunite-inbox-order:${String(account ?? '').toLowerCase()}`;

/** Which list `state` shows: each tag, group and folder has an order of its own; all searches share one. */
export const listKey = ({ category, tag, group, filed }) => (category === 'tag' ? `tag/${tag}` : category === 'group' ? `group/${group}` : category === 'filed' ? `filed/${filed}` : category);

/** Newest first everywhere, but what wakes up next on top of Snoozed; as in listConversations() (src/mail/view.js). */
export const usual = (key) => (key === 'snoozed' ? 'oldest' : 'newest');

function load(account) {
  try {
    const kept = JSON.parse(localStorage.getItem(keyFor(account)) ?? '{}');
    return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
  } catch { return {}; }
}

/** @returns {'oldest'|'newest'} */
export function orderOf(account, key) {
  const kept = load(account)[key];
  return kept === 'oldest' || kept === 'newest' ? kept : usual(key);
}
/** Whether the server has to turn its own order around for this list. */
export const isReversed = (account, key) => orderOf(account, key) !== usual(key);

export function keepOrder(account, key, order) {
  try { localStorage.setItem(keyFor(account), JSON.stringify({ ...load(account), [key]: order })); } catch { /* private mode: not remembered */ }
}
