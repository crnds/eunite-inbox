// Redraws a list without throwing it away: a row that looks the same keeps its element, and with it hover, focus,
// a drag in progress and the scroll position. Only rows that changed, came or went are touched.

const made = new WeakMap(); // row -> its HTML when it was made (later marks, like the current row, are not part of it)

/**
 * Puts the rows `fresh` into `list`. `held`: an element that may not leave now (a row being dragged: the browser
 * tells only that element when the drag ends).
 * @returns {boolean} false when nothing was changed because `held` would have to go: draw again later
 */
export function placeRows(list, fresh, held = null) {
  const old = new Map(); // HTML -> the rows that look like it
  for (const row of list.children) if (made.has(row)) old.set(made.get(row), [...(old.get(made.get(row)) ?? []), row]);
  const rows = fresh.map((row) => {
    const html = row.outerHTML;
    const same = old.get(html)?.shift();
    if (!same) made.set(row, html);
    return same ?? row;
  });
  if (held && list.contains(held) && !rows.some((row) => row.contains(held))) return false;
  const staying = new Set(rows);
  for (const row of [...list.children]) if (!staying.has(row)) row.remove();
  rows.forEach((row, at) => { if (list.children[at] !== row) list.insertBefore(row, list.children[at] ?? null); });
  return true;
}
