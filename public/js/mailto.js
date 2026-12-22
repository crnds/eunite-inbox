// Reads a mailto: link from a mail into the starting values of Compose mail.

const decode = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
const oneLine = (text) => text.replace(/[\r\n]+/g, ' ').trim();

/** `+` stays a plus: in mailto: it is part of addresses like a+b@c.com, not a space. */
export function parseMailto(href) {
  const [path, ...rest] = String(href).trim().replace(/^mailto:/i, '').split('#')[0].split('?');
  const found = { to: [decode(path)], cc: [], bcc: [], subject: [], body: [] };
  for (const pair of rest.join('?').split('&')) {
    const [name, ...value] = pair.split('=');
    found[decode(name).toLowerCase()]?.push(decode(value.join('=')));
  }
  const people = (list) => list.flatMap((text) => oneLine(text).split(/[,;]/)).map((address) => address.trim()).filter(Boolean);
  return {
    to: people(found.to), cc: people(found.cc), bcc: people(found.bcc),
    subject: oneLine(found.subject[0] ?? ''), body: (found.body[0] ?? '').replace(/\r\n?/g, '\n'),
  };
}
