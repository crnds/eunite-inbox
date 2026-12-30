// The lists the agent has opened, with all that was loaded of them and where they were scrolled to, so coming back to one
// shows it at once; what changed meanwhile is asked for then (navigation.js). In memory only, and gone with the next sign-in.

const MOST = 30;                  // lists; the one not opened for the longest time goes first
const SEARCH_MS = 5 * 60 * 1000;  // the mail server searches the mail text, and is not asked again for a kept search
const kept = new Map();           // the list's address -> { list, limit, place, search, at }

/** Keeps `list` (app.list) before the page goes to another one. `state`: app.state; `place`: from placeIn(). */
export function keepList(address, state, list, place, now = Date.now()) {
  if (!list.loaded || state.filters.unread || state.filters.attachments) return; // these filters end with the visit: a forgotten one would hide mail
  kept.delete(address);
  kept.set(address, { list, limit: state.limit, place, search: state.category === 'search', at: now });
  if (kept.size > MOST) kept.delete(kept.keys().next().value);
}

/** @returns {{list: object, limit: number, place: object|null}|null} */
export function keptList(address, now = Date.now()) {
  const found = kept.get(address);
  return !found || (found.search && now - found.at > SEARCH_MS) ? null : found;
}

export const forgetLists = () => kept.clear();

/** Where a list is scrolled to: its first row in view and how far that is from the top. By row, since rows change their height with the width of the list. */
export function placeIn(rows) {
  if (!rows.scrollTop) return null;
  const { top } = rows.getBoundingClientRect();
  const index = [...rows.children].findIndex((row) => row.getBoundingClientRect().bottom > top);
  return index < 0 ? null : { index, offset: rows.children[index].getBoundingClientRect().top - top };
}

const NEAR = 100; // rows above and below the place: more than the browser draws out of sight

/** Scrolls a list back to its place; without one, to its top. */
export function putBack(rows, place) {
  rows.scrollTop = 0;
  const row = place && rows.children[place.index];
  if (!row) return;
  // Rows not seen yet have a guessed height (app.css). Those about to be drawn get their real one first, or the list would move after it was scrolled.
  const near = [...rows.children].slice(Math.max(0, place.index - NEAR), place.index + NEAR);
  for (const el of near) el.style.contentVisibility = 'visible';
  rows.scrollTop = row.getBoundingClientRect().top - rows.getBoundingClientRect().top - place.offset;
  setTimeout(() => { for (const el of near) el.style.contentVisibility = ''; }, 500); // the browser has noted their heights by then
}
