// Reads the members of a group (domains and addresses) out of typed or pasted text. Pure: no page, no server.
// The same rules as normalizeMember() in src/mail/groups.js, which has the last word on Save; test/unit/groups.test.js compares the two.

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}$/;

/** How many members a group can have, as on the server. */
export const MAX_MEMBERS = 1000;

/** 'ABC.com' → '@abc.com', 'John@Smith.com' → 'john@smith.com', or null. */
function member(word) {
  const at = word.lastIndexOf('@');
  const domain = word.slice(at + 1);
  if (!DOMAIN.test(domain)) return null;
  if (at <= 0) return `@${domain}`;
  return LOCAL.test(word.slice(0, at)) ? word : null;
}

/**
 * One address, or a whole list: a column from a spreadsheet, or with commas, semicolons, spaces or names around the addresses.
 * Words beside an address on the same line are taken for a name and left out.
 * @returns {{members: string[], wrong: string[]}} each member once, and what is neither a domain nor an address
 */
export function readMembers(text) {
  const members = new Set();
  const wrong = new Set();
  for (const line of text.split(/[\r\n]+/)) {
    const hasAddress = line.includes('@');
    for (const part of line.split(/[,;]/)) {
      const words = part.split(/[\s<>()[\]"]+/).map((w) => w.replace(/^mailto:/i, '').replace(/\.+$/, '')).filter(Boolean);
      const addresses = words.filter((w) => w.includes('@'));
      // Without an address: domains (abc.com xyz.com), else a name when the line has an address elsewhere.
      const domains = words.every((w) => member(w.toLowerCase())) ? words : [words.join(' ')];
      for (const word of addresses.length ? addresses : domains) {
        const found = member(word.toLowerCase());
        if (found) members.add(found);
        else if (addresses.length || !hasAddress) wrong.add(word);
      }
    }
  }
  return { members: [...members], wrong: [...wrong] };
}
