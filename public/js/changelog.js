// What changed in each version, newest first: Settings → Version → View changelog, and the notes of the GitHub release (scripts/release.js).
// Every build gets an entry (a unit test compares the first one with package.json). Only what an agent notices, in plain words, each line in
// English and Thai. The file is public: no names of clients, no mail.

/** @type {{ version: string, date: string, changes: [english: string, thai: string][] }[]} */
export const CHANGELOG = [
  { version: '0.24.2', date: '2026-12-30', changes: [
    ['In rare cases a new mail did not appear in New and the other lists, only in the Inbox folder. This is fixed.', 'แก้ไขปัญหาที่เกิดขึ้นได้ยาก ซึ่งอีเมลใหม่ไม่แสดงใน ใหม่ และรายการอื่น แต่แสดงเฉพาะในโฟลเดอร์กล่องจดหมายเข้า'],
    ['A group with keywords no longer says that it is still looking in older mail when one of your folders is empty.', 'กลุ่มที่มีคำสำคัญไม่แสดงข้อความว่ากำลังค้นหาในอีเมลเก่าค้างไว้ เมื่อมีโฟลเดอร์ที่ว่างอยู่'],
  ] },
  { version: '0.24.1', date: '2026-12-30', changes: [
    ['Lists show the time next to the date for mail from before today.', 'รายการแสดงเวลาข้างวันที่ สำหรับอีเมลก่อนวันนี้'],
    ['Lists load more mail by themselves while you scroll, also in search results. You no longer need to click Show more.', 'รายการโหลดอีเมลเพิ่มให้เองเมื่อเลื่อนลง รวมถึงในผลการค้นหา ไม่ต้องกดปุ่มแสดงเพิ่มอีกต่อไป'],
    ['Go to another list and come back: the mail you had loaded is still there, at the place where you left it.', 'เมื่อไปดูรายการอื่นแล้วกลับมา อีเมลที่โหลดไว้ยังอยู่ครบ ที่ตำแหน่งเดิม'],
    ['Long lists and the folders on the mail server are much faster.', 'รายการที่ยาวและโฟลเดอร์บนเซิร์ฟเวอร์อีเมลทำงานเร็วขึ้นมาก'],
  ] },
  { version: '0.24.0', date: '2026-12-28', changes: [
    ['Full screen for writing: the button at the top right of Compose mail and of the reply box lets the form fill the window. The same button or Esc goes back.', 'เขียนอีเมลแบบเต็มหน้าจอได้: กดปุ่มที่มุมขวาบนของหน้าเขียนอีเมลหรือกล่องตอบกลับ แล้วกดปุ่มเดิมหรือ Esc เพื่อกลับ'],
    ['Click a picture in the mail you write and drag its corners or edges to resize it. It always keeps its shape.', 'คลิกรูปภาพในอีเมลที่เขียน แล้วลากมุมหรือขอบเพื่อปรับขนาดได้ โดยสัดส่วนของรูปคงเดิมเสมอ'],
    ['See what changed in every version: Settings → Version → View changelog.', 'ดูว่าแต่ละเวอร์ชันมีอะไรเปลี่ยนแปลงได้ที่ การตั้งค่า → เวอร์ชัน → ดูบันทึกการเปลี่ยนแปลง'],
  ] },
  { version: '0.23.2', date: '2026-12-25', changes: [
    ['Pictures and PDFs in a preview can be dragged with the mouse when they are larger than the window.', 'ลากรูปภาพและ PDF ในหน้าตัวอย่างไฟล์ด้วยเมาส์ได้ เมื่อไฟล์ใหญ่กว่าหน้าต่าง'],
    ['The area behind a previewed file is dark in every theme.', 'พื้นหลังของตัวอย่างไฟล์เป็นสีเข้มในทุกธีม'],
    ['Wide PDF pages no longer show a scrollbar at the bottom that was not needed.', 'หน้า PDF แนวกว้างไม่แสดงแถบเลื่อนด้านล่างที่ไม่จำเป็นอีกต่อไป'],
  ] },
  { version: '0.23.1', date: '2026-12-25', changes: [
    ['A file opened beside the mail stays until you close it with ×, so you can compare it with other mails.', 'ไฟล์ที่เปิดข้างอีเมลจะอยู่จนกว่าคุณจะกด × จึงเปรียบเทียบกับอีเมลอื่นได้'],
    ['While you read another mail, a line under the file name says which mail the file came from, with a link back.', 'เมื่ออ่านอีเมลอื่น ใต้ชื่อไฟล์จะบอกว่าไฟล์มาจากอีเมลใด พร้อมลิงก์กลับไปที่อีเมลนั้น'],
  ] },
  { version: '0.23.0', date: '2026-12-25', changes: [
    ['Previews can open beside the mail, as a fourth column: Settings → Appearance → Open previews, or the button in the preview.', 'เปิดตัวอย่างไฟล์ข้างอีเมลเป็นคอลัมน์ที่สี่ได้: การตั้งค่า → รูปลักษณ์ → เปิดตัวอย่างไฟล์ หรือกดปุ่มในหน้าตัวอย่างไฟล์'],
    ['The Update button no longer covers the search box.', 'ปุ่มอัปเดตไม่บังช่องค้นหาอีกต่อไป'],
  ] },
  { version: '0.22.0', date: '2026-12-25', changes: [
    ['Groups can find mail by keywords and phrases, in the subject, the text and the names of attached files. The words are highlighted in the group’s mails.', 'กลุ่มค้นหาอีเมลด้วยคำสำคัญหรือวลีได้ ทั้งในหัวเรื่อง เนื้อหา และชื่อไฟล์แนบ โดยจะไฮไลต์คำเหล่านั้นในอีเมลของกลุ่ม'],
    ['The header stays at the top while you read a mail.', 'ส่วนหัวอยู่ด้านบนเสมอขณะอ่านอีเมล'],
    ['Choose the highlight colour in Settings → Appearance.', 'เลือกสีไฮไลต์ได้ที่ การตั้งค่า → รูปลักษณ์'],
    ['Thai tone marks and vowels are no longer cut off.', 'วรรณยุกต์และสระภาษาไทยไม่ถูกตัดอีกต่อไป'],
  ] },
  { version: '0.21.1', date: '2026-12-25', changes: [
    ['The main colour of the app is blue.', 'สีหลักของแอปเป็นสีน้ำเงิน'],
  ] },
  { version: '0.21.0', date: '2026-12-25', changes: [
    ['Previews for Excel, CSV, Word and code files.', 'ดูตัวอย่างไฟล์ Excel, CSV, Word และไฟล์โค้ดได้'],
    ['PDFs open wide, with small pages at the side.', 'PDF เปิดแบบกว้าง พร้อมภาพย่อของแต่ละหน้าที่ด้านข้าง'],
    ['Copy the whole text of a text or CSV file with one button.', 'คัดลอกข้อความทั้งไฟล์ของไฟล์ข้อความหรือ CSV ได้ด้วยปุ่มเดียว'],
    ['Lists to choose from look like the other menus.', 'รายการตัวเลือกมีหน้าตาเหมือนเมนูอื่นในแอป'],
  ] },
  { version: '0.20.3', date: '2026-12-24', changes: [
    ['Dark theme: empty checkboxes no longer look switched off, and selected words are readable while you write.', 'ธีมมืด: ช่องทำเครื่องหมายที่ว่างไม่ดูเหมือนปิดใช้งาน และอ่านข้อความที่เลือกไว้ขณะเขียนได้ชัด'],
  ] },
  { version: '0.20.2', date: '2026-12-24', changes: [
    ['Choose how often new mail is fetched: every minute, or every 5, 10 or 30 minutes (Settings → General).', 'เลือกความถี่ในการดึงอีเมลใหม่ได้: ทุก 1, 5, 10 หรือ 30 นาที (การตั้งค่า → ทั่วไป)'],
    ['The top bar shows the time of the last fetch.', 'แถบด้านบนแสดงเวลาที่ดึงอีเมลล่าสุด'],
    ['Small text is larger, and narrow windows and Windows contrast themes are easier to use.', 'ตัวอักษรขนาดเล็กใหญ่ขึ้น และใช้งานในหน้าต่างแคบหรือธีมคอนทราสต์ของ Windows ได้ง่ายขึ้น'],
  ] },
  { version: '0.20.1', date: '2026-12-24', changes: [
    ['A mail opens in one step, without a half-empty page in between.', 'อีเมลเปิดขึ้นครบในครั้งเดียว ไม่มีหน้าที่ว่างครึ่งหนึ่งคั่นอยู่'],
    ['Groups can hold up to 1,000 addresses, and you can paste a whole list at once.', 'กลุ่มหนึ่งมีที่อยู่ได้ถึง 1,000 รายการ และวางทั้งรายการพร้อมกันได้'],
    ['When the connection is lost, the app tries again every 60 seconds; Retry connects at once.', 'เมื่อขาดการเชื่อมต่อ แอปจะลองใหม่ทุก 60 วินาที หรือกด ลองใหม่ เพื่อเชื่อมต่อทันที'],
    ['The Update button shows how much has been downloaded.', 'ปุ่มอัปเดตแสดงว่าดาวน์โหลดไปแล้วเท่าไร'],
  ] },
  { version: '0.20.0', date: '2026-12-24', changes: [
    ['Lists, search and opening a mail are faster.', 'รายการอีเมล การค้นหา และการเปิดอีเมลเร็วขึ้น'],
    ['Settings opens at once, and the app quits at once.', 'การตั้งค่าเปิดทันที และแอปปิดได้ทันที'],
    ['Reply is the main button until a mail is answered. Mark unread is in the ⋮ menu.', 'ตอบกลับ เป็นปุ่มหลักจนกว่าจะตอบอีเมล ส่วน ทำว่ายังไม่ได้อ่าน อยู่ในเมนู ⋮'],
  ] },
  { version: '0.19.1', date: '2026-12-23', changes: [
    ['Text and background colours in the mail you write.', 'ใส่สีตัวอักษรและสีพื้นหลังในอีเมลที่เขียนได้'],
    ['Save draft keeps the mail with its files in Drafts on the mail server, to finish here, in the webmail, Outlook or on a phone.', 'บันทึกร่าง เก็บอีเมลพร้อมไฟล์ไว้ในฉบับร่างบนเซิร์ฟเวอร์อีเมล เขียนต่อได้ที่นี่ ในเว็บเมล Outlook หรือบนโทรศัพท์'],
    ['The app asks before it closes a mail you have written in.', 'แอปจะถามก่อนปิดอีเมลที่คุณเขียนค้างไว้'],
  ] },
  { version: '0.19.0', date: '2026-12-23', changes: [
    ['Forward several ticked conversations in one mail.', 'ส่งต่อหลายบทสนทนาที่เลือกไว้ในอีเมลฉบับเดียวได้'],
    ['Each list remembers the order you chose for it.', 'แต่ละรายการจำลำดับที่คุณเลือกไว้'],
    ['Click an attachment to preview it; Download saves it.', 'คลิกไฟล์แนบเพื่อดูตัวอย่าง กด ดาวน์โหลด เพื่อบันทึกไฟล์'],
  ] },
  { version: '0.18.0', date: '2026-12-23', changes: [
    ['Schedule send: the mail goes out at the time you choose, even when the app is closed.', 'ตั้งเวลาส่ง: อีเมลจะส่งตามเวลาที่เลือก แม้ปิดแอปแล้ว'],
    ['High contrast in Settings → Appearance.', 'คอนทราสต์สูง ที่ การตั้งค่า → รูปลักษณ์'],
  ] },
  { version: '0.17.0', date: '2026-12-23', changes: [
    ['Theme, language, text size and column widths are kept after a restart.', 'ธีม ภาษา ขนาดตัวอักษร และความกว้างของคอลัมน์ยังอยู่เหมือนเดิมหลังเปิดแอปใหม่'],
    ['More font sizes, and the signature is part of the mail while you write.', 'มีขนาดตัวอักษรให้เลือกมากขึ้น และเห็นลายเซ็นในอีเมลขณะเขียน'],
    ['Reply Templates is the new name of Saved replies.', 'Saved replies เปลี่ยนชื่อเป็น เทมเพลตตอบกลับ'],
  ] },
  { version: '0.16.2', date: '2026-12-22', changes: [
    ['Conversations that are in no folder are listed under Unfiled.', 'บทสนทนาที่ไม่อยู่ในโฟลเดอร์ใดแสดงอยู่ใน ยังไม่จัดเก็บ'],
  ] },
  { version: '0.16.1', date: '2026-12-22', changes: [
    ['Choose what a notification is about, what it shows, and whether it plays a sound.', 'เลือกได้ว่าจะแจ้งเตือนเรื่องใด แสดงอะไร และเล่นเสียงหรือไม่'],
  ] },
  { version: '0.16.0', date: '2026-12-22', changes: [
    ['Folders of your own, with folders inside them.', 'สร้างโฟลเดอร์ของคุณเอง และโฟลเดอร์ย่อยข้างในได้'],
    ['Keyboard shortcuts for the left hand. Press q for the list.', 'แป้นพิมพ์ลัดสำหรับมือซ้าย กด q เพื่อดูรายการ'],
    ['An email address clicked in a mail opens Compose mail.', 'คลิกที่อยู่อีเมลในอีเมลเพื่อเปิดหน้าเขียนอีเมล'],
    ['Hide the Groups, Folders or Tags section of the sidebar.', 'ซ่อนส่วนกลุ่ม โฟลเดอร์ หรือแท็กในแถบด้านข้างได้'],
    ['On a Mac, closing the window keeps the app running, so mail still arrives.', 'บน Mac เมื่อปิดหน้าต่าง แอปยังทำงานอยู่และรับอีเมลต่อไป'],
  ] },
  { version: '0.15.0', date: '2026-12-22', changes: [
    ['Sign me in automatically, on the sign-in page.', 'เลือก เข้าสู่ระบบให้ฉันอัตโนมัติ ได้ที่หน้าเข้าสู่ระบบ'],
    ['Customer support can be turned off, to use the app as a normal mail app.', 'ปิดโหมดงานซัพพอร์ตลูกค้าเพื่อใช้เป็นแอปอีเมลทั่วไปได้'],
  ] },
  { version: '0.14.1', date: '2026-12-21', changes: [
    ['Compose mail opens in a window of its own.', 'หน้าเขียนอีเมลเปิดในหน้าต่างของตัวเอง'],
    ['Right-click a picture in a mail to save it.', 'คลิกขวาที่รูปภาพในอีเมลเพื่อบันทึก'],
  ] },
  { version: '0.14.0', date: '2026-12-21', changes: [
    ['Show each mail in the list on one line or two, and choose the spacing of the sidebar.', 'แสดงอีเมลในรายการแบบหนึ่งหรือสองบรรทัด และเลือกระยะห่างของแถบด้านข้างได้'],
    ['The number of mails in the inbox is shown in the sidebar.', 'แถบด้านข้างแสดงจำนวนอีเมลในกล่องจดหมายเข้า'],
  ] },
  { version: '0.13.1', date: '2026-12-21', changes: [
    ['Two new starting groups: Area Waiting and Area Responded.', 'เพิ่มกลุ่มเริ่มต้นสองกลุ่ม: Area Waiting และ Area Responded'],
  ] },
  { version: '0.13.0', date: '2026-12-21', changes: [
    ['Search by dates, by group or by tag; recent searches and people appear under the search box.', 'ค้นหาด้วยวันที่ กลุ่ม หรือแท็กได้ และแสดงคำค้นล่าสุดกับรายชื่อใต้ช่องค้นหา'],
    ['Preview pictures and PDFs without downloading them.', 'ดูตัวอย่างรูปภาพและ PDF ได้โดยไม่ต้องดาวน์โหลด'],
    ['Settings is wider, with its sections in a list on the left.', 'หน้าการตั้งค่ากว้างขึ้น และมีรายการหัวข้ออยู่ด้านซ้าย'],
  ] },
  { version: '0.12.5', date: '2026-12-21', changes: [
    ['In a group, a mail without an answer shows as waiting, however old it is.', 'ในกลุ่ม อีเมลที่ยังไม่มีคำตอบแสดงเป็นรอตอบกลับ ไม่ว่าจะเก่าแค่ไหน'],
  ] },
  { version: '0.12.4', date: '2026-12-21', changes: [
    ['The waiting time counts from the client’s latest mail.', 'เวลารอนับจากอีเมลล่าสุดของลูกค้า'],
    ['Groups look only at who sent the mail.', 'กลุ่มดูเฉพาะผู้ส่งอีเมล'],
  ] },
  { version: '0.12.3', date: '2026-12-21', changes: [
    ['New versions are found within half an hour.', 'พบเวอร์ชันใหม่ภายในครึ่งชั่วโมง'],
  ] },
  { version: '0.12.2', date: '2026-12-21', changes: [
    ['Conversations read newest first, and the reply box opens at the top.', 'บทสนทนาเรียงจากใหม่ไปเก่า และช่องตอบกลับเปิดที่ด้านบน'],
  ] },
  { version: '0.12.1', date: '2026-12-21', changes: [
    ['On a Mac, the app asks for your password less often after an update.', 'บน Mac แอปถามรหัสผ่านน้อยลงหลังอัปเดต'],
  ] },
  { version: '0.12.0', date: '2026-12-21', changes: [
    ['Update the app with one click, and stay signed in.', 'อัปเดตแอปได้ในคลิกเดียว และยังอยู่ในระบบ'],
    ['Groups can show only mail that waits for a reply, or only mail that is answered.', 'กลุ่มแสดงเฉพาะอีเมลที่รอตอบกลับ หรือเฉพาะอีเมลที่ตอบแล้วได้'],
  ] },
];
