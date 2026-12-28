// What clients write about, as short scripts; mails.js gives each to several clients. A turn is [who, text, files]:
//   c the client · t the client says thanks (the end) · a Ann · i:bob Ann to a colleague · b:bob the colleague to Ann · r:bob the colleague to the client
// `us`: only for clients in the United States. {…} is filled in per conversation (contextOf() in mails.js). In Thai, {k} and {ka} are the client's own polite words.
export const ENGLISH = [
  { tags: ['Payroll'], s: ['{month} payroll: {e1} has the wrong overtime', 'Overtime is missing on {e1}’s payslip'], t: [
    ['c', '{e1} worked {n} hours of overtime on the last weekend of {month}, but the payslip shows none. The timesheet was approved on time. Can you see what happened?', ['payslip']],
    ['a', 'I found it. The overtime was approved after the payroll was locked, so it moved to {nextMonth}. I can reopen the {month} payroll for {e1} alone, or pay it next month. Which do you prefer?'],
    ['c', 'Please reopen it. {e1} is counting on that money this month.'],
    ['a', 'Done. The new payslip is in the app and the difference of {amount} is in today’s payment file.'],
    ['t', 'I see it now. That was quick, thank you.']] },
  { tags: ['Payroll', 'Urgent'], s: ['Payment file rejected by the bank', 'Bank says our payment file has an error'], t: [
    ['c', 'Our bank rejected the {month} payment file this morning. They say line {N} has an invalid account number. Pay day is {day}. What do we do?'],
    ['a', 'Line {N} is {e1}. The account number has one digit too few. Please correct it under Employees, Bank details. Then choose Payroll, Payment file, Make again. The amounts do not change.'],
    ['c', 'Corrected and sent again. The bank accepted the file, but it now shows {e1} twice. Is that right?'],
    ['a', 'No, that is the old line. I removed it and made a clean file: please cancel the one at the bank and upload this one. The total is {payroll}.', ['exported']],
    ['t', 'Accepted, and the total matches. Thank you for staying on it.']] },
  { tags: ['Payroll'], s: ['New hire in the middle of {month}', 'Pay for someone who starts mid-month'], t: [
    ['c', '{e1} starts on the 16th. Does the system work out half a month by itself, or do we enter the amount?'],
    ['a', 'It does it by itself, from the start date. It counts calendar days; you can change that to working days under Payroll, Rules. You see the amount in the preview before you confirm.'],
    ['t', 'The preview shows exactly half. Perfect.']] },
  { us: true, tags: ['Payroll', 'Year-end'], s: ['W-2 forms for {year}', 'When are the W-2s ready?'], t: [
    ['c', 'Our people are asking about their W-2 for {year}. When can they download it, and do we have to do anything first?'],
    ['a', 'They can download it from the third week of January. Before that, please check three things: addresses, social security numbers, and the state for anyone who moved. The report “Year-end check” lists what is missing.'],
    ['c', 'The report lists {n} people without an apartment number. Does that stop the form?'],
    ['r:james', 'It does not stop the form, but the post may come back. If they download it in the app, you can leave it.'],
    ['t', 'Good to know. We will tell everyone to use the app.']] },
  { us: true, tags: ['Payroll', 'Year-end'], s: ['1099 for two contractors', 'Contractors at year-end: 1099 or not?'], t: [
    ['c', 'We paid two contractors through the system this year, {total} together. Do you make the 1099 for them too?'],
    ['a', 'Yes, if they are entered as contractors and not as employees. I checked: {e1} is, but {e2} is entered as an employee with no tax. Shall I change that?'],
    ['c', 'Yes please, {e2} was always a contractor.'],
    ['a', 'Changed, from the first payment of the year. Both appear in the 1099 preview now.'],
    ['t', 'Both are there. Thanks!']] },
  { us: true, tags: ['Payroll'], s: ['401(k) contribution stopped', '401(k) deduction missing since {month}'], t: [
    ['c', '{e1} noticed that the 401(k) contribution stopped in {month}. Nobody changed it here. Can you look?'],
    ['i:james', '{company}: the 401(k) of {e1} stopped in {month}. Could it be the yearly limit?'],
    ['b:james', 'Yes, {e1} reached the limit with the bonus. The system stops by itself and starts again in January. Nothing to repair.'],
    ['a', 'Good news: nothing is broken. {e1} reached the yearly limit with the bonus, so the contribution stops by itself. It starts again with the first payroll in January.'],
    ['t', 'That explains it. {e1} is happy, thanks to you both.']] },
  { tags: ['Payroll'], s: ['Correcting a payroll that is already confirmed', 'We confirmed the payroll too early'], t: [
    ['c', 'We confirmed the {month} payroll and then saw that the bonus of {e1} is missing ({amount}). Is it too late?'],
    ['a', 'Not yet: the payment file goes out at 16:00. I opened the payroll again. Add the bonus, confirm once more, and I will watch that the new file goes out.'],
    ['t', 'Added and confirmed. You saved my day.']] },
  { us: true, tags: ['Payroll'], s: ['State tax for a remote employee', 'Employee moved to another state'], t: [
    ['c', '{e1} moved to Oregon last month and works from home now. What do we change so the right state tax is taken?'],
    ['a', 'Change the home address and the work state under Employees, Tax, with the date of the move. You also need an Oregon employer number; James can tell you how to get it.'],
    ['r:james', 'You register online, and the number comes in about a week. Until then the system collects the tax and holds it, so {e1} does not have to pay later.'],
    ['c', 'We have the number now. Where do we enter it?'],
    ['a', 'Company, Tax, State accounts, then Add. Choose Oregon and paste the number. The tax we held goes out with the next filing.']] },
  { tags: ['Bug'], s: ['Report “Working time” stays empty', 'Working time report shows an error'], t: [
    ['c', 'When I open the working time report for {month}, I get an error. Other months are fine. A screenshot is attached.', ['error']],
    ['i:bob', 'Can you look at {ticket}? The working time report of {company} fails for {month} only.'],
    ['b:bob', 'One entry has a clock-out before the clock-in ({e1}, on the 14th). The report should skip it, so I am fixing that. For now, correcting the entry is enough.'],
    ['a', 'One time entry stops the report: {e1}, on the 14th, clocked out before clocking in. If you correct it, the report works at once. We are also changing the report so that such an entry no longer stops it.'],
    ['t', 'Corrected, and the report is back. Thank you!']] },
  { tags: ['Bug'], s: ['Time clock does not send data', 'Clock-ins from the back entrance are missing'], t: [
    ['c', 'The time clock at the back entrance has sent nothing since {day}. The one at the front works. I attached its log.', ['log']],
    ['a', 'Thank you for the log. The clock reaches your network but not our server. Did anything change in your firewall last week? It needs port 443 to clock.eunite.example.'],
    ['c', 'IT put in a new firewall on {day}. They have opened the port now. Do we lose the days in between?'],
    ['a', 'Nothing is lost. The clock keeps 90 days and has just sent {N} entries. Please look at the timesheets before you approve the week.'],
    ['t', 'All there. Our IT says sorry.']] },
  { tags: ['Bug'], s: ['App shows yesterday’s shifts', 'Mobile app does not refresh'], t: [
    ['c', 'Three people say the phone app still shows last week’s shifts. The website is right. What can they do?'],
    ['a', 'Which version of the app do they have? It is at the bottom of the menu. Version 5.2 had this problem, and 5.2.1 repairs it.'],
    ['c', 'Two have 5.2, but {e1} has 5.2.1 and still sees the old week.'],
    ['a', 'Please ask {e1} to sign out and in once. That clears what the old version kept.'],
    ['t', 'That did it for everyone.']] },
  { tags: [], s: ['{e1} cannot sign in', 'Password reset mail does not arrive'], t: [
    ['c', '{e1} asked for a new password three times, and no mail arrives. Nothing in the spam folder either.'],
    ['a', 'The address in the system has a typing error: it ends in “.con”. Correct it under Employees, then the mail arrives within a minute.'],
    ['t', 'Oh dear, you are right. It works now.']] },
  { tags: [], s: ['Two-step sign-in with a new phone', '{e1} has a new phone and is locked out'], t: [
    ['c', '{e1} has a new phone and cannot get past the code at sign-in. How do we reset that?'],
    ['a', 'Open Employees, {e1}, Security, and choose Reset two-step sign-in. At the next sign-in the app shows a new QR code to scan.'],
    ['t', 'Done in a minute, thanks.']] },
  { tags: [], s: ['How do we close a department?', 'Merging two departments'], t: [
    ['c', 'We are merging Sales and Front office next month: {N} people. Do we have to change each person, and what happens to the old reports?'],
    ['a', 'You can move them all at once: Employees, tick the department, Move. Choose the first of next month as the date. Old reports keep the old department names.'],
    ['c', 'And the managers? {e1} should approve for everyone from then on.'],
    ['a', 'Set {e1} as the manager of the new department with the same date. Requests that are already waiting stay with the old manager until they are answered.'],
    ['t', 'Clear. We will do it on the last day of the month.']] },
  { tags: ['Leave'], s: ['Leave balance is negative', '{e1} has minus one day of leave'], t: [
    ['c', '{e1} shows −1 day of annual leave, but should have 0. I attached the list; the line is yellow.', ['leave']],
    ['a', 'A half day in {month} was booked twice: once by {e1} and once by the manager. I removed the second one. The balance is 0 now.'],
    ['t', 'Thank you, that is right.']] },
  { tags: ['Leave'], s: ['Carrying over leave to next year', 'New leave policy from next month'], t: [
    ['c', 'We have a new leave policy: up to 5 unused days move to the next year and expire on 31 March. The draft is attached. Can the system do that?', ['policy']],
    ['a', 'Yes, both parts. I can set it up for you, but I have one question about the draft: does the limit of 5 days also apply to part-time staff?'],
    ['c', 'Good point. For part-time staff it is 3 days.'],
    ['a', 'It is set up in your test account. Please try it with two or three people. When you are happy, I will copy it to the real one.'],
    ['c', 'We tried it with four people. All correct, please copy it.'],
    ['a', 'Copied. Everyone sees the new rule in the app from tomorrow, and gets a reminder in February before days expire.']] },
  { tags: ['Leave'], s: ['Sick leave certificate cannot be uploaded', 'Uploading a doctor’s note'], t: [
    ['c', '{e1} tries to upload a photo of a doctor’s note and gets “File too large”. What is the limit?'],
    ['a', 'It is 10 MB. New phones make larger photos. In the app, Take photo (instead of Choose file) makes a smaller picture by itself.'],
    ['t', 'That works, thanks.']] },
  { tags: ['Leave'], s: ['Public holidays for next year', 'Holiday calendar: add our founding day'], t: [
    ['c', 'Can you add our founding day, the 12th of {nextMonth}, as a paid holiday for everyone except the night shift?'],
    ['a', 'You can add it under Company, Holidays. To leave out the night shift, choose “Only these groups” and tick the others. Shall I do it for you?'],
    ['t', 'I found it, no need. Nice that this can be done per group.']] },
  { tags: ['Billing'], s: ['Question about invoice {invoice}', 'Invoice {invoice}: number of employees'], t: [
    ['c', 'Invoice {invoice} counts {N} employees, but {n} of them left during {month}. Is that right?', ['invoice']],
    ['a', 'We count who is active on the last day of the month. They left, but their last day in the system is on the 1st of {nextMonth}. I will send a credit note for the difference.'],
    ['c', 'Thank you. Should we pay the full amount now, or wait for the credit note?'],
    ['a', 'Please pay the corrected amount: {total}. The credit note is attached to the invoice in your account.'],
    ['t', 'Paid today.']] },
  { tags: ['Billing'], s: ['Purchase order number on our invoices', 'Please add our PO number'], t: [
    ['c', 'Our finance team needs the number PO-{num} on every invoice from now on. Can you add it?'],
    ['a', 'Added. It is on invoice {invoice} too, which I made again. You can change the number yourself under Company, Billing.', ['invoice']],
    ['t', 'Perfect, thank you.']] },
  { tags: ['Billing'], s: ['Quotation for {N} more employees', 'We are growing: price for {N} more people'], t: [
    ['c', 'We are taking over a smaller company next quarter and will have about {N} more employees. Could you send us a quotation?'],
    ['a', 'Congratulations! The quotation is attached. From 200 employees on, the price per person goes down, and I already used the lower price for everyone. It is valid for 30 days.', ['quotation']],
    ['c', 'The board likes it. Can we start with the new people one month later, without a new quotation?'],
    ['a', 'Of course. The price stays the same. Tell me the date when you know it, and I will prepare the import.']] },
  { tags: ['Billing'], s: ['Reminder for an invoice we have paid', 'Payment reminder {invoice}'], t: [
    ['c', 'We received a reminder for {invoice}, but we paid it on the 3rd. Please check.'],
    ['a', 'You did, and I am sorry about the reminder. The payment came without the invoice number, so it was not matched. It is now.'],
    ['t', 'No problem. We will add the number next time.']] },
  { tags: ['Setup'], s: ['Import of our employee list', 'Employee import: 3 lines fail'], t: [
    ['c', 'The import stops with “3 lines have errors”, but does not say which. The file is attached.', ['import']],
    ['a', 'Lines 9, 17 and 31: the start date is text, not a date. In Excel they stand on the left side of the cell. I corrected them; you can import this file.', ['import']],
    ['t', 'All {N} people are in. Thank you!']] },
  { tags: ['Setup'], s: ['Changing the approver for {e1}’s team', 'Who approves when a manager is away?'], t: [
    ['c', '{e1} is on parental leave from next week. Who gets the leave requests of the team, and can we choose?'],
    ['a', 'You can choose. Open {e1}, then Approvals, then Stand-in. Pick a person and the dates. After that everything goes back to {e1} by itself.'],
    ['c', 'Can there be two stand-ins, one for leave and one for timesheets?'],
    ['a', 'Yes. Choose “Different person per type” below the dates.'],
    ['t', 'Found it. Very useful.']] },
  { tags: ['Setup'], s: ['Shift template for the weekend', 'Shift plan: how do we copy a week?'], t: [
    ['c', 'We plan shifts on a board and type them in every week. A photo is attached. Is there a faster way?', ['board']],
    ['a', 'Yes: make this one week in the system, then choose Copy to, and tick the weeks. People who are on leave are left out, and you get a list of the gaps.'],
    ['t', 'This saves me two hours a week!']] },
  { tags: ['Training'], s: ['Training for {n} new managers', 'Can you train our new managers?'], t: [
    ['c', 'We have {n} new managers. Could someone show them approvals and shift plans? About an hour, online.'],
    ['a', 'Gladly. Ploy, who does our training, can do {day} at 10:00 or 14:00. Which is better? The guide is attached, so they can have a look before.', ['guide']],
    ['c', '14:00 is better. Can you record it for those who cannot come?'],
    ['r:ploy', 'You are booked for {day} at 14:00, and I will record it. The link follows in a calendar invitation.'],
    ['t', 'It is in our calendars. Thank you both!']] },
  { tags: ['Training'], s: ['Guide for employees', 'Do you have a short guide for our staff?'], t: [
    ['c', 'Do you have something short that we can give to new employees? Not the full manual.'],
    ['a', 'Here is our quick start guide: four pages, one for each thing people do in their first week. There is a Thai version too.', ['guide']],
    ['t', 'Exactly what I was looking for.']] },
  { tags: ['Feature request'], s: ['Birthday list for managers', 'Idea: remind managers of work anniversaries'], t: [
    ['c', 'Could managers get a reminder of birthdays and work anniversaries in their team? We do this by hand now.'],
    ['a', 'I like it, and you are the fourth to ask. I put it on our list with your name. Until then, the report “Employees by start date” can be sent to managers each month.'],
    ['t', 'The report helps already. Looking forward to the rest.']] },
  { tags: ['Feature request'], s: ['Dark mode for the website', 'Export of the shift plan to a calendar'], t: [
    ['c', 'Two wishes from our team: a dark mode for the website, and the shift plan in the phone’s own calendar. Is either planned?'],
    ['a', 'The calendar is planned for {nextMonth}. Dark mode has no date yet, but I added your vote. I will write to you when the calendar is there.']] },
  { tags: ['Bug', 'API'], s: ['Webhook signature does not match', 'API: signature check fails now and then'], t: [
    ['c', 'Our check of the webhook signature fails for about 1 in 50 calls. The code and one example are attached. Are we doing something wrong?', ['code', 'json']],
    ['i:bob', 'A question for you: their signature check fails sometimes. The code is in the mail from {company}.'],
    ['b:bob', 'They make the JSON again before they check it. That changes numbers like 1.0 and some accents. They need the raw body.'],
    ['a', 'Nearly right: the code makes the JSON again before the check, and that can change it (1.0 becomes 1, for example). Use the raw text of the request as it arrived, and it matches every time.'],
    ['t', 'That was it. No failures since yesterday.']] },
  { tags: ['API'], s: ['API limit for the night export', 'Error 429 from the API'], t: [
    ['c', 'Our export at night gets error 429 after some minutes. How many calls are allowed?'],
    ['a', 'It is 120 calls a minute. You ask for one employee at a time; with ?limit=100 you get a hundred in one call, so the whole export needs {n} calls.'],
    ['t', 'From 40 minutes to 10 seconds. Wow.']] },
  { tags: [], s: ['Employee left: what to do with the data?', 'Deleting the data of former employees'], t: [
    ['c', 'How long do we have to keep the data of people who left, and can the system delete it after that?'],
    ['a', 'Payroll records usually have to be kept for several years; your accountant knows the rule for you. Under Company, Data you can set a period for each kind, and the system deletes the rest after a confirmation.'],
    ['c', 'We set 5 years for payroll and 1 year for the rest. Does {e1}, who left in {month}, get a copy of the payslips?'],
    ['a', '{e1} can sign in and download them for 90 days after the last day. After that, you can send them from the employee’s page.']] },
  { tags: ['Payroll'], s: ['Expense receipts for {month}', 'Travel costs in the payroll'], t: [
    ['c', 'Three people had travel costs in {month}. The receipts are attached. Can we pay them with the salary, without tax?', ['receipts']],
    ['a', 'Yes. Add them under Payroll, Extra payments, with the type “Expenses”: no tax is taken. Each person can also send receipts in the app next time.'],
    ['t', 'Added. We will use the app from now on.']] },
];

export const THAI = [
  { tags: ['Payroll'], s: ['เงินเดือน{month}ของ{e1}ไม่ถูกต้อง', 'ค่าล่วงเวลาเดือน{month}ไม่ขึ้นในสลิป'], t: [
    ['c', 'คุณ{e1}ทำล่วงเวลา {n} ชั่วโมงช่วงปลายเดือน{month} แต่ในสลิปเงินเดือนไม่มียอดนี้{k} หัวหน้าอนุมัติแล้วด้วย รบกวนช่วยตรวจสอบให้หน่อย{k}', ['payslip']],
    ['a', 'ตรวจสอบแล้วค่ะ รายการนี้อนุมัติหลังจากปิดรอบเงินเดือน ระบบจึงยกไปเดือน{nextMonth} ถ้าต้องการจ่ายในรอบนี้ แอนเปิดรอบให้เฉพาะคุณ{e1}ได้ค่ะ ต้องการแบบไหนคะ'],
    ['c', 'ขอจ่ายในรอบนี้เลย{k} พนักงานรอใช้เงิน'],
    ['a', 'เรียบร้อยแล้วค่ะ สลิปใหม่อยู่ในแอปแล้ว ส่วนต่าง {amount} บาท รวมอยู่ในไฟล์ธนาคารของวันนี้ค่ะ'],
    ['t', 'เห็นแล้ว{k} รวดเร็วมาก ขอบคุณ{k}']] },
  { tags: ['Payroll', 'Urgent'], s: ['ด่วน ไฟล์โอนเงินเดือนธนาคารไม่รับ', 'ธนาคารแจ้งว่าไฟล์เงินเดือนผิดรูปแบบ'], t: [
    ['c', 'ธนาคารไม่รับไฟล์โอนเงินเดือน{month} แจ้งว่าเลขบัญชีบรรทัดที่ {N} ไม่ถูกต้อง เงินเดือนออก{day}นี้แล้ว{k} ด่วนมาก{k}'],
    ['a', 'บรรทัดที่ {N} คือคุณ{e1}ค่ะ เลขบัญชีขาดไป 1 หลัก แก้ได้ที่เมนูพนักงาน หัวข้อบัญชีธนาคาร แล้วกดสร้างไฟล์ใหม่ ยอดเงินไม่เปลี่ยนค่ะ'],
    ['c', 'แก้แล้ว{k} แต่ไฟล์ใหม่มีชื่อคุณ{e1}สองบรรทัด ส่งให้ธนาคารได้เลยไหม{ka}'],
    ['a', 'ยังไม่ต้องส่งนะคะ บรรทัดหนึ่งเป็นรายการเก่า แอนลบออกและสร้างไฟล์ให้ใหม่แล้ว ใช้ไฟล์ที่แนบมานี้ได้เลยค่ะ', ['exported']],
    ['t', 'ธนาคารรับไฟล์แล้ว{k} ขอบคุณมาก{k}']] },
  { tags: ['Year-end', 'Payroll'], s: ['ขอไฟล์ 50 ทวิ ปี {year}', 'หนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ) ปี {year}'], t: [
    ['c', 'พนักงานเริ่มถามหา 50 ทวิ ของปี {year} แล้ว{k} จะดาวน์โหลดได้เมื่อไร และต้องเตรียมอะไรก่อนไหม{ka}'],
    ['a', 'ดาวน์โหลดได้หลังปิดรอบเงินเดือนธันวาคมค่ะ ก่อนหน้านั้นรบกวนตรวจเลขบัตรประชาชนและที่อยู่ของพนักงาน รายงาน “ตรวจสอบสิ้นปี” จะบอกว่าใครข้อมูลไม่ครบค่ะ'],
    ['c', 'ในรายงานมี {n} คนที่ไม่มีรหัสไปรษณีย์ ออกเอกสารได้ไหม{ka}'],
    ['a', 'ออกได้ค่ะ แต่แนะนำให้เติมให้ครบ เพราะใช้ข้อมูลชุดเดียวกันยื่น ภ.ง.ด.1ก ด้วยค่ะ'],
    ['t', 'เข้าใจแล้ว{k} จะให้พนักงานแก้ในแอปเอง']] },
  { tags: ['Year-end'], s: ['ยื่น ภ.ง.ด.1ก จากระบบได้ไหม', 'ไฟล์ ภ.ง.ด.1ก ยื่นไม่ผ่าน'], t: [
    ['c', 'ไฟล์ ภ.ง.ด.1ก ที่ออกจากระบบอัปโหลดไม่ผ่าน ระบบแจ้งว่าคำนำหน้าชื่อของ{n}คนไม่ถูกต้อง{k}'],
    ['a', 'คำนำหน้าต้องเป็นคำเต็ม เช่น “นางสาว” ไม่ใช่ “น.ส.” ค่ะ แอนแก้ให้ทั้ง {n} คนแล้ว สร้างไฟล์ใหม่แล้วอัปโหลดอีกครั้งได้เลยค่ะ'],
    ['t', 'ผ่านแล้ว{k} ขอบคุณ{k}']] },
  { tags: ['Payroll'], s: ['ประกันสังคมของพนักงานใหม่', 'แจ้งเข้าประกันสังคมพนักงาน {n} คน'], t: [
    ['c', 'เดือน{month}มีพนักงานใหม่ {n} คน ระบบออกแบบฟอร์มแจ้งเข้าประกันสังคมให้ได้ไหม{ka}'],
    ['a', 'ได้ค่ะ ไปที่เมนูเงินเดือน หัวข้อประกันสังคม แล้วเลือก สปส. 1-03 ระบบจะรวมพนักงานที่เริ่มงานในเดือนนั้นให้เองค่ะ'],
    ['t', 'เจอแล้ว{k} สะดวกมาก']] },
  { tags: ['Payroll'], s: ['กองทุนสำรองเลี้ยงชีพ เปลี่ยนอัตราสะสม', 'เปลี่ยนอัตรากองทุนสำรองเลี้ยงชีพของ{e1}'], t: [
    ['c', 'คุณ{e1}ขอเปลี่ยนเงินสะสมกองทุนจาก 3% เป็น 5% ตั้งแต่เดือน{nextMonth} ต้องแก้ตรงไหน{ka}'],
    ['a', 'ไปที่เมนูพนักงาน เลือกคุณ{e1} หัวข้อกองทุน ใส่ 5% และวันที่มีผลเป็นวันที่ 1 {nextMonth} ค่ะ ส่วนของบริษัทจะไม่เปลี่ยนค่ะ'],
    ['c', 'ถ้ามีหลายคนพร้อมกัน นำเข้าจาก Excel ได้ไหม{ka}'],
    ['a', 'ได้ค่ะ กดนำเข้า แล้วเลือก “อัตรากองทุน” ในไฟล์ใส่แค่รหัสพนักงาน อัตรา และวันที่มีผลค่ะ'],
    ['t', 'ลองแล้วใช้ได้{k} ขอบคุณ{k}']] },
  { tags: [], s: ['ขอหนังสือรับรองเงินเดือน', 'แก้แบบหนังสือรับรองเงินเดือน'], t: [
    ['c', 'ต้องการเพิ่มบรรทัด “ค่าตำแหน่ง” ในหนังสือรับรองเงินเดือน แนบตัวอย่างมาให้แล้ว{k}', ['letter']],
    ['a', 'เพิ่มให้แล้วค่ะ ลองออกหนังสือของคุณ{e1}ดูได้เลย ถ้าต้องการแก้ข้อความอื่น แก้เองได้ที่เมนูบริษัท หัวข้อแบบเอกสารค่ะ'],
    ['t', 'ตรงตามที่ต้องการเลย{k}']] },
  { tags: ['Bug'], s: ['รายงานเวลาทำงานเปิดไม่ได้', 'กดรายงานแล้วขึ้นข้อผิดพลาด'], t: [
    ['c', 'เปิดรายงานเวลาทำงานเดือน{month}แล้วขึ้นข้อผิดพลาดตามภาพ{k} เดือนอื่นเปิดได้ปกติ', ['error']],
    ['i:bob', 'Can you look at {ticket}? The working time report of {company} fails for one month only.'],
    ['b:bob', 'One entry has a clock-out before the clock-in. Correcting it is enough for now; I am fixing the report.'],
    ['a', 'มีรายการหนึ่งที่เวลาออกก่อนเวลาเข้า คือคุณ{e1} วันที่ 14 ค่ะ แก้รายการนั้นแล้วรายงานจะเปิดได้ทันที ทีมกำลังแก้ระบบไม่ให้เกิดซ้ำค่ะ'],
    ['t', 'เปิดได้แล้ว{k} ขอบคุณ{k}']] },
  { tags: ['Bug'], s: ['เครื่องสแกนนิ้วไม่ส่งข้อมูล', 'ข้อมูลเข้างานหายตั้งแต่{day}'], t: [
    ['c', 'เครื่องสแกนที่ประตูหลังไม่ส่งข้อมูลตั้งแต่{day}{k} เครื่องด้านหน้าปกติดี แนบ log มาให้{k}', ['log']],
    ['a', 'ขอบคุณสำหรับ log ค่ะ เครื่องต่อเน็ตได้แต่ติดต่อเซิร์ฟเวอร์ไม่ได้ ช่วงนี้มีการเปลี่ยนไฟร์วอลล์ไหมคะ ต้องเปิดพอร์ต 443 ไปที่ clock.eunite.example ค่ะ'],
    ['c', 'ฝ่ายไอทีเพิ่งเปลี่ยนไฟร์วอลล์จริง ๆ {k} เปิดพอร์ตให้แล้ว ข้อมูลช่วงที่หายจะกลับมาไหม{ka}'],
    ['a', 'กลับมาครบค่ะ เครื่องเก็บข้อมูลไว้ 90 วัน เพิ่งส่งเข้ามา {N} รายการ รบกวนตรวจก่อนอนุมัติเวลาทำงานนะคะ'],
    ['t', 'ครบแล้ว{k} ขอบคุณมาก{k}']] },
  { tags: [], s: ['ลืมรหัสผ่าน ไม่ได้รับอีเมล', '{e1}เข้าแอปไม่ได้'], t: [
    ['c', 'คุณ{e1}กดลืมรหัสผ่านแล้วแต่ไม่ได้รับอีเมล{k} ดูในอีเมลขยะแล้วก็ไม่มี'],
    ['a', 'อีเมลในระบบพิมพ์ผิดค่ะ ลงท้ายด้วย “.con” แก้ที่เมนูพนักงานแล้วกดส่งใหม่ จะได้รับภายใน 1 นาทีค่ะ'],
    ['t', 'ได้แล้ว{k} พิมพ์ผิดเองจริง ๆ']] },
  { tags: ['Leave'], s: ['ยอดวันลาของ{e1}ติดลบ', 'วันลาพักร้อนไม่ตรง'], t: [
    ['c', 'วันลาพักร้อนของคุณ{e1}ขึ้นเป็น −1 ที่ถูกต้องคือ 0 {k} ทำสีเหลืองไว้ในไฟล์แล้ว', ['leave']],
    ['a', 'มีลาครึ่งวันบันทึกซ้ำสองรายการค่ะ แอนลบรายการที่ซ้ำแล้ว ยอดเป็น 0 เรียบร้อยค่ะ'],
    ['t', 'ถูกต้องแล้ว{k} ขอบคุณ{k}']] },
  { tags: ['Leave'], s: ['ตั้งค่าวันหยุดประเพณีปีหน้า', 'เพิ่มวันหยุดชดเชยเดือน{nextMonth}'], t: [
    ['c', 'ต้องการเพิ่มวันหยุดชดเชยในเดือน{nextMonth} ให้ทุกคนยกเว้นกะกลางคืน ทำได้ไหม{ka}'],
    ['a', 'ได้ค่ะ ไปที่เมนูบริษัท หัวข้อวันหยุด กดเพิ่ม แล้วเลือก “เฉพาะกลุ่ม” ติ๊กทุกกลุ่มยกเว้นกะกลางคืนค่ะ ให้แอนตั้งให้ไหมคะ'],
    ['c', 'รบกวนตั้งให้ด้วย{k} วันที่ 12 {nextMonth}'],
    ['a', 'ตั้งให้แล้วค่ะ พนักงานจะเห็นในปฏิทินของแอปตั้งแต่วันนี้ค่ะ']] },
  { tags: ['Billing'], s: ['ขอใบเสนอราคาเพิ่ม {N} ผู้ใช้', 'ขอใบเสนอราคาสำหรับสาขาใหม่'], t: [
    ['c', 'บริษัทกำลังเปิดสาขาใหม่ มีพนักงานเพิ่มประมาณ {N} คน ขอใบเสนอราคาด้วย{k}'],
    ['a', 'ยินดีด้วยค่ะ แนบใบเสนอราคามาให้แล้ว ราคานี้ใช้ได้ 30 วันค่ะ', ['quotation']],
    ['c', 'ได้รับแล้ว{k} ถ้าเริ่มใช้ช้ากว่ากำหนด 1 เดือน ราคายังเท่าเดิมไหม{ka}'],
    ['a', 'ราคาเดิมค่ะ แจ้งวันเริ่มใช้มาได้เลย แอนจะเตรียมนำเข้าข้อมูลให้ค่ะ']] },
  { tags: ['Billing'], s: ['ขอแก้ไขใบแจ้งหนี้ {invoice}', 'ที่อยู่ในใบแจ้งหนี้ {invoice} ไม่ถูกต้อง'], t: [
    ['c', 'ใบแจ้งหนี้ {invoice} ยังเป็นที่อยู่เดิม{k} รบกวนแก้เป็นที่อยู่ใหม่ตามที่แจ้งไว้เดือนก่อน', ['invoice']],
    ['a', 'ขออภัยด้วยค่ะ แก้ให้แล้วตามไฟล์แนบ ใบต่อไปจะเป็นที่อยู่ใหม่ทั้งหมดค่ะ', ['invoice']],
    ['t', 'ได้รับแล้ว{k} ขอบคุณ{k}']] },
  { tags: ['Billing'], s: ['แจ้งชำระเงิน {invoice}', 'ส่งหลักฐานหัก ณ ที่จ่ายของ {invoice}'], t: [
    ['c', 'โอนชำระ {invoice} แล้ววันนี้{k} ยอด {total} บาท หลังหักภาษี ณ ที่จ่าย 3% รบกวนส่งใบเสร็จด้วย{k}'],
    ['a', 'ได้รับยอดแล้วค่ะ ใบเสร็จอยู่ในเมนูบริษัท หัวข้อการชำระเงินค่ะ'],
    ['t', 'ดาวน์โหลดแล้ว ขอบคุณ{k}']] },
  { tags: ['Setup'], s: ['นำเข้ารายชื่อพนักงานไม่ผ่าน 3 บรรทัด', 'นำเข้าข้อมูลพนักงานจาก Excel'], t: [
    ['c', 'นำเข้าไฟล์พนักงานแล้วแจ้งว่ามี 3 บรรทัดไม่ถูกต้อง แต่ไม่บอกว่าบรรทัดไหน{k} แนบไฟล์มาให้แล้ว', ['import']],
    ['a', 'บรรทัดที่ 9, 17 และ 31 ค่ะ วันเริ่มงานเป็นข้อความ ไม่ใช่วันที่ แอนแก้ให้แล้ว ใช้ไฟล์นี้นำเข้าได้เลยค่ะ', ['import']],
    ['t', 'เข้าครบ {N} คนแล้ว{k} ขอบคุณ{k}']] },
  { tags: ['Setup'], s: ['เปลี่ยนผู้อนุมัติของแผนก', 'ผู้อนุมัติลาคลอด ใครอนุมัติแทน'], t: [
    ['c', 'คุณ{e1}จะลาคลอดตั้งแต่สัปดาห์หน้า{k} ต้องตั้งใครอนุมัติแทนอย่างไร{ka}'],
    ['a', 'เปิดหน้าคุณ{e1} หัวข้อการอนุมัติ เลือก “ผู้อนุมัติแทน” ใส่ชื่อและช่วงวันที่ค่ะ เมื่อครบกำหนดจะกลับไปที่คุณ{e1}เองค่ะ'],
    ['t', 'ตั้งเรียบร้อยแล้ว{k}']] },
  { tags: ['Training'], s: ['ขอนัดอบรมหัวหน้างาน {n} คน', 'อบรมการจัดกะให้หัวหน้างานใหม่'], t: [
    ['c', 'มีหัวหน้างานใหม่ {n} คน ต้องการให้ช่วยอบรมเรื่องการอนุมัติและจัดกะ ออนไลน์ประมาณ 1 ชั่วโมง{k}'],
    ['a', 'ยินดีค่ะ คุณพลอยว่าง{day} เวลา 10:00 หรือ 14:00 สะดวกช่วงไหนคะ แนบคู่มือมาให้ดูก่อนได้ค่ะ', ['guide']],
    ['c', 'ขอเป็น 14:00 {k} บันทึกวิดีโอให้ด้วยได้ไหม{ka}'],
    ['r:ploy', 'จองให้แล้วค่ะ {day} เวลา 14:00 และจะบันทึกวิดีโอให้ค่ะ เดี๋ยวส่งลิงก์ให้ทางปฏิทินนะคะ'],
    ['t', 'ได้รับลิงก์แล้ว{k} ขอบคุณคุณแอนและคุณพลอยมาก{k}']] },
  { tags: ['Feature request'], s: ['อยากให้แจ้งเตือนผ่าน LINE', 'ขอให้มีการแจ้งเตือนวันครบทดลองงาน'], t: [
    ['c', 'อยากให้ระบบเตือนหัวหน้าก่อนพนักงานครบทดลองงาน 119 วัน{k} ตอนนี้ต้องดูเองใน Excel'],
    ['a', 'ขอบคุณสำหรับข้อเสนอค่ะ แอนส่งให้ทีมพัฒนาแล้ว ระหว่างนี้ตั้งให้ส่งรายงาน “ใกล้ครบทดลองงาน” ทุกวันจันทร์ได้ค่ะ'],
    ['t', 'ใช้รายงานไปก่อนได้{k} ขอบคุณ{k}']] },
  { tags: ['Payroll'], s: ['โบนัสปลายปี คำนวณภาษีอย่างไร', 'จ่ายโบนัสแยกจากเงินเดือนได้ไหม'], t: [
    ['c', 'จะจ่ายโบนัส {N} คน แยกจากรอบเงินเดือนปกติ ภาษีจะคำนวณให้เองไหม{ka}'],
    ['a', 'คำนวณให้ค่ะ สร้างรอบใหม่แล้วเลือกประเภท “โบนัส” ระบบจะเฉลี่ยภาษีทั้งปีให้ และดูตัวอย่างก่อนยืนยันได้ค่ะ'],
    ['c', 'ถ้าพนักงานลาออกหลังรับโบนัส ภาษีจะคืนอย่างไร{ka}'],
    ['a', 'ระบบจะคำนวณใหม่ในเงินเดือนงวดสุดท้ายค่ะ ถ้าหักไว้เกิน จะคืนในงวดนั้นเลยค่ะ']] },
];
