// The agent's own signature: rich text with pasted images, added below what they write.
import { randomUUID } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { convert } from 'html-to-text';
import { TEXT_SIZES } from './text-sizes.js';
import { TEXT_COLORS } from './text-colors.js';

export const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;

/** Keeps formatting, links and pasted images (data: URLs only). Nothing that could run or load from elsewhere. */
export const cleanSignature = (html) => clean(html);

/** A palette colour as it is written in the list, or as browsers write it: rgb(253, 230, 138). */
const colorPattern = (hex) => `${hex}|rgb\\(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ?')}\\)`;

/** A message or draft: the same, the text sizes of text-sizes.js and the backgrounds of text-colors.js. No other style gets through. */
export const cleanMessage = (html) => clean(html, {
  attributes: { '*': ['style'] },
  allowedStyles: { '*': {
    'font-size': [new RegExp(`^(?:${TEXT_SIZES.sizes.join('|')})pt$`)],
    'background-color': [new RegExp(`^(?:${Object.values(TEXT_COLORS.background).map(colorPattern).join('|')})$`, 'i')],
  } },
});

function clean(html, { attributes = {}, ...more } = {}) {
  return sanitizeHtml(html ?? '', {
    ...more,
    allowedTags: ['a', 'b', 'blockquote', 'br', 'div', 'em', 'font', 'i', 'img', 'li', 'ol', 'p', 'span', 'strong', 'u', 'ul', 'table', 'tbody', 'tr', 'td'],
    allowedAttributes: {
      ...attributes,
      a: ['href'], img: ['src', 'alt', 'width', 'height'], font: ['color', 'size', 'face'],
      table: ['border', 'cellpadding', 'cellspacing'], td: ['align', 'valign', 'width', 'colspan', 'rowspan'], p: ['align'], div: ['align'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['data'] },
    allowProtocolRelative: false,
    exclusiveFilter: (frame) => frame.tag === 'img' && !IMAGE.test(frame.attribs.src ?? ''),
  }).trim();
}

/** A signature with nothing to read or see is no signature. */
export const isEmptySignature = (html) => !/<img\b/i.test(html) && !convert(html ?? '', { wordwrap: false }).trim();

/**
 * Turns a stored signature into mail parts. Images become inline attachments (cid:),
 * because many mail programs do not show data: images.
 */
export function signatureParts(html, domain, name = 'signature') {
  const attachments = [];
  const withCids = html.replace(/(<img\b[^>]*?\bsrc=")data:image\/(png|jpe?g|gif|webp);base64,([^"]+)"/gi, (match, start, type, data) => {
    const cid = `${name}-${attachments.length + 1}-${randomUUID()}@${domain}`;
    const ext = type.toLowerCase() === 'jpg' ? 'jpeg' : type.toLowerCase();
    attachments.push({ cid, filename: `${name}-${attachments.length + 1}.${ext === 'jpeg' ? 'jpg' : ext}`, content: Buffer.from(data.replace(/\s+/g, ''), 'base64'), contentType: `image/${ext}`, contentDisposition: 'inline' });
    return `${start}cid:${cid}"`;
  });
  return { html: withCids, text: plainText(html), attachments };
}

/** The same words without formatting, for the plain-text part of a mail. */
export const plainText = (html) => convert(html, { wordwrap: false, selectors: [{ selector: 'img', format: 'skip' }, { selector: 'a', options: { hideLinkHrefIfSameAsText: true } }] }).trim();
