// Excel and CSV preview: the sheets as tabs over a grid like Excel's, on white paper. sheet-worker.js reads the file; here only its
// texts are put into a table. Rows are added while scrolling, so a long sheet opens at once.
import { h, source } from './util.js';
import { t } from './i18n.js';
import { fetchFile, viewerFrame } from './viewer.js';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const PIECE = 200; // rows added at a time
const PATIENCE_MS = 20_000;

/** Black or white, whichever is easier to read on this fill: the file's own text colours are not known. */
function inkOn(fill) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff';
}

/** `onText`: the file is a .csv or .tsv, and this is given its text. */
export function sheetViewer(url, name, onText = null) {
  const tabs = h('div', { class: 'sheet-tabs', role: 'tablist', 'aria-label': t('Sheets') });
  const frame = viewerFrame(name, (step) => setZoom(zoom + step), { lead: tabs });
  const { element, pane, status } = frame;
  pane.classList.add('sheet-pane');
  let zoom = 2;
  let closed = false;
  let worker = null;
  let table = null;
  let more = null; // adds the next rows

  const end = h('p', { class: 'sheet-end' });
  const watcher = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting || !more) return;
    more();
    watcher.unobserve(end); // still in view: asked again
    watcher.observe(end);
  }, { root: pane, rootMargin: '800px 0px' });
  const say = (text) => { status.textContent = text; pane.replaceChildren(status); };

  function setZoom(next) {
    if (!ZOOMS[next] || !table) return;
    zoom = next;
    table.style.zoom = ZOOMS[zoom];
    frame.showZoom(ZOOMS[zoom], zoom === 0, zoom === ZOOMS.length - 1);
  }

  /** One question to the worker at a time; it is ended when it takes too long. */
  function ask(message, transfer = []) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { worker.terminate(); reject(new Error(t('This file takes too long to show. Download it to open it.'))); }, PATIENCE_MS);
      const failed = () => { clearTimeout(timer); reject(new Error(t('This file cannot be shown. Download it to open it.'))); };
      worker.onerror = failed;
      worker.onmessage = ({ data }) => { if (data.failed) { failed(); return; } clearTimeout(timer); resolve(data); };
      worker.postMessage(message, transfer);
    });
  }

  function cellOf(cell) {
    const text = cell.room ? h('span', { class: 'sheet-text' }, cell.text) : cell.text;
    if (cell.room) text.style.maxWidth = `${cell.room - 9}px`; // less the padding and the line
    const td = h('td', { class: [cell.align && `sheet-${cell.align}`, cell.wrap && 'sheet-wrap'].filter(Boolean).join(' ') || null, colSpan: cell.columns, rowSpan: cell.rows, title: cell.text.length > 20 ? cell.text : null }, text);
    if (cell.fill) { td.style.backgroundColor = cell.fill; td.style.color = inkOn(cell.fill); }
    return td;
  }
  function rowOf(row) {
    const tr = h('tr', {}, h('th', { scope: 'row' }, String(row.number)), row.cells.map(cellOf));
    tr.style.height = `${row.height}px`;
    return tr;
  }
  function draw(sheet) {
    if (!sheet.rows.length) { table = null; more = null; say(t('This sheet is empty.')); return; }
    const width = (px) => { const col = h('col'); col.style.width = `${px}px`; return col; };
    const body = h('tbody');
    table = h('table', { class: 'sheet' }, h('colgroup', {}, width(48), sheet.columns.map((c) => width(c.width))),
      h('thead', {}, h('tr', {}, h('td'), sheet.columns.map((c) => h('th', { scope: 'col' }, c.name)))), body);
    table.style.width = `${48 + sheet.columns.reduce((sum, c) => sum + c.width, 0)}px`;
    let shown = 0;
    more = () => {
      body.append(...sheet.rows.slice(shown, shown + PIECE).map(rowOf));
      shown += PIECE;
      if (shown < sheet.rows.length) return;
      more = null;
      const [rows, columns] = [sheet.moreRows.toLocaleString('en'), sheet.moreColumns];
      end.textContent = sheet.moreRows && sheet.moreColumns ? t('Only the first {rows} rows and {columns} columns are shown. Download the file to see the rest.', { rows, columns })
        : sheet.moreRows ? t('Only the first {rows} rows are shown. Download the file to see the rest.', { rows })
          : sheet.moreColumns ? t('Only the first {columns} columns are shown. Download the file to see the rest.', { columns }) : '';
    };
    end.textContent = '';
    more();
    pane.replaceChildren(table, end);
    pane.scrollTo(0, 0);
    setZoom(zoom);
    watcher.unobserve(end);
    watcher.observe(end);
  }

  let wanted = null;
  async function open(tab) {
    if (wanted === tab) return;
    wanted = tab;
    for (const other of tabs.children) { const chosen = other === tab; other.setAttribute('aria-selected', String(chosen)); other.tabIndex = chosen ? 0 : -1; }
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // The worker answers in order: what comes back for a tab that is no longer wanted is not drawn.
    asking = asking.then(async () => {
      if (closed || wanted !== tab) return;
      const { sheet } = await ask({ name: tab.textContent });
      if (!closed && wanted === tab) draw(sheet);
    }).catch((error) => { if (!closed) say(error.message); });
  }
  let asking = Promise.resolve();
  tabs.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const all = [...tabs.children];
    const at = all.indexOf(wanted);
    const next = all[{ ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[e.key]];
    if (!next) return;
    e.preventDefault();
    open(next);
    next.focus();
  });

  (async () => {
    try {
      const file = await fetchFile(url);
      if (closed) return;
      worker = await source.sheetWorker();
      if (closed) { worker.terminate(); return; }
      const { names, text } = await ask({ file, table: onText && (name.replace(/\.[^.]+$/, '') || name) }, [file]);
      if (closed) return;
      onText?.(text);
      if (!names.length) { say(t('This sheet is empty.')); return; }
      tabs.append(...names.map((sheet) => h('button', { type: 'button', class: 'sheet-tab', role: 'tab', 'aria-selected': 'false', tabindex: '-1', onclick: (e) => open(e.currentTarget) }, sheet)));
      open(tabs.firstElementChild);
    } catch (error) { if (!closed) say(error.message); }
  })();

  return { element, close() { closed = true; watcher.disconnect(); worker?.terminate(); } };
}
