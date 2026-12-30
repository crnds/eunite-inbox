// Redraws a list without throwing it away: a row that looks the same keeps its element, and with it hover, focus,
// a drag in progress and the scroll position. Only rows that changed, came or went are touched.

const made = new WeakMap(); // row -> { html, from }: its HTML when it was made (later marks, like the current row, are not part of it), and what it was drawn from

/**
 * Puts the rows `fresh` into `list`. A row is an element, or { from, make }: `from` is a text with everything the row is
 * drawn from, so one drawn from the same is not even built again (a list may have thousands). `held`: an element that may
 * not leave now (a row being dragged: the browser tells only that element when the drag ends).
 * @returns {boolean} false when nothing was changed because `held` would have to go: draw again later
 */
export function placeRows(list, fresh, held = null) {
  const byData = new Map(); // what it was drawn from -> the rows drawn from it
  const byHtml = new Map(); // HTML -> the rows that look like it
  const add = (rows, key, row) => { if (rows.has(key)) rows.get(key).push(row); else rows.set(key, [row]); };
  for (const row of list.children) {
    const known = made.get(row);
    if (!known) continue;
    if (known.from) add(byData, known.from, row);
    add(byHtml, known.html, row);
  }
  const staying = new Set();
  const take = (rows, key) => {
    const row = rows.get(key)?.find((r) => !staying.has(r));
    if (row) staying.add(row);
    return row;
  };
  const rows = fresh.map((entry) => {
    const { from, make } = entry.make ? entry : { from: null, make: () => entry };
    const known = from && take(byData, from);
    if (known) return known;
    const row = make();
    const html = row.outerHTML;
    const same = take(byHtml, html);
    if (same) { made.get(same).from = from; return same; }
    made.set(row, { html, from });
    staying.add(row);
    return row;
  });
  if (held && list.contains(held) && !rows.some((row) => row.contains(held))) return false;
  for (const row of [...list.children]) if (!staying.has(row)) row.remove();
  let next = list.firstElementChild;
  for (const row of rows) if (row === next) next = next.nextElementSibling; else list.insertBefore(row, next);
  return true;
}
