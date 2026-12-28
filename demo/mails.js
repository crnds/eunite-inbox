// The sample mailbox: about 500 mails of a support agent. All people and companies are invented; .example addresses cannot receive mail.
// First the conversations written by hand, which show one feature each; then clients who write about the topics in scenarios.js.
// The same every time, only the dates follow today.
import { ENGLISH, THAI } from './scenarios.js';
import { sampleFile } from './files.js';

export const TEAM = 'eunite.example';
export const SELF = `ann@${TEAM}`;
const TARGET = 500; // mails, all together
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ---- people ----

// key: [company, domain, language, currency, folder, [key, name, how they sign, job (Thai: polite word)], …]
const CLIENTS = {
  siamfoods: ['Siam Foods', 'th', 'Thailand', ['mali', 'Mali Srisuk', 'มะลิ', 'ค่ะ'], ['somchai', 'Somchai Dechakul', 'สมชาย', 'ครับ']],
  andamanresort: ['Andaman Resort', 'th', 'Hotels', ['krit', 'Krit Thongdee', 'กฤต', 'ครับ'], ['pim', 'Pim Wattana', 'พิม', 'ค่ะ']],
  chaophrayamotors: ['Chao Phraya Motors', 'th', 'Thailand', ['natt', 'Nattapong Rueangsri', 'ณัฐ', 'ครับ']],
  lannacoffee: ['Lanna Coffee', 'th', 'Thailand', ['waan', 'Waan Intharak', 'หวาน', 'ค่ะ']],
  bangnaplastics: ['Bangna Plastics', 'th', 'Thailand', ['preecha', 'Preecha Saelim', 'ปรีชา', 'ครับ'], ['ratchanee', 'Ratchanee Kongsuk', 'รัชนี', 'ค่ะ']],
  rimnamhospital: ['Rimnam Hospital', 'th', 'Thailand', ['orathai', 'Orathai Phromma', 'อรทัย', 'ค่ะ']],
  isanagri: ['Isan Agri Group', 'th', 'Thailand', ['thana', 'Thanakorn Meechai', 'ธนากร', 'ครับ']],
  skylineproperty: ['Skyline Property', 'th', 'Thailand', ['chanida', 'Chanida Lertwong', 'ชนิดา', 'ค่ะ']],
  northwind: ['Northwind Supply', 'en', 'United States', ['david', 'David Okafor', 'David', 'Finance Manager'], ['helen', 'Helen Brandt', 'Helen', 'HR Business Partner']],
  harborclinic: ['Harbor Clinic', 'en', 'United States', ['priya', 'Priya Nair', 'Priya', 'Office Manager'], ['marcus', 'Marcus Webb', 'Marcus', 'HR Coordinator']],
  redwoodschools: ['Redwood Schools', 'en', 'United States', ['karen', 'Karen Whitlock', 'Karen', 'Payroll Lead']],
  summitbuilders: ['Summit Builders', 'en', 'United States', ['luis', 'Luis Ortega', 'Luis', 'Site Operations'], ['dana', 'Dana Pruitt', 'Dana', 'Controller']],
  brightsidecare: ['Brightside Home Care', 'en', 'United States', ['angela', 'Angela Moss', 'Angela', 'Director of People']],
  pacifictile: ['Pacific Tile', 'en', 'United States', ['kevin', 'Kevin Tran', 'Kevin', 'IT Manager']],
  lakeviewdental: ['Lakeview Dental', 'en', 'United States', ['samira', 'Samira Haddad', 'Samira', 'Practice Manager']],
  oakandrye: ['Oak & Rye Restaurants', 'en', 'United States', ['jordan', 'Jordan Blake', 'Jordan', 'General Manager']],
  vidalhoteles: ['Vidal Hoteles', 'en', 'Hotels', ['tomas', 'Tomás Vidal', 'Tomás', 'Managing Director'], ['ines', 'Inés Roca', 'Inés', 'Head of HR']],
  fjordlogistik: ['Fjord Logistik', 'en', 'Europe', ['lena', 'Lena Berg', 'Lena', 'Shift Planner'], ['anders', 'Anders Holm', 'Anders', 'HR Manager']],
  moriprint: ['Mori Print', 'en', 'Europe', ['hana', 'Hana Mori', 'Hana', 'Owner']],
  quantafreight: ['Quanta Freight', 'en', 'Europe', ['mei', 'Mei Chen', 'Mei', 'HR Systems']],
  bluefinmarine: ['Bluefin Marine', 'en', 'Europe', ['owen', 'Owen Carter', 'Owen', 'Crew Manager']],
};
const VIP = new Set(['siamfoods', 'northwind', 'vidalhoteles']);
const OTHERS = { // key: [name, address]
  ann: ['Ann Suwan', SELF], bob: ['Bob Keller', `bob@${TEAM}`], james: ['James Whitfield', `james@${TEAM}`], ploy: ['Ploy Rattanakul', `ploy@${TEAM}`],
  nora: ['Nora Lindqvist', 'nora@brightmoorstudio.example'], tawan: ['Tawan Phromsiri', 'tawan@riverkwaicycles.example'],
  cloud: ['Cloud Weekly', 'news@cloudweekly.example'], hrbrief: ['The HR Brief', 'editor@hrbrief.example'], payroll: ['Payroll Update', 'newsletter@payrollupdate.example'], labour: ['ข่าวแรงงานและภาษี', 'news@labournews.example'], summit: ['People Tech Summit', 'hello@peopletechsummit.example'],
  backup: ['Backup service', `no-reply@backup.${TEAM}`], status: ['Status page', 'no-reply@status.example'], meet: ['Calendar', 'no-reply@calendar.example'], bank: ['Krung River Bank', 'no-reply@krungriverbank.example'], tickets: ['Ticket system', `no-reply@tickets.${TEAM}`],
  phish: ['Mail Administrator', 'admin@mail-quota-check.example'], prize: ['Prize Department', 'winner@lucky-draw.example'], seo: ['Growth Expert', 'rank@first-page-seo.example'], loan: ['Fast Business Loans', 'offer@quick-loans.example'],
};
const CONTACTS = new Map(Object.entries(CLIENTS).flatMap(([client, [company, lang, folder, ...people]]) => people.map(([key, name, short, last]) =>
  [key, { name, address: `${key}@${client}.example`, short, last, client, company, lang, folder }])));
export const person = (key) => { const [name, address] = CONTACTS.has(key) ? [CONTACTS.get(key).name, CONTACTS.get(key).address] : OTHERS[key]; return { name, address }; };
/** The language an address writes in, for the answers of the demo bar. */
export const languageOf = (address) => [...CONTACTS.values()].find((p) => p.address === address)?.lang ?? 'en';

const STAFF = ['Grace Lim', 'Tom Reyes', 'Anna Holt', 'Miguel Santos', 'Nina Petrova', 'Oscar Lund', 'Fatima Noor', 'Ben Carver', 'Julia Weiss', 'Theo Martin', 'Rosa Delgado', 'Ivan Kolar', 'Chloe Dubois', 'Samuel Osei', 'Emma Lindgren', 'Victor Hale', 'Leila Aziz', 'Peter Novak', 'Maya Collins', 'Daniel Kim', 'Sofia Rossi', 'Hugo Meyer', 'Alice Moreau', 'Noah Bennett'];
const STAFF_TH = [['Nida Chaiwong', 'นิดา'], ['Somsak Jaidee', 'สมศักดิ์'], ['Fah Kittisak', 'ฟ้า'], ['Wichai Sombat', 'วิชัย'], ['Kanya Thepsiri', 'กัญญา'], ['Anan Prasert', 'อนันต์'], ['Suda Maneerat', 'สุดา'], ['Prasit Wongsa', 'ประสิทธิ์'], ['Malee Kaewta', 'มาลี'], ['Chai Buranasiri', 'ชัย'], ['Ratree Sukjai', 'ราตรี'], ['Pong Tantikul', 'ป้อง']];

// ---- what is filled in ----

/** Random, but the same at every start (mulberry32). */
let seed = 0;
function random() { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const between = (from, to) => from + random() * (to - from);
const whole = (from, to) => Math.floor(between(from, to + 1));
const pick = (list) => list[Math.floor(random() * list.length)];
const shuffled = (list) => { const all = [...list]; for (let i = all.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; } return all; };

/** Names, numbers and dates of one conversation; `at` is when it began. Also what its attachments are made from. */
function contextOf(key, at, { staff = null } = {}) {
  const { client, company, name, lang, last, folder } = CONTACTS.get(key) ?? { client: 'demo', company: person(key).name, name: person(key).name, lang: 'en' };
  const thai = lang === 'th';
  const day = new Date(at);
  const month = (step, locale) => new Date(day.getFullYear(), day.getMonth() + step, 1).toLocaleDateString(locale, { month: 'long' });
  const locale = thai ? 'th-TH' : 'en-GB';
  const pair = staff ?? shuffled(thai ? STAFF_TH : STAFF).slice(0, 2);
  // Places 6 and 7 of the lists are the yellow lines of the payroll sheet: the two people the mail is about.
  const others = shuffled(thai ? STAFF_TH.map(([latin]) => latin) : STAFF).filter((n) => !pair.flat().includes(n));
  const currency = thai ? 'THB' : folder === 'United States' ? 'USD' : 'EUR';
  const rate = thai ? whole(180, 420) : whole(28, 52);
  const sum = (n) => (currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '') + n.toLocaleString('en-US', { minimumFractionDigits: 2 });
  const number = whole(100, 999);
  return {
    at, key: client, domain: `${client}.example`, address: person(key).address, company, contact: name, currency, rate, big: whole(4, 28) * 10,
    names: [...others.slice(0, 6), ...pair.map((p) => (thai ? p[0] : p)), ...others.slice(6)], missing: staff !== null, e1: thai ? pair[0][1] : pair[0], e2: thai ? pair[1][1] : pair[1], e1Latin: thai ? pair[0][0] : pair[0],
    n: whole(2, 6), N: whole(12, 48), num: whole(40000, 79999), amount: sum(rate * whole(4, 9) + 0.5), total: sum(rate * whole(90, 260)), payroll: sum(rate * whole(4200, 9600)),
    month: month(-1, locale), nextMonth: month(1, locale), monthEn: month(-1, 'en-GB'), nextEn: month(1, 'en-GB'), year: thai ? day.getFullYear() + 543 : day.getFullYear(),
    day: new Date(at + 3 * DAY + ([0, 6].includes(new Date(at + 3 * DAY).getDay()) ? 2 * DAY : 0)).toLocaleDateString(locale, { weekday: 'long' }),
    dateLong: day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), dateTh: day.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' }),
    invoice: `INV-${String(day.getFullYear()).slice(2)}${String(day.getMonth() + 1).padStart(2, '0')}-${number}`, quote: `Q-${String(day.getFullYear()).slice(2)}-${number}`, ticket: `CS-${whole(10400, 18900)}`,
    k: last, ka: last === 'ค่ะ' ? 'คะ' : last,
  };
}
const fill = (text, c) => text.replace(/\{(\w+)\}/g, (all, name) => c[name] ?? all);

/** Greeting and signature around the words of a script. */
function letterOf(from, to, words, first) {
  const reader = CONTACTS.get(to);
  if (from === 'ann' || from === 'ploy' || from === 'james' || from === 'bob') {
    const [name] = person(from).name.split(' ');
    if (reader?.lang === 'th') return `สวัสดีค่ะคุณ${reader.short}\n\n${words}\n\nขอบคุณค่ะ\n${{ ann: 'แอน', ploy: 'พลอย' }[from] ?? name}`;
    if (!reader && to !== 'ann' && from === 'ann') return `Hi ${person(to).name.split(' ')[0]},\n\n${words}\n\nThanks!\nAnn`;
    return `${to === 'ann' ? '' : `Hi ${reader?.short ?? person(to).name.split(' ')[0]},\n\n`}${words}\n\n${to === 'ann' ? name : `Best regards,\n${name}`}`;
  }
  const { lang, short, last, name, company } = CONTACTS.get(from);
  if (lang === 'th') return `${first ? `${pick([`สวัสดี${last}`, `เรียนคุณแอน`, `สวัสดี${last} คุณแอน`])}\n\n` : ''}${words}\n\n${first ? `ขอบคุณ${last}\n` : ''}${short}${first ? `\n${company}` : ''}`;
  return `${pick(first ? ['Hi Ann,', 'Hello,', 'Hello Ann,', 'Good morning,'] : ['Hi Ann,', 'Hello Ann,', 'Hi Ann,'])}\n\n${words}\n\n${first ? `${pick(['Thanks,', 'Thank you,', 'Best regards,', 'Kind regards,'])}\n${name}\n${last}, ${company}` : short}`;
}

/** The last moment in working hours that is not after this one. */
function atWork(time) {
  const d = new Date(time);
  if (d.getHours() < 8) { d.setDate(d.getDate() - 1); d.setHours(whole(14, 17), whole(0, 59)); } else if (d.getHours() >= 18) d.setHours(whole(13, 17), whole(0, 59));
  if (d.getDay() === 0) d.setDate(d.getDate() - 2); else if (d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** One client and one script, up to the turn `last`; the newest mail is `age` ms old. */
function play(script, key, variant, last, age, now) {
  const turns = script.t.slice(0, last + 1);
  const times = [atWork(now - age)];
  for (let i = turns.length - 1; i > 0; i -= 1) times.unshift(atWork(times[0] - between(0.6, /^[ct]/.test(turns[i][0]) ? 30 : 9) * HOUR));
  const c = contextOf(key, times[0]);
  let wrote = false;
  const mails = turns.map(([who, words, files = []], i) => {
    const [role, colleague] = who.split(':');
    const from = { c: key, t: key, a: 'ann', i: 'ann', b: colleague, r: colleague }[role];
    const to = { c: 'ann', t: 'ann', a: key, i: colleague, b: 'ann', r: key }[role];
    const first = !wrote;
    if (from === key) wrote = true;
    return { at: times[i], from, to: [to], cc: role === 'r' ? ['ann'] : [], text: letterOf(from, to, fill(words, c), first && from === key), files: files.map((f) => sampleFile(f, c)), seen: true };
  });
  return { subject: fill(script.s[variant % script.s.length], c), mails, tags: [...script.tags, ...(VIP.has(CONTACTS.get(key).client) ? ['VIP'] : [])], folder: CONTACTS.get(key).folder };
}

// ---- written by hand ----

const logo = (name, color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="190" height="36"><rect width="36" height="36" rx="6" fill="${color}"/><path d="M9 26V10l18 16V10" fill="none" stroke="#fff" stroke-width="3.5"/><text x="46" y="24" font-family="sans-serif" font-size="17" font-weight="700" fill="${color}">${name}</text></svg>`)}`;
const hero = (title, color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="180"><rect width="600" height="180" fill="${color}"/><circle cx="500" cy="60" r="120" fill="#fff" opacity=".12"/><circle cx="560" cy="150" r="70" fill="#fff" opacity=".16"/><text x="32" y="102" font-family="sans-serif" font-size="30" font-weight="700" fill="#fff">${title}</text></svg>`)}`;
/** A picture from elsewhere: hidden until the agent asks for it. In the demo it is drawn here. */
const picture = (src, width, height, alt) => (images) => `<img width="${width}" height="${height}" ${images ? `alt="${alt}" src="${src}"` : `aria-label="${alt}"`}>`;
const paragraphs = (text) => text.split('\n\n').map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/\n/g, '<br>')}</p>`).join('');
const withLogo = (text, name, color) => { const image = picture(logo(name, color), 190, 36, name); return { remote: true, html: (images) => `${paragraphs(text)}<p>${image(images)}</p>` }; };
const cells = (rows) => `<table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;border-color:#b6c2d1;margin:0 0 12px">${rows.map((r, i) => `<tr${i ? '' : ' style="background:#dbeafe;font-weight:600"'}>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</table>`;
/** A newsletter with a design of its own. */
const newsletter = (title, color, items) => {
  const image = picture(hero(title, color), 600, 180, title);
  return { remote: true, text: `${title}\n\n${items.map(([head, words]) => `${head}\n${words}`).join('\n\n')}\n\nYou receive this mail because you signed up. Unsubscribe at any time.`,
    html: (images) => `<div style="max-width:600px;margin:0 auto">${image(images)}${items.map(([head, words]) => `<h3 style="margin:20px 0 4px;color:${color}">${head}</h3><p>${words} <a href="https://news.example/read">Read more</a></p>`).join('')}<p style="color:#5b6b84;font-size:12px;border-top:1px solid #e2e8f0;padding-top:12px">You receive this mail because you signed up. <a href="https://news.example/unsubscribe">Unsubscribe</a> at any time.</p></div>` };
};
const PAYROLL_LOST = 'Hi Ann,\n\nThey are Grace Lim and Tom Reyes. Both started in the middle of the month. I attached the export we got, and our own payroll sheet: the two lines are yellow.\n\nPay day is the day after tomorrow, so tomorrow is the last day to send the file to the bank.\n\nDavid';

// mails: [hours ago, from, text, options]. A text without options.to goes to Ann, or from Ann to the client.
const WRITTEN = [
  // New
  { subject: 'Invoice address: we moved offices', tags: ['Billing', 'VIP'], mails: [
    [0.3, 'tomas', 'Hello Ann,\n\nWe moved offices last week. Could you use this address from the next invoice?\n\nVidal Hoteles S.L.\nCarrer de la Marina 18\n08005 Barcelona\n\nThe tax number stays the same.\n\nThank you,\nTomás', { unread: true }]] },
  { subject: 'ด่วน เข้าระบบ PMS ไม่ได้ตั้งแต่เช้า', tags: ['Urgent', 'VIP'], mails: [
    [1.6, 'mali', 'สวัสดีค่ะคุณแอน\n\nตั้งแต่เช้านี้พนักงานฝ่ายบุคคลเข้าระบบไม่ได้เลย ขึ้นข้อความว่า “Session expired” ทุกครั้ง แนบภาพหน้าจอมาให้แล้วค่ะ\n\nวันนี้ต้องปิดรอบเงินเดือน รบกวนช่วยตรวจสอบด่วนด้วยค่ะ\n\nขอบคุณค่ะ\nมะลิ\nSiam Foods', { unread: true, files: ['login'], cc: ['somchai'] }]] },
  { subject: 'How do we change the approver for leave requests?', tags: ['Setup'], mails: [
    [4.5, 'priya', 'Hello,\n\nOur HR manager left last week, and leave requests still go to them. How do we change the approver? There are 6 requests waiting, two of them for next week.\n\nThank you,\nPriya Nair\nOffice Manager, Harbor Clinic', { unread: true, cc: ['marcus', 'bob'] }]] },
  { subject: 'Do you have a plan for 35 people?', tags: ['New client'], mails: [
    [6, 'nora', 'Hello,\n\nWe are a design studio with 35 people in two countries, and we still plan leave in a spreadsheet. A friend at Mori Print told me about you.\n\nCould you show us the system next week, and tell us what it costs? Tuesday or Wednesday afternoon would be best.\n\nKind regards,\nNora Lindqvist\nBrightmoor Studio', { unread: true }]] },
  { subject: 'สอบถามราคาระบบเงินเดือน พนักงาน 60 คน', tags: ['New client'], mails: [
    [22, 'tawan', 'สวัสดีครับ\n\nบริษัทริเวอร์แคว ไซเคิลส์ มีพนักงาน 60 คน สนใจระบบเงินเดือนและลงเวลาผ่านมือถือครับ รบกวนส่งรายละเอียดและราคาให้ด้วยครับ\n\nขอบคุณครับ\nตะวัน', { unread: true }]] },
  { subject: 'Your mailbox is 98% full – confirm your password', mails: [
    [8, 'phish', 'Dear user,\n\nYour mailbox is almost full. Confirm your password within 24 hours, or your account will be closed.\n\nMail Administrator', { unread: true }]] },
  { subject: 'Can you take the support line on Friday?', mails: [
    [3, 'bob', 'Hi Ann,\n\nI am at the dentist on Friday morning. Could you take the support line from 9:00 to 11:00? I can take yours next Tuesday.\n\nBob', { unread: true }]] },
  // Waiting for Respond
  { subject: 'Payroll export is missing two employees', staff: ['Grace Lim', 'Tom Reyes'], tags: ['Payroll', 'Urgent', 'VIP'], mails: [
    [80, 'david', 'Hi,\n\nThe export for last month has only 46 of our 48 employees. Pay day is this week, so we need this fixed before then.\n\nThanks,\nDavid Okafor\nFinance Manager, Northwind Supply'],
    [76, 'ann', 'Hi David,\n\nThanks for telling us. Can you send me the names of the two missing employees, and the file you received?\n\nBest regards,\nAnn'],
    [29, 'david', PAYROLL_LOST, { ...withLogo(PAYROLL_LOST, 'Northwind', '#0d6b5e'), unread: true, cc: ['helen'], files: ['exported', 'payroll'] }]] },
  { subject: 'Three direct deposits came back', tags: ['Payroll', 'Urgent'], mails: [
    [52, 'angela', 'Good morning,\n\nThree direct deposits came back from the bank. The bank’s file is attached. Our caregivers need this money today. What is the fastest way to pay them?\n\nAngela Moss\nDirector of People, Brightside Home Care', { files: ['returns'] }],
    [51, 'ann', 'Hi James,\n\nBrightside has three returned deposits (codes R03 and R04, the file is in their mail). Can we send these three again today, once they have the right account numbers?\n\nThanks!\nAnn', { to: ['james'] }],
    [50, 'james', 'Yes, until 14:00 for payment today. They correct the accounts, then choose Payroll, Returned payments, Send again. If they miss 14:00, paper checks are faster.\n\nJames'],
    [49.5, 'ann', 'Hi Angela,\n\nI am sorry, that is a bad start to the day. You can still pay today:\n\n1. Correct the three account numbers under Employees, Bank details.\n2. Choose Payroll, Returned payments, Send again. Do this before 14:00.\n\nWrite to me when it is done, and I will watch the payment.\n\nBest regards,\nAnn'],
    [27, 'angela', 'Two of the three arrived, thank you. The third one came back again, although we checked the number with the bank. Could you look at it with us? I am at my desk until 17:00.\n\nAngela', { unread: true }]] },
  { subject: 'Payslips were late for the second month', tags: ['Payroll', 'Urgent'], mails: [
    [130, 'jordan', 'Hello,\n\nOur payslips came two days late again. Our kitchen staff ask me every morning, and I have nothing to tell them. What is going on?\n\nJordan Blake\nGeneral Manager, Oak & Rye Restaurants'],
    [124, 'ann', 'Hi Jordan,\n\nI am sorry. I understand that this is hard for you and your team. The payslips wait for a confirmation that nobody received: it still goes to a manager who left in the summer. I have changed it to you.\n\nBest regards,\nAnn'],
    [101, 'jordan', 'Thank you, but how do I know that it works next month? I would like to test it before pay day, and I would like a phone number I can call.\n\nJordan']] },
  { subject: 'Webhook for new employees arrives twice', tags: ['API', 'Bug'], mails: [
    [70, 'kevin', 'Hi,\n\nSince Monday we receive the webhook “employee.updated” twice for each change. An example and our code are attached.\n\nKevin Tran\nIT Manager, Pacific Tile', { files: ['json', 'code'] }],
    [66, 'ann', 'Hi Kevin,\n\nThank you for the example. There are two webhooks with the same address in your account: one was made on Monday. If you delete the newer one, it stops.\n\nBest regards,\nAnn'],
    [5, 'kevin', 'Deleted, and it is down to one. But now the older one sends “manager: null” for everyone. Is that a different problem?\n\nKevin', { unread: true, files: ['log'] }]] },
  { subject: 'พนักงานกะดึกลงเวลาออกไม่ได้', tags: ['Bug'], mails: [
    [46, 'ratchanee', 'สวัสดีค่ะ\n\nพนักงานกะดึกกดลงเวลาออกตอน 6 โมงเช้าไม่ได้ค่ะ ขึ้นว่าไม่มีกะในวันนี้\n\nขอบคุณค่ะ\nรัชนี\nBangna Plastics'],
    [44, 'ann', 'สวัสดีค่ะคุณรัชนี\n\nรบกวนเปิดแบบกะ “ดึก” แล้วติ๊ก “สิ้นสุดวันถัดไป” ค่ะ พรุ่งนี้เช้าจะลงเวลาออกได้ตามปกติค่ะ\n\nขอบคุณค่ะ\nแอน'],
    [9, 'ratchanee', 'ติ๊กแล้วค่ะ เมื่อเช้าลงได้เกือบทุกคน เหลือ 2 คนที่ยังไม่ได้ เป็นพนักงานใหม่ทั้งคู่ค่ะ\n\nรัชนี', { unread: true }]] },
  { subject: 'Where can our auditors sign in?', tags: ['Setup'], snooze: -3, mails: [
    [150, 'dana', 'Hello,\n\nOur auditors come next week. Can they have a sign-in that only reads, for payroll and nothing else?\n\nDana Pruitt\nController, Summit Builders'],
    [147, 'ann', 'Hi Dana,\n\nYes. Under Company, Users, add them with the role “Auditor” and an end date. Send me the names if you want me to do it.\n\nBest regards,\nAnn'],
    [98, 'dana', 'Please do it for us. I will send the two names as soon as I have them, probably on Monday.\n\nDana']] },
  // Responded
  { subject: 'Can a shift run past midnight?', tags: ['Setup'], mails: [
    [31, 'lena', 'Hi,\n\nOur night shift runs from 22:00 to 06:00. The template will not let me save it.\n\nLena Berg\nShift Planner, Fjord Logistik', { files: ['board'] }],
    [28, 'ann', 'Hi Lena,\n\nYes, it can. Turn on “Ends the next day” in the shift template, then set the end time to 06:00.\n\nBest regards,\nAnn']] },
  { subject: 'ขอใบเสนอราคาเพิ่ม 20 ผู้ใช้', tags: ['Billing'], mails: [
    [120, 'krit', 'สวัสดีครับ\n\nต้องการเพิ่มผู้ใช้งานอีก 20 คนสำหรับรีสอร์ตแห่งใหม่ที่กระบี่ ขอใบเสนอราคาด้วยครับ\n\nกฤต\nAndaman Resort'],
    [116, 'ann', 'สวัสดีค่ะคุณกฤต\n\nแนบใบเสนอราคามาให้แล้วค่ะ ราคานี้ใช้ได้ 30 วันค่ะ\n\nขอบคุณค่ะ\nแอน', { files: ['quotation'] }],
    [115.9, 'krit', 'อยู่นอกสำนักงานถึงวันจันทร์ครับ เรื่องด่วนติดต่อคุณพิมได้ครับ', { auto: 2, subject: 'ตอบกลับอัตโนมัติ: ขอใบเสนอราคาเพิ่ม 20 ผู้ใช้' }]] },
  { subject: 'Renewal of our service agreement', tags: ['Contract', 'VIP'], folder: 'Contracts', mails: [
    [75, 'helen', 'Hi Ann,\n\nOur agreement ends in two months and we would like to renew it. Could you send us the new version? Our lawyer asks for three working days to read it.\n\nBest regards,\nHelen Brandt\nHR Business Partner, Northwind Supply'],
    [53, 'ann', 'Hi Helen,\n\nI am glad you are staying. The new agreement is attached. Two things changed since last year:\n\n- Section 5: we promise 99.5% availability, before it was 99%.\n- Section 3: a price change is announced 90 days before, not 60.\n\nThe price stays the same.\n\nBest regards,\nAnn', { files: ['contract'], cc: ['david'], html: () => `${paragraphs('Hi Helen,\n\nI am glad you are staying. The new agreement is attached. Two things changed since last year:')}${cells([['Section', 'Before', 'Now'], ['5. Availability', '99%', '<b>99.5%</b>'], ['3. Notice of a price change', '60 days', '<b>90 days</b>']])}<p>The price <span style="background-color:#dcfce7">stays the same</span>.</p><p>Best regards,<br>Ann</p>` }]] },
  { subject: 'Go-live plan for two hotels', tags: ['Setup', 'VIP'], folder: 'Vidal go-live', mails: [
    [24 * 19, 'ines', 'Hello Ann,\n\nWe would like to go live with both hotels on the 1st. I am the contact for HR; Tomás decides about the money. What do you need from us first?\n\nBest regards,\nInés Roca\nHead of HR, Vidal Hoteles', { cc: ['tomas'] }],
    [24 * 18.8, 'ann', 'Hi Inés,\n\nThree things, in this order: the employee list, the leave balances, and your shift times. An Excel file is enough. Bob does the technical part and is in copy.\n\nBest regards,\nAnn', { cc: ['tomas', 'bob'] }],
    [24 * 15, 'ines', 'Hi Ann, hi Bob,\n\nHere is the employee list with the leave balances on the second sheet. The shift times follow tomorrow.\n\nInés', { cc: ['tomas', 'bob'], files: ['import'] }],
    [24 * 14.7, 'bob', 'Hi Inés,\n\nAll 40 people are in the test account. Bank details are missing for 7 of them; I marked them in the system.\n\nBest regards,\nBob', { to: ['ines'], cc: ['ann', 'tomas'] }],
    [24 * 12, 'ines', 'Here are the shift times, as a photo of our board. I hope that is all right. The night shift ends at 7:00.\n\nInés', { cc: ['bob'], files: ['board'] }],
    [24 * 11.6, 'ann', 'Hi Inés,\n\nThe photo is perfect. The plan for the next three weeks is attached. Please look at the last point: do you want to keep the old time clocks for one more month?\n\nBest regards,\nAnn', { cc: ['tomas', 'bob'], files: ['plan'] }],
    [24 * 6, 'tomas', 'We keep the old clocks for one month, to be safe. Inés, please tell the front office.\n\nTomás', { cc: ['ines', 'bob'] }],
    [24 * 2.1, 'ann', 'Hi Tomás, hi Inés,\n\nNoted. The first parallel payroll is ready: the difference is 0.00 for 38 people. For the other two, the overtime rate was old in your previous system.\n\nThe guide for your employees is attached.\n\nBest regards,\nAnn', { to: ['tomas', 'ines'], cc: ['bob'], files: ['payroll', 'guide'] }]] },
  // Snoozed
  { subject: 'Who signs the new data agreement?', tags: ['Contract'], snooze: 40, mails: [
    [30, 'anders', 'Hello,\n\nOur board meets next week and decides who signs the data agreement. I will write to you afterwards. Could you keep the version from last month open until then?\n\nAnders Holm\nHR Manager, Fjord Logistik', { files: ['contract'] }]] },
  { subject: 'W-2 preview: check again after the last payroll', tags: ['Payroll', 'Year-end'], snooze: 24 * 6, mails: [
    [100, 'karen', 'Hi Ann,\n\nThe W-2 preview looks right, but one payroll is still to come. Can we check it together after that?\n\nKaren Whitlock\nPayroll Lead, Redwood Schools'],
    [96, 'ann', 'Hi Karen,\n\nGood idea. I will look at it the day after your last payroll and write to you.\n\nBest regards,\nAnn'],
    [94, 'karen', 'Perfect, thank you. It is 212 people this year.\n\nKaren']] },
  { subject: 'อบรมหัวหน้ากะ เลื่อนเป็นสัปดาห์หน้า', tags: ['Training'], snooze: 24 * 3, mails: [
    [26, 'orathai', 'สวัสดีค่ะคุณแอน\n\nขอเลื่อนการอบรมหัวหน้ากะ 8 คน เป็นสัปดาห์หน้านะคะ เดี๋ยวยืนยันวันอีกครั้งค่ะ\n\nขอบคุณค่ะ\nอรทัย\nRimnam Hospital']] },
  // Done
  { subject: 'Payslips show the old logo', tags: ['Setup'], folder: 'Europe', mails: [
    [24 * 23, 'hana', 'Hello,\n\nOur payslips still show the old logo. Where can we change it? The new one is attached.\n\nHana Mori\nOwner, Mori Print', { files: ['logo'] }],
    [24 * 22, 'ann', 'Hi Hana,\n\nGo to Company, then Branding, and upload the new file. It shows on the next payslips.\n\nBest regards,\nAnn']] },
  { subject: 'Holiday calendar for next year', tags: ['Leave'], done: 20, folder: 'Europe', mails: [
    [49, 'lena', 'Hi,\n\nIs the calendar for next year ready to import?\n\nLena'],
    [45, 'ann', 'Hi Lena,\n\nYes, it is in your account now.\n\nBest regards,\nAnn'],
    [26, 'lena', 'It works. Thank you!\n\nLena']] },
  { subject: 'Thank you for this year', done: 40, folder: 'Kind words', mails: [
    [44, 'samira', 'Dear Ann,\n\nNo problem today. I only want to say thank you: every question we had this year was answered the same day.\n\nSamira Haddad\nPractice Manager, Lakeview Dental']] },
  // Other: automated mail and what was moved there by hand
  { subject: 'Invitation: Training for managers', folder: 'Newsletters', mails: [[7, 'meet', 'Ploy Rattanakul invites you.\n\nTraining for managers, Rimnam Hospital\nNext Wednesday, 14:00 to 15:00\n\nJoin online: https://meet.example/training', { auto: 2, unread: true }]] },
  { subject: 'We sponsor People Tech Summit: two free tickets', other: 70, mails: [[74, 'seo', 'Hi,\n\nWould you like two free tickets for the summit in spring? We have a stand in hall 3 and would love to show you our tools.\n\nThe Growth team']] },
];

const NEWS = [
  ['cloud', 'Cloud Weekly', '#0052a8', [
    ['Five ways to cut cloud costs', [['Turn off what sleeps', 'Test systems need no nights and weekends. A simple schedule saves up to 60%.'], ['Look at your backups', 'Most teams keep daily copies for years. Decide what you really need.']]],
    ['Passkeys: one year later', [['Fewer locked accounts', 'Companies with passkeys report 40% fewer password questions.'], ['What to do about old phones', 'A second passkey on another device solves most cases.']]],
    ['What an outage taught us', [['Four hours without a database', 'A team tells what went wrong, and which runbook helped.'], ['Practise it', 'One hour each quarter is enough.']]],
    ['Smaller is faster', [['A web page in 14 KB', 'Why the first round trip matters, and what fits in it.'], ['Fonts', 'Two weights are often enough.']]]]],
  ['hrbrief', 'The HR Brief', '#a81c66', [
    ['The first week decides', [['New colleagues who stay', 'A plan for the first five days makes people stay longer.'], ['A checklist to copy', 'From the desk to the first payslip.']]],
    ['Four-day week: the numbers', [['61 companies, one year', 'What changed in sick leave, sales and applications.'], ['Shift work', 'Harder, but three hospitals show how.']]],
    ['Better talks about pay', [['Ranges in job ads', 'More applications, shorter talks.'], ['What managers should know', 'Three sentences to avoid.']]]]],
  ['payroll', 'Payroll Update', '#086570', [
    ['Year-end checklist for payroll', [['Before the last payroll', 'Addresses, tax numbers and open expenses.'], ['W-2 and 1099', 'The dates to remember in January.']]],
    ['New limits for retirement plans', [['What changes in January', 'The new yearly limits, in one table.'], ['Bonus payments', 'When a contribution stops early.']]],
    ['Overtime: common mistakes', [['Two rates in one week', 'How to work out the right rate.'], ['Travel time', 'When it counts as work.']]]]],
  ['labour', 'ข่าวแรงงานและภาษี', '#3d25d6', [
    ['เตรียมเอกสารภาษีสิ้นปี', [['50 ทวิ และ ภ.ง.ด.1ก', 'กำหนดยื่นและข้อมูลที่ต้องตรวจก่อน'], ['ค่าลดหย่อน', 'รายการที่พนักงานมักลืมแจ้ง']]],
    ['ปรับเพดานประกันสังคม', [['ใครได้รับผลกระทบ', 'ตัวอย่างการคำนวณเงินสมทบใหม่'], ['สิ่งที่ฝ่ายบุคคลต้องทำ', 'แจ้งพนักงานก่อนรอบเงินเดือนแรก']]],
    ['ทำงานที่บ้าน กฎหมายว่าอย่างไร', [['ข้อตกลงเป็นหนังสือ', 'สิ่งที่ควรระบุไว้'], ['การลงเวลา', 'วิธีที่บริษัทส่วนใหญ่ใช้']]]]],
  ['summit', 'People Tech Summit', '#a84a00', [['The programme is here', [['42 talks in two days', 'Payroll, planning and people analytics.'], ['Early price', 'Until the end of the month.']]], ['Last days of the early price', [['Save 30%', 'The price goes up on Monday.'], ['Meet the speakers', 'From hospitals, hotels and schools.']]]]],
];
const NOTICES = [
  ['backup', (c) => ['Nightly backup finished', `The nightly backup finished without errors.\n\nFiles: ${c.num}\nTime: ${c.N} minutes`]],
  ['tickets', (c) => [`${c.ticket} was closed`, `Bob Keller closed ${c.ticket}: “Working time report fails for one month”.\n\nThe change is in version 5.${c.n}.`]],
  ['status', (c) => ['Maintenance on Sunday, 02:00 to 04:00', `The payroll service has maintenance on Sunday from 02:00 to 04:00. Time clocks keep working and send their data afterwards.\n\nReference ${c.ticket}`]],
  ['bank', (c) => [`Payment received: ${c.invoice}`, `A payment of THB ${c.total} was received for ${c.invoice}.\n\nThis is an automatic message.`]],
  ['tickets', (c) => [`${c.ticket}: Bob Keller added a comment`, `Bob Keller wrote:\n\n“Found it. The fix is in review and goes out on ${c.day}.”`]],
  ['meet', (c) => [`Reminder: Support team meeting, ${c.day} 9:30`, `Support team meeting\n${c.day}, 9:30 to 10:00\n\nAgenda: open conversations, year-end questions, holiday plan.`]],
];

// ---- the mailbox ----

function byHand(now) {
  return WRITTEN.map(({ subject, mails, tags = [], folder = null, done, snooze, other, staff }) => {
    const client = mails[0][1];
    const c = contextOf(client, now - mails[0][0] * HOUR, { staff });
    const manual = done ? { state: 'done', at: now - done * HOUR } : other ? { state: 'other', at: now - other * HOUR }
      : snooze ? { state: 'snoozed', at: now - Math.min(...mails.map(([hours]) => hours)) * HOUR + HOUR, until: now + snooze * HOUR } : null;
    return { subject, tags, folder, manual, mails: mails.map(([hours, from, text, o = {}]) => ({
      at: now - hours * HOUR, from, to: o.to ?? [from === 'ann' ? client : 'ann'], cc: o.cc ?? [], text, html: o.html ?? null, remote: o.remote ?? false, auto: o.auto ?? 0, subject: o.subject, seen: !o.unread, files: (o.files ?? []).map((f) => sampleFile(f, c)),
    })) };
  });
}

function automated(now) {
  const all = [];
  NEWS.forEach(([from, title, color, issues], i) => issues.forEach(([subject, items], n) => {
    const at = atWork(now - (1.2 + i * 1.3 + n * 14) * DAY);
    all.push({ subject, tags: [], folder: n ? 'Newsletters' : null, manual: null, mails: [{ at, from, to: ['ann'], ...newsletter(title, color, items), auto: 1, seen: n > 0 || i > 2, files: [] }] });
  }));
  for (let i = 0; i < 18; i += 1) {
    const [from, write] = NOTICES[i % NOTICES.length];
    const at = now - (0.4 + i * 4.3) * DAY;
    const [subject, text] = write(contextOf(from, at));
    all.push({ subject, tags: [], folder: null, manual: null, mails: [{ at, from, to: ['ann'], text, auto: 2, seen: i > 0, files: [] }] });
  }
  return all;
}

/** Clients with the topics of scenarios.js, each topic and client together only once, until there are enough mails. */
function fromScripts(now, room) {
  const people = { en: [], th: [] };
  for (const [key, { lang }] of CONTACTS) people[lang].push(key);
  const used = new Map(); // script -> clients who had it
  const queue = { en: [], th: [] };
  const turnOf = (lang, wanted) => {
    for (let tries = 0; tries < 200; tries += 1) {
      if (!queue[lang].length) queue[lang] = shuffled(lang === 'th' ? THAI : ENGLISH);
      const script = queue[lang].shift();
      if (wanted(script)) return script;
    }
    throw new Error('no script fits');
  };
  const all = [];
  let count = 0;
  /** `end`: index of the last turn, or null when the script does not fit. */
  const add = (age, end, more = {}) => {
    const lang = all.length % 5 < 2 ? 'th' : 'en';
    const script = turnOf(lang, (s) => end(s) !== null && !(age > 75 * DAY && s.tags.includes('Year-end')));
    const had = used.get(script) ?? [];
    const key = pick(people[lang].filter((p) => !had.includes(CONTACTS.get(p).client) && (!script.us || CONTACTS.get(p).folder === 'United States')));
    used.set(script, [...had, CONTACTS.get(key).client]);
    const played = play(script, key, had.length, end(script), age, now);
    played.manual = more.manual?.(played.mails.at(-1).at) ?? null;
    if (more.unread) played.mails.at(-1).seen = false;
    if (!more.filed) played.folder = null;
    all.push(played);
    count += played.mails.length;
  };
  const lastOf = (role, from) => (s) => { const i = s.t.findLastIndex(([who], n) => role.test(who) && n >= from); return i < 0 ? null : i; };
  const thanks = (s) => (s.t.at(-1)[0] === 't' ? s.t.length - 1 : null);
  for (const hours of [2.4, 7, 19, 27, 45, 68, 92]) add(hours * HOUR, () => 0, { unread: hours < 50 }); // New
  for (const hours of [3, 11, 25, 34, 55, 77, 120]) add(hours * HOUR, lastOf(/^c/, 2), { unread: hours < 30 }); // Waiting
  for (let i = 0; i < 24; i += 1) add((0.15 + i * 0.52) * DAY, lastOf(/^[ar]/, 1), { filed: i % 3 === 0 }); // Responded
  for (const days of [128, 134, 141, 149]) add(days * DAY, () => 0); // from before the first sign-in: Done, and Waiting in a group
  for (let i = 0; count < room; i += 1) { // Done: said thanks and marked done, or closed after 14 days
    const byHandDone = i % 5 < 3;
    const days = 0.6 + i * 1.02;
    add((byHandDone ? days : 15.5 + days) * DAY, byHandDone ? thanks : lastOf(/^[ar]/, 1), { filed: i % 4 !== 3, manual: byHandDone ? (at) => ({ state: 'done', at: at + 20 * 60_000 }) : undefined });
  }
  return all;
}

/** Every conversation: { subject, tags, folder, manual, mails: [{ at, from, to, cc, text, html, files, auto, seen }] } */
export function sampleConversations(now) {
  seed = 20;
  const written = [...byHand(now), ...automated(now)];
  return [...written, ...fromScripts(now, TARGET - ELSEWHERE.length - written.reduce((n, c) => n + c.mails.length, 0))];
}

/** Mail that is in no conversation: older than what the app sorts (only search and the folder find it), spam, and deleted mail. */
export const ELSEWHERE = [
  { folder: 'Archive', days: 160, from: 'krit', subject: 'สัญญาที่ลงนามแล้ว', text: 'สวัสดีครับ\n\nส่งสัญญาที่ลงนามแล้วครับ\n\nกฤต', files: ['contract'] },
  { folder: 'Archive', days: 171, from: 'helen', subject: 'Signed contract', text: 'Hi Ann,\n\nHere is the signed contract. We are looking forward to working with you.\n\nHelen', files: ['contract'] },
  { folder: 'Archive', days: 188, from: 'hana', subject: 'Welcome call: my notes', text: 'Hello Ann,\n\nThank you for the call. My notes: import first, then shifts, then payroll.\n\nHana' },
  { folder: 'Archive', days: 203, from: 'mei', subject: 'Our first payroll is done', text: 'Hi Ann,\n\nThe first payroll went out this morning. Everybody was paid correctly.\n\nMei', files: ['payroll'] },
  { folder: 'Junk', days: 1.4, from: 'prize', subject: 'You have won a new phone!!!', text: 'Congratulations! Pay a small fee for the delivery to receive your prize.' },
  { folder: 'Junk', days: 3.2, from: 'loan', subject: 'Business loan in 10 minutes', text: 'No papers, no questions. Answer today.' },
  { folder: 'Junk', days: 6.8, from: 'seo', subject: 'Your website is not on page one', text: 'We looked at your website and found 47 mistakes. Shall we send you the list?' },
  { folder: 'Trash', days: 2.2, from: 'summit', subject: 'Your badge for last year’s summit', text: 'Thank you for visiting. Your badge and the slides are ready.' },
  { folder: 'Trash', days: 5.1, from: 'backup', subject: 'Nightly backup finished', text: 'The nightly backup finished without errors.' },
];
/** The files of a mail in ELSEWHERE or ARRIVALS. */
export const filesFor = (from, keys = [], at = Date.now()) => keys.map((key) => sampleFile(key, contextOf(from, at)));

// ---- what Ann made in the app ----

export const TAGS = [['Billing', 'blue'], ['Payroll', 'purple'], ['Urgent', 'red'], ['Bug', 'orange'], ['Setup', 'teal'], ['Leave', 'green'], ['VIP', 'pink'], ['Year-end', 'red'], ['Contract', 'gray'], ['Training', 'green'], ['Feature request', 'blue'], ['API', 'gray'], ['New client', 'teal']];
/** [name, color, the folder it is in] */
export const FOLDERS = [['Clients', 'blue', null], ['Thailand', 'gray', 'Clients'], ['United States', 'gray', 'Clients'], ['Europe', 'gray', 'Clients'], ['Hotels', 'teal', 'Clients'], ['Projects', 'purple', null], ['Vidal go-live', 'purple', 'Projects'], ['Contracts', 'orange', null], ['Kind words', 'pink', null], ['Newsletters', 'gray', null]];
const domains = (test) => Object.entries(CLIENTS).filter(([, [, , folder]]) => test(folder)).map(([key]) => `@${key}.example`);
/** [name, members, keywords, more] */
export const GROUPS = [
  ['Siam Foods', ['@siamfoods.example'], []],
  ['Northwind', ['@northwind.example'], []],
  ['Hotels', domains((f) => f === 'Hotels'), []],
  ['US clients: Waiting', domains((f) => f === 'United States'), [], { filter: { awaiting: true, answered: false } }],
  ['US clients: Responded', domains((f) => f === 'United States'), [], { filter: { awaiting: false, answered: true } }],
  ['Year-end', [], ['W-2', '1099', 'year-end', '50 ทวิ', 'ภ.ง.ด.1ก']],
  ['Invoices and quotations', [], ['invoice', 'quotation', 'ใบเสนอราคา', 'ใบแจ้งหนี้']],
  ['VIP or urgent', [...VIP].map((key) => `@${key}.example`), ['urgent', 'ด่วน'], { match: 'either' }],
];
export const REPLIES = [
  ['We are looking into it', 'Thank you for your message. We are looking into it and will write to you again today.'],
  ['Please send a screenshot', 'Could you send us a screenshot of the whole window, and the time when it happened? That helps us to find it quickly.'],
  ['Payroll is reopened', 'The payroll is open again. Please make your change and confirm it once more before 16:00, so the payment file goes out today.'],
  ['Quotation attached', 'The quotation is attached. It is valid for 30 days. If the number of people changes, tell me and I will make a new one.'],
  ['รับเรื่องแล้ว', 'ได้รับเรื่องแล้วค่ะ กำลังตรวจสอบให้ และจะแจ้งกลับภายในวันนี้ค่ะ'],
  ['ขอภาพหน้าจอ', 'รบกวนส่งภาพหน้าจอทั้งหน้าต่าง และเวลาที่เกิดปัญหามาให้ด้วยค่ะ จะช่วยให้ตรวจสอบได้เร็วขึ้นค่ะ'],
];
export const SIGNATURE = '<b>Ann Suwan</b><br><font color="#4a586b">Client Support, eUnite<br>Monday to Friday, 8:30 to 18:00</font><br><a href="mailto:ann@eunite.example">ann@eunite.example</a>';
/** Mails that wait to go out: { days, hour, to, subject, text }. */
export const SCHEDULED = [
  { days: 1, hour: 9, to: ['mali', 'somchai'], subject: 'สรุปการปิดรอบเงินเดือน', text: 'สวัสดีค่ะคุณมะลิ คุณสมชาย\n\nรอบเงินเดือนปิดเรียบร้อยแล้วค่ะ รายงานสรุปอยู่ในเมนูเงินเดือนค่ะ\n\nขอบคุณค่ะ\nแอน' },
  { days: 3, hour: 8, to: ['karen'], subject: 'Your W-2 forms: what happens in January', text: 'Hi Karen,\n\nA short reminder: the W-2 forms are ready in the third week of January. Please correct missing addresses before then.\n\nBest regards,\nAnn' },
  { days: 7, hour: 10, to: ['ines'], subject: 'One week live: how is it going?', text: 'Hi Inés,\n\nYou have been live for a week now. Is there anything that could be easier?\n\nBest regards,\nAnn' },
];
export const DRAFTS = [
  { hours: 2, to: ['nora'], subject: 'A demo for Brightmoor Studio', text: 'Hi Nora,\n\nThank you for your interest. Wednesday at 14:00 would suit me well. I will show you leave, shifts and payroll in 30 minutes.\n\nAbout the price: ' },
  { hours: 26, to: ['owen'], subject: 'Crew planning: my suggestion', text: 'Hi Owen,\n\nI looked at your crew plan. My suggestion is to make one shift template for each boat, and then ' },
];

export const ARRIVALS = [
  { from: 'hana', subject: 'New starter cannot see their payslip', text: 'Hello,\n\nOur new colleague started this month and cannot see their payslip in the app. Can you check?\n\nHana' },
  { from: 'krit', subject: 'พิมพ์รายงานเวลาทำงานไม่ออก', text: 'สวัสดีครับ\n\nกดพิมพ์รายงานเวลาทำงานแล้วหน้าจอว่างเปล่าครับ แนบภาพมาให้แล้ว ช่วยดูให้หน่อยครับ\n\nกฤต', files: ['error'] },
  { from: 'tomas', subject: 'A third hotel in the same account', text: 'Hello Ann,\n\nWe are opening a third hotel in spring. Can it use the same account?\n\nTomás' },
  { from: 'owen', subject: 'Urgent: crew cannot clock in at sea', text: 'Hi,\n\nThe crew of our second boat has no internet for three days. Can they still clock in, and is it sent later?\n\nOwen' },
  { from: 'waan', subject: 'ขอใบแจ้งหนี้เดือนที่แล้วอีกครั้ง', text: 'สวัสดีค่ะ\n\nหาใบแจ้งหนี้เดือนที่แล้วไม่เจอค่ะ รบกวนส่งให้อีกครั้งได้ไหมคะ\n\nหวาน' },
  { from: 'mei', subject: 'Overtime report for our auditors', text: 'Hi Ann,\n\nOur auditors want the overtime of the whole year in one file. Our timesheet of last month is attached as an example. Is there a report for this?\n\nMei', files: ['timesheet'] },
];
export const ANSWERS = {
  en: ['Thanks for the quick answer. One more question: does this also apply to our part-time staff?', 'I tried that, but it still does not work. Could you have another look?', 'That helps. Could you also tell me how to do this for last month?'],
  th: ['ขอบคุณที่ตอบเร็วมาก ขอถามเพิ่มอีกนิด ใช้กับพนักงานพาร์ตไทม์ได้ด้วยไหม', 'ลองทำตามแล้ว แต่ยังไม่ได้ รบกวนช่วยดูให้อีกครั้ง'],
};
