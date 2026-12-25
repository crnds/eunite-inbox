// Marks the keywords of a group in an opened mail. The mail itself is not touched: the browser paints the places it is told
// (CSS Custom Highlight API), so copying, printing and quoting know nothing of the marks, and the frame needs no script of its own.
import { INLINE, placesOf } from './keywords.js';

const inline = new Set(INLINE);
const SKIP = new Set(['style', 'script', 'title', 'template']);

/** The colour is the one of the page around the mail. */
const paint = (frame) => frame.contentDocument?.documentElement?.style.setProperty('--mark', getComputedStyle(document.documentElement).getPropertyValue('--mark').trim());
// Another colour chosen in Settings: the open mails follow at once, and go back with Cancel. (In another tab: theme.js has heard it first.)
for (const event of ['eunite-appearance', 'storage']) addEventListener(event, () => { for (const frame of document.querySelectorAll('.paper iframe')) paint(frame); });

/** @param {HTMLIFrameElement} frame a loaded mail @param {RegExp|null} pattern from keywordPattern(); null takes the marks away */
export function markFrame(frame, pattern) {
  const { contentWindow: view, contentDocument: page } = frame;
  if (!view?.CSS?.highlights || !page?.body) return; // an older browser: no marks
  view.CSS.highlights.delete('keyword');
  if (!pattern) return;
  // All text in one string, with where each piece came from: a keyword may start in one element and end in another.
  let text = '';
  const pieces = []; // { node, start }
  const read = (parent) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) { pieces.push({ node, start: text.length }); text += node.data; continue; }
      const name = node.nodeType === 1 ? node.localName : 'style';
      if (SKIP.has(name)) continue;
      if (name === 'br') { text += '\n'; continue; }
      const apart = inline.has(name) ? '' : ' \u0000 '; // no phrase reaches over two blocks
      text += apart;
      read(node);
      text += apart;
    }
  };
  read(page.body);
  const ranges = [];
  let at = 0;
  for (const [start, end] of placesOf(pattern, text)) {
    while (pieces[at + 1]?.start <= start) at += 1;
    let last = at;
    while (pieces[last + 1]?.start < end) last += 1;
    const range = page.createRange();
    range.setStart(pieces[at].node, Math.min(start - pieces[at].start, pieces[at].node.length));
    range.setEnd(pieces[last].node, Math.min(end - pieces[last].start, pieces[last].node.length));
    ranges.push(range);
  }
  paint(frame);
  if (ranges.length) view.CSS.highlights.set('keyword', new view.Highlight(...ranges));
}
