// Turns untrusted mail into something safe to show or quote.
import { readFileSync } from 'node:fs';
import sanitizeHtml from 'sanitize-html';

const INLINE_IMAGE = /^image\/(png|jpe?g|gif|webp)$/i;
const MAX_INLINE_IMAGE = 5 * 1024 * 1024;

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Web addresses first, so an email address inside one is not linked again.
const LINKS = /(\bhttps?:\/\/[^\s<>]+[^\s<>.,;:!?)\]}'"])|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Linked before escaping, so the `&lt;` around an address does not become part of it. */
function textToHtml(text) {
  let html = '';
  let end = 0;
  for (const match of text.matchAll(LINKS)) {
    const [found, url] = match;
    const shown = escapeHtml(found);
    const href = url ? shown : `mailto:${shown}`;
    html += `${escapeHtml(text.slice(end, match.index))}<a href="${href}" target="_blank" rel="noopener noreferrer">${shown}</a>`;
    end = match.index + found.length;
  }
  return html + escapeHtml(text.slice(end));
}

/**
 * @param {'block'|'allow'|'quote'} images block: hide remote images. allow: load them.
 *   quote: for outgoing mail; keeps remote images, and cid: images when keepCid is set.
 */
export function cleanHtml(html, { attachments = [], images = 'block', keepCid = false } = {}) {
  const byCid = new Map(attachments.filter((a) => a.cid).map((a) => [a.cid, a]));
  let blocked = images === 'block' && /url\(\s*(?:['"]|&quot;)?\s*(?:https?:)?\/\//i.test(html);
  const usedCids = new Set();

  const clean = sanitizeHtml(html, {
    allowedTags: ['a', 'abbr', 'address', 'b', 'big', 'blockquote', 'br', 'caption', 'center', 'cite', 'code', 'col', 'colgroup',
      'dd', 'del', 'div', 'dl', 'dt', 'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'li', 'mark', 'ol', 'p',
      'pre', 'q', 's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u', 'ul'],
    allowedAttributes: {
      '*': ['style', 'align', 'valign', 'dir', 'lang', 'title', 'width', 'height', 'bgcolor'],
      a: ['href', 'target', 'rel', 'name'],
      img: ['src', 'alt', 'border', 'aria-label'],
      font: ['color', 'face', 'size'],
      table: ['border', 'cellpadding', 'cellspacing'],
      td: ['colspan', 'rowspan', 'nowrap'], th: ['colspan', 'rowspan', 'nowrap'],
      ol: ['start', 'type'], col: ['span'], colgroup: ['span'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['http', 'https', 'data', 'cid'] },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer' } }),
      img: (tagName, attribs) => {
        const { src = '', ...rest } = attribs;
        if (/^cid:/i.test(src)) {
          const cid = decodeURIComponentSafe(src.slice(4));
          const part = byCid.get(cid);
          if (part) usedCids.add(cid);
          if (images === 'quote') return keepCid && part ? { tagName, attribs } : { tagName: 'span', attribs: {} };
          if (part && INLINE_IMAGE.test(part.contentType) && part.content.length <= MAX_INLINE_IMAGE) {
            return { tagName, attribs: { ...rest, src: `data:${part.contentType};base64,${part.content.toString('base64')}` } };
          }
          return { tagName, attribs: rest };
        }
        if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) return { tagName, attribs };
        if (/^(https?:)?\/\//i.test(src)) {
          if (images !== 'block') return { tagName, attribs };
          blocked = true;
          // With alt or title but no src, browsers show a broken-image icon. Screen readers still get the description.
          const { alt, title, ...box } = rest;
          return { tagName, attribs: alt ? { ...box, 'aria-label': alt } : box };
        }
        return { tagName, attribs: rest };
      },
    },
  });
  return { html: clean, blocked, usedCids };
}

function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

const FRAME_STYLE = readFileSync(new URL('../../public/css/mail-body.css', import.meta.url), 'utf8');

// Cleaning a big mail takes a while, and opening it needs the result three times: kept as long as the parsed mail itself.
const cleaned = new WeakMap(); // parsed mail -> cleanHtml() with remote images blocked
function cleanedOf(parsed) {
  if (!cleaned.has(parsed)) cleaned.set(parsed, cleanHtml(parsed.html, { attachments: parsed.attachments }));
  return cleaned.get(parsed);
}

/** A complete document for the sandboxed reading frame. */
export function frameDocument(parsed, { allowImages = false } = {}) {
  const body = parsed.html
    ? (allowImages ? cleanHtml(parsed.html, { attachments: parsed.attachments, images: 'allow' }) : cleanedOf(parsed))
    : { html: `<div class="plain">${textToHtml((parsed.text ?? '').trimEnd())}</div>`, blocked: false };
  return {
    blocked: body.blocked,
    html: `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><style>${FRAME_STYLE}</style></head><body>${body.html}</body></html>`,
  };
}

const DOCUMENT_STYLE = readFileSync(new URL('../../public/css/document-frame.css', import.meta.url), 'utf8');
/** The empty page a Word file is drawn into (public/js/document-viewer.js). */
export const documentFrame = `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><style>${DOCUMENT_STYLE}</style></head><body></body></html>`;

/** No script-src and no allow-scripts: nothing in a mail can run, even if cleaning missed something. */
export const framePolicy = (allowImages) => [
  "default-src 'none'", "style-src 'unsafe-inline'", `img-src data:${allowImages ? ' https: http:' : ''}`,
  "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
  'sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox',
].join('; ');

/** Attachments to list; pictures already shown inside the mail are left out. */
export function listAttachments(parsed) {
  const used = parsed.html ? cleanedOf(parsed).usedCids : new Set();
  return parsed.attachments
    .map((a, index) => ({ index, name: a.filename || `attachment-${index + 1}`, type: a.contentType, size: a.content.length, hidden: !!a.cid && used.has(a.cid) }))
    .filter((a) => !a.hidden)
    .map(({ hidden, ...a }) => a);
}

/** Quoted original for a reply or forward, as text and HTML. */
export function quoteOriginal(parsed, mode) {
  const people = (field) => [].concat(field ?? []).map((f) => f.text).join(', ');
  const when = parsed.date ? parsed.date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const html = parsed.html
    ? cleanHtml(parsed.html, { attachments: parsed.attachments, images: 'quote', keepCid: mode === 'forward' }).html
    : `<div style="white-space:pre-wrap">${escapeHtml(parsed.text ?? '')}</div>`;
  const text = parsed.text ?? '';

  if (mode === 'forward') {
    const head = [['From', people(parsed.from)], ['Date', when], ['Subject', parsed.subject ?? ''], ['To', people(parsed.to)], ['Cc', people(parsed.cc)]].filter(([, v]) => v);
    return {
      text: `\n\n---------- Forwarded message ----------\n${head.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${text}`,
      html: `<br><br>---------- Forwarded message ----------<br>${head.map(([k, v]) => `${k}: ${escapeHtml(v)}`).join('<br>')}<br><br>${html}`,
    };
  }
  const intro = `On ${when}, ${people(parsed.from)} wrote:`;
  return {
    text: `\n\n${intro}\n${text.replace(/\s+$/, '').split('\n').map((line) => `> ${line}`).join('\n')}`,
    html: `<br><br>${escapeHtml(intro)}<br><blockquote type="cite" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${html}</blockquote>`,
  };
}
