// Several mails forwarded in one: each goes along as a file (.eml), the mail as it came.

/** More than this in one mail is a mistake, and every one is fetched from the mail server when sending. */
export const MAX_MAILS = 100;

/** The mail without its Bcc lines: the copy in Sent has them, and the people a mail is forwarded to must not see them. */
export function withoutBcc(source) {
  const text = source.toString('latin1'); // one character per byte, so nothing else changes
  const blank = /\r?\n\r?\n/.exec(text);
  const end = blank ? blank.index + blank[0].length : text.length;
  const head = text.slice(0, end).replace(/^(?:Resent-)?Bcc[ \t]*:.*(?:\r?\n[ \t]+.*\S.*)*\r?\n/gim, '');
  return Buffer.concat([Buffer.from(head, 'latin1'), source.subarray(end)]);
}

/** File names from the subjects, each one different: "Payslip.eml", "Payslip (2).eml". */
export function mailFileNames(subjects) {
  const used = new Set();
  return subjects.map((subject) => {
    const base = [...(subject ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').replace(/[. ]+$/, '') || 'mail';
    let name = `${base}.eml`;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} (${n}).eml`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** The mails to attach, as the page names them (a list, or the same as JSON); anything else in it is left out. */
export function mailList(value) {
  let list = value;
  if (typeof value === 'string') { try { list = JSON.parse(value); } catch { return []; } }
  if (!Array.isArray(list)) return [];
  const text = (v, max) => String(v ?? '').slice(0, max);
  return list.filter((m) => m && typeof m.folder === 'string' && Number.isInteger(m.uid) && m.uid > 0).map((m) => ({
    folder: text(m.folder, 500), uid: m.uid, subject: text(m.subject, 1000), from: { name: text(m.from?.name, 300), address: text(m.from?.address, 300) },
    date: Number(m.date) || 0, size: Number(m.size) || 0,
  }));
}
