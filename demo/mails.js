// Sample mail. All people and companies are invented; .example addresses cannot receive mail.
export const SELF = 'ann@team.example';
export const TEAM = 'team.example';

const PEOPLE = {
  ann: ['Ann Suwan', SELF],
  bob: ['Bob Keller', 'bob@team.example'],
  mali: ['Mali Srisuk', 'mali@siamfoods.example'],
  david: ['David Okafor', 'david@northwind.example'],
  priya: ['Priya Nair', 'priya@harborclinic.example'],
  tomas: ['Tomás Vidal', 'tomas@vidalhoteles.example'],
  lena: ['Lena Berg', 'lena@fjordlogistik.example'],
  krit: ['Krit Thongdee', 'krit@andamanresort.example'],
  hana: ['Hana Mori', 'hana@moriprint.example'],
  news: ['Cloud Weekly', 'news@cloudweekly.example'],
  backup: ['Backup service', 'no-reply@backup.example'],
};
export const person = (key) => ({ name: PEOPLE[key][0], address: PEOPLE[key][1] });

const LOGO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="150" height="36"><rect width="36" height="36" rx="6" fill="#0d6b5e"/><path d="M9 26V10l18 16V10" fill="none" stroke="#fff" stroke-width="3.5"/><text x="46" y="24" font-family="sans-serif" font-size="17" font-weight="700" fill="#0d6b5e">Northwind</text></svg>')}`;

// [hours ago, from, text, options]
export const THREADS = [
  { subject: 'เข้าระบบ PMS ไม่ได้ตั้งแต่เช้า', mails: [
    [98, 'mali', 'สวัสดีค่ะ\n\nตั้งแต่เช้านี้พนักงานฝ่ายบุคคลเข้าระบบไม่ได้เลย ขึ้นข้อความว่า “Session expired” ทุกครั้ง\nรบกวนช่วยตรวจสอบด้วยค่ะ\n\nขอบคุณค่ะ\nมะลิ', { unread: true }]] },
  { subject: 'Payroll export is missing two employees', mails: [
    [80, 'david', 'Hi,\n\nThe November export only has 46 of our 48 employees. We pay people on Friday, so we need this fixed before then.\n\nDavid'],
    [72, 'ann', 'Hi David,\n\nThanks for telling us. Can you send me the names of the two missing employees?\n\nAnn'],
    [30, 'david', 'Hi Ann,\n\nThey are Grace Lim and Tom Reyes. Both joined in October. I attached the export we got.\n\nDavid', { image: LOGO, files: [['november-export.csv', 'id,name,department\n1001,Somchai Dee,Operations\n1002,Anna Holt,Finance\n']] }]] },
  { subject: 'How do we change the approver for leave requests?', mails: [
    [7, 'priya', 'Hello,\n\nOur HR manager left last week, and leave requests still go to them. How do we change the approver?\n\nThank you,\nPriya', { unread: true, cc: ['bob'] }]] },
  { subject: 'Update our invoice address', mails: [
    [0.4, 'tomas', 'Hello,\n\nWe moved offices. Could you use this address from the next invoice?\n\nVidal Hoteles\nCarrer de la Marina 18\n08005 Barcelona\n\nTomás', { unread: true }]] },
  { subject: 'Can a shift run past midnight?', mails: [
    [60, 'lena', 'Hi,\n\nOur night shift runs from 22:00 to 06:00. The template will not let me save it.\n\nLena'],
    [50, 'ann', 'Hi Lena,\n\nYes, it can. Turn on “Ends the next day” in the shift template, then set the end time to 06:00.\n\nAnn']] },
  { subject: 'ขอใบเสนอราคาเพิ่ม 20 ผู้ใช้', mails: [
    [120, 'krit', 'สวัสดีครับ\n\nต้องการเพิ่มผู้ใช้งานอีก 20 คน ขอใบเสนอราคาด้วยครับ\n\nกฤต'],
    [116, 'ann', 'สวัสดีค่ะคุณกฤต\n\nแนบใบเสนอราคามาให้แล้วค่ะ ราคานี้ใช้ได้ถึงสิ้นเดือน\n\nแอน', { files: [['quotation.txt', 'Quotation: 20 additional users\n']] }],
    [92, 'krit', 'อยู่นอกสำนักงานถึงวันจันทร์ครับ', { auto: 2 }]] },
  { subject: 'Payslips show the old logo', mails: [
    [24 * 23, 'hana', 'Hello,\n\nOur payslips still show the old logo. Where can we change it?\n\nHana'],
    [24 * 22, 'ann', 'Hi Hana,\n\nGo to Company, then Branding, and upload the new file. It shows on the next payslips.\n\nAnn']] },
  { subject: 'Holiday calendar for next year', done: 20, mails: [
    [49, 'lena', 'Hi,\n\nIs the calendar for next year ready to import?\n\nLena'],
    [45, 'ann', 'Hi Lena,\n\nYes, it is in your account now.\n\nAnn'],
    [26, 'lena', 'It works. Thank you!\n\nLena']] },
  { subject: 'Five ways to cut cloud costs', mails: [[12, 'news', 'This week: five ways to cut your cloud costs.\n\nUnsubscribe at any time.', { auto: 1, unread: true }]] },
  { subject: 'Nightly backup finished', mails: [[9, 'backup', 'The nightly backup finished without errors.', { auto: 2 }]] },
];

// Older than the sorted window: only search finds it.
export const ARCHIVE = { subject: 'Signed contract', hours: 24 * 160, from: 'krit', text: 'สวัสดีครับ\n\nส่งสัญญาที่ลงนามแล้วครับ\n\nกฤต' };

export const ARRIVALS = [
  { from: 'hana', subject: 'New starter cannot see their payslip', text: 'Hello,\n\nOur new colleague started this month and cannot see their payslip in the app. Can you check?\n\nHana' },
  { from: 'krit', subject: 'พิมพ์รายงานเวลาทำงานไม่ออก', text: 'สวัสดีครับ\n\nกดพิมพ์รายงานเวลาทำงานแล้วหน้าจอว่างเปล่าครับ ช่วยดูให้หน่อยครับ\n\nกฤต' },
  { from: 'tomas', subject: 'Two locations in one account', text: 'Hello,\n\nWe are opening a second hotel. Can both locations use the same account?\n\nTomás' },
];
export const ANSWERS = ['Thanks for the quick answer. One more question: does this also apply to our part-time staff?', 'I tried that, but it still does not work. Could you have another look?'];
