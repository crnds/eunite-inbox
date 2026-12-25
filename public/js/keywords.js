// The keywords and phrases of a group: how they are written, and what counts as found. Pure: no page, no server.
// The server, the page and the demo all use this file, so what puts a mail in a group is what is marked in it.

/** How many keywords a group can have, and how long one may be. */
export const MAX_KEYWORDS = 50;
export const KEYWORD_MIN = 2;
export const KEYWORD_MAX = 80;

// Thai looks the same in several spellings: แ or two เ, ำ or its two parts, the tone mark before or after them. Between words there may be
// a space nobody sees (U+200B), put there by Word and by web pages.
const UNSEEN = '[\\u00ad\\u200b-\\u200d\\u2060\\ufeff]';
const TONE = '[\u0e48-\u0e4b]';
const oneSpelling = (text) => text.replace(new RegExp(UNSEEN, 'gu'), '').replace(/เเ/g, 'แ')
  .replace(new RegExp(`\u0e4d(${TONE}?)\u0e32`, 'gu'), '$1\u0e33').replace(new RegExp(`(${TONE})\u0e4d\u0e32`, 'gu'), '$1\u0e33').replace(new RegExp(`\u0e33(${TONE})`, 'gu'), '$1\u0e33');

/** One space between words, nothing around them, one spelling of the Thai; otherwise the letters stay as typed. */
export const cleanKeyword = (text) => oneSpelling(String(text ?? '').normalize('NFC')).replace(/\s+/g, ' ').trim();
/** What two spellings of the same keyword share: "HR" and "hr" are one. */
export const keywordKey = (keyword) => cleanKeyword(keyword).toLowerCase();
const fits = (keyword) => keyword.length >= KEYWORD_MIN && keyword.length <= KEYWORD_MAX && /[\p{L}\p{N}]/u.test(keyword);

/**
 * One keyword or phrase, or a pasted list with one on each line or with commas or semicolons between them.
 * @returns {{keywords: string[], wrong: string[]}} each keyword once, and what is too short, too long or without a letter or number
 */
export function readKeywords(text) {
  const keywords = new Map();
  const wrong = new Set();
  for (const part of String(text ?? '').split(/[\r\n,;]+/)) {
    const keyword = cleanKeyword(part.trim().replace(/^["“”]+|["“”]+$/g, ''));
    if (!keyword) continue;
    if (!fits(keyword)) wrong.add(keyword);
    else if (!keywords.has(keywordKey(keyword))) keywords.set(keywordKey(keyword), keyword);
  }
  return { keywords: [...keywords.values()], wrong: [...wrong] };
}

// Written without spaces between words: there a word has no edge to look for, so it is found anywhere, but never cut out of a syllable.
const UNSPACED = '[\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}]';
const LETTER = `(?:\\p{N}|(?!${UNSPACED})[\\p{L}\\p{M}])`; // numbers have edges in every script
const startsSpaced = new RegExp(`^${LETTER}`, 'u');
const endsSpaced = new RegExp(`${LETTER}$`, 'u');
const isUnspaced = new RegExp(UNSPACED, 'u');
// "ที" is not in "ที่", nor "กา" in "เกา": marks belong to the letter before them, and these vowels to the one after.
const NO_MARK = `(?!${UNSEEN}*[\\p{M}\u0e33])`;
const NO_VOWEL = '(?<![\u0e40-\u0e44])';
const startsWithConsonant = /^[\u0e01-\u0e2e]/;

/** A word with Thai (or another script like it) in every spelling. */
function anySpelling(word) {
  const parts = [];
  for (let i = 0; i < word.length; i += 1) {
    const two = word.slice(i, i + 2);
    const tone = word[i];
    if (/^[\u0e48-\u0e4b]\u0e33$/.test(two)) { parts.push(`(?:${tone}\u0e33|\u0e33${tone}|${tone}\u0e4d\u0e32|\u0e4d${tone}\u0e32)`); i += 1; }
    else if (/^[\u0e31\u0e34-\u0e39\u0e47-\u0e4e]{2}$/.test(two)) { parts.push(`(?:${two}|${two[1]}${two[0]})`); i += 1; } // two marks on one letter, typed in either order
    else if (tone === '\u0e33') parts.push('(?:\u0e33|\u0e4d\u0e32)');
    else if (tone === 'แ') parts.push('(?:แ|เเ)');
    else parts.push(plain(tone));
  }
  return parts.join(`${UNSEEN}*`);
}
/** Taken as it is; numbers in Thai or Arabic digits, either apostrophe. */
const plain = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/['’]/g, "['’]")
  .replace(/[0-9๐-๙]/g, (d) => { const n = d > '9' ? d.charCodeAt(0) - 0x0e50 : Number(d); return `[${n}${String.fromCharCode(0x0e50 + n)}]`; });
const GAP = { text: '\\s+', file: '[\\s_.-]+' }; // Pay_Stub-May.pdf has the phrase "pay stub"

/**
 * The pattern that finds any of the keywords as whole words, in upper or lower case; the longest where several fit.
 * `file`: in file names _ - and . stand for a space. Null without keywords.
 */
export function keywordPattern(keywords = [], { file = false } = {}) {
  const wanted = [...new Set(keywords.map(keywordKey))].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!wanted.length) return null;
  const one = (keyword) => {
    const words = keyword.split(file ? /[\s_.-]+/ : ' ').filter(Boolean);
    const body = words.map((w) => (isUnspaced.test(w) ? anySpelling(w) : plain(w))).join(file ? GAP.file : GAP.text);
    const before = startsSpaced.test(words[0]) ? `(?<!${LETTER})` : startsWithConsonant.test(words[0]) ? NO_VOWEL : '';
    return `${before}${body}${endsSpaced.test(words.at(-1)) ? `(?!${LETTER})` : isUnspaced.test(words.at(-1).at(-1)) ? NO_MARK : ''}`;
  };
  return new RegExp(wanted.map(one).join('|'), 'giu');
}

/** Elements that do not end a word or a phrase: "pay <b>stub</b>" is one phrase, two table cells are not. */
export const INLINE = ['a', 'abbr', 'b', 'big', 'em', 'font', 'i', 'ins', 'mark', 's', 'small', 'span', 'strong', 'sub', 'sup', 'u', 'wbr'];

/** Whether the pattern is anywhere in the text. (test() would remember where it stopped.) */
export const isIn = (pattern, text) => Boolean(pattern && text) && text.search(pattern) >= 0;

/** Where the pattern is in the text: [start, end) of each place, in order. */
export const placesOf = (pattern, text) => (pattern && text ? [...text.matchAll(pattern)].map((m) => [m.index, m.index + m[0].length]) : []);
