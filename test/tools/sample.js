// Sample mailbox for the local demos (npm run dev, npm run desktop:dev). Nothing leaves this machine.
import { startMailServer, deliver } from './greenmail.js';

export async function startSampleMail() {
  const ANN = 'ann@team.test';
  const users = [ANN, 'bob@team.test', 'mali@siamfoods.test', 'david@northwind.test'];
  const mail = await startMailServer({ users, offset: 5000 });
  const MALI = 'Mali Srisuk <mali@siamfoods.test>';
  const DAVID = 'David Okafor <david@northwind.test>';
  const me = `Ann Support <${ANN}>`;
  const inbox = (from, subject, text, hoursAgo, extra = {}) => deliver(mail, ANN, 'INBOX', { from, to: me, subject, text, ...extra }, { hoursAgo });
  const sent = (to, subject, text, hoursAgo, extra = {}) => deliver(mail, ANN, 'Sent', { from: me, to, subject, text, ...extra }, { hoursAgo, flags: ['\\Seen'] });

  await inbox(MALI, 'เข้าระบบ PMS ไม่ได้ตั้งแต่เช้า', 'สวัสดีค่ะ\n\nตั้งแต่เช้านี้พนักงานฝ่ายบุคคลเข้าระบบไม่ได้เลย ขึ้นข้อความว่า “Session expired” ทุกครั้ง\nรบกวนช่วยตรวจสอบด้วยค่ะ\n\nขอบคุณค่ะ\nมะลิ', 98, { messageId: '<m1@siamfoods.test>' });
  await inbox(DAVID, 'Payroll export is missing two employees', 'Hi,\n\nThe November export only has 46 of our 48 employees.\n\nDavid', 80, { messageId: '<d1@northwind.test>' });
  await sent(DAVID, 'Re: Payroll export is missing two employees', 'Hi David,\n\nCan you send me the names of the two missing employees?\n\nAnn', 72, { messageId: '<d2@team.test>', inReplyTo: '<d1@northwind.test>' });
  await inbox(DAVID, 'Re: Payroll export is missing two employees', '', 30, { text: undefined, html: '<p>Hi Ann,</p><p>They are <b>Grace Lim</b> and <b>Tom Reyes</b>. Both joined in October.</p><p><img src="https://northwind.test/logo.png" width="120" height="30"></p><p>David</p>', messageId: '<d3@northwind.test>', inReplyTo: '<d2@team.test>', attachments: [{ filename: 'november-export.csv', content: 'id,name\n1,Grace Lim\n2,Tom Reyes\n' }] });
  await inbox('Priya Nair <priya@harborclinic.test>', 'How do we change the approver for leave requests?', 'Our HR manager left last week. How do we change the approver?', 7);
  await inbox('Tomás Vidal <tomas@vidalhoteles.test>', 'Invoice address', 'Could you update our invoice address? Details below.', 0.4);
  await inbox('Lena Berg <lena@fjordlogistik.test>', 'Shift template question', 'Can a shift run past midnight?', 60, { messageId: '<l1@f.test>' });
  await sent('Lena Berg <lena@fjordlogistik.test>', 'Re: Shift template question', 'Yes. Set the end time on the next day.', 50, { inReplyTo: '<l1@f.test>' });
  await inbox(MALI, 'ขอใบเสนอราคาเพิ่ม 20 ผู้ใช้', 'ขอใบเสนอราคาค่ะ', 24 * 22, { messageId: '<m9@siamfoods.test>' });
  await sent(MALI, 'Re: ขอใบเสนอราคาเพิ่ม 20 ผู้ใช้', 'แนบใบเสนอราคาแล้วค่ะ', 24 * 21, { inReplyTo: '<m9@siamfoods.test>' });
  await inbox('Ken Sato <ken@sakuratravel.test>', 'Holiday calendar for 2026', 'Where do we upload next year’s public holidays?', 24 * 75);
  await inbox('Cloud Weekly <news@cloudweekly.test>', 'This week in cloud', 'News', 12, { headers: { 'List-Unsubscribe': '<https://cloudweekly.test/u>' } });
  return { mail, ANN };
}
