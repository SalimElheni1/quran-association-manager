# Full review of release 1.5.0 (December 2026)

A review of the whole app at `release-1.5.0` (`de9c416`): main process, database, money, people,
imports and exports, and the screens.

**Status on 25 December 2026:** 32 of the 34 numbered findings are fixed and merged into
`release-1.5.0`, each with its tests; see [The fixes](#the-fixes). The association decided to leave 19
and 34 as they are, and answered the questions that came up; see [The decisions](#the-decisions). The
low findings are open, except where they say otherwise. The findings describe the app as it was
reviewed, line numbers included.

A numbered finding is listed only after it was reproduced, against a real, migrated SQLite database
through the IPC handlers the app registers, or in the running app. What is known only from reading
the code has its own section. The earlier reviews (`review-2026-10.md`, `review-2026-12.md`,
`review-2026-12-structure.md`) and their open items are not repeated.

## Summary

- **The money logic holds up.** Random school years, six years of data for 1,000 students, the
  real-world scenario and the report files read back by hand show no error in payments, credits,
  refunds, voids, account balances or report totals. What goes wrong with money is around it: fees
  that are not billed again after a late change (6, 7, 18), receipts cut by the printer (11), rows
  imported twice (33).
- **Backups are the weak point.** A database that ever ran a version from 1.0.1-beta to 1.1.0 makes
  backups that can't be restored (1). A protection key made of digits only does not work (2). A
  failed backup counts as a backup (4), and a restore that stops half-way leaves an app that can't
  start (3).
- **The Excel import is the least reliable feature** (13, 14, 15, 24, 25, 31, 33).
- **The security layer was found sound**: sessions, roles, the IPC guard, passwords, navigation.

There are 34 numbered findings: 2 critical, 13 high and 19 medium. They are in the order in which
fixing them is suggested. Findings 19, 22, 26 and 34 needed a decision from the association first.

### What a branch can do until it has the fixes

- **Finding 1.** Restore a recent backup on another computer that holds no data to keep. If the
  answer is «هذه النسخة الاحتياطية من إصدار أحدث من البرنامج», the branch is affected. Keep the
  backups: a fixed version opens the ones already made.
- **Finding 2.** Choose a protection key that contains a word, not only digits, then make a new
  backup. The sign of the bug: the window that asks for the key comes back at every login.
- **Finding 34.** If the branch used the app before October 2025, look at its income and expenses of
  September 2025. If they are empty, that money is still in the database, but hidden.

## What was checked

| Check | Result |
|---|---|
| `npm run lint`, `vite build` | clean |
| Jest, before this review | main process 1,103 tests, renderer 281: all pass |
| `npm run test:db`, before this review | 365 tests pass |
| Playwright, before this review | 134 tests pass |
| Real-world scenario (`QBM_REALWORLD=1`) | 5 tests pass: 128 students, September to January, a year rollover, a backup restored on a fresh install |
| Random school years (840 days each, about 750 operations, every total checked after each one) | 21 different runs, no money error |
| The same simulation with 8 bugs put into a copy of the app on purpose | all 8 caught |
| 1,000 students, 6 years, 72,000 payments (40.7 MB) | billing 158 ms, fees list 127 ms, a year of transactions 30 ms, a payment 11 ms, backup 6.9 s, restore 18 s |
| Databases of 11 older releases, upgraded directly or step by step, backed up and restored | every row is kept; findings 1, 34 and L1 |
| Cash ledger, financial summary, inventory files, Word report, read back | every figure matches a hand calculation |

For the review, the simulation changed fees and classes before the 25th of a month only, because of
findings 6 and 7. With the fixes it does so on any day.

The review ran on Linux. Not checked: the Windows installer and its updates, the Windows key store, a
real printer (receipts were printed to PDF), and files held open by Excel on Windows.

## Critical

**1. Backups of the oldest databases can't be restored.** Versions 1.0.1-beta to 1.1.0 shipped
migrations 011 to 024 under numbers that were shifted by one on 2025-10-11. A database that ever ran
one of them keeps the old names in its `migrations` table. Since 1.4.2 every backup lists those
names, and `readBackupMigrations` (`src/main/backupRestore/backupPackage.js:154`) refuses a name it
does not know: «هذه النسخة الاحتياطية من إصدار أحدث من البرنامج».

- Reproduced with databases built from the real schema and migrations of v1.0.3-beta, 1.0.3-beta
  and v1.1.0, upgraded directly or through later releases. They open in 1.5.0 with every row, the
  backup reports success, and the restore refuses it.
- Manual, scheduled and pre-restore safety backups are all affected.
- The README says one branch has used the app daily since August 2025, so it very likely ran one of
  these versions.
- Databases first installed with v1.1.3-beta or a later release restore correctly.
- Fix: list only the migrations the app has today (`backupManager.js:163`), and accept the 14 old
  names when reading. The second part also opens the backups already made. The names are in
  `src/main/backupRestore/renumberedMigrations.js`.

**2. A backup protection key made of digits only does not work.** Saving `22123456` reports success,
but every setting that looks like a number is read back as a Number
(`src/main/services/settingsStore.js:43`), and the code that uses the key expects text.

- The settings then say that no key is set, and the window asking for one returns at every login.
- A manual backup reports success but is encrypted with this computer's own key, so another computer
  can't restore it with the protection key.
- Every scheduled backup fails: «The "key" argument must be of type string».
- Fix: keep a setting as text when its default is text.

## High

**3. A restore that stops half-way leaves an app that can't start.** Simulated: the disk fills up
while the new database is being built. The message says «بقيت البيانات السابقة كما هي», but the next
start fails with «file is not a database». The data is still there: `initializeDatabase`
(`src/db/db.js:531`) forgets the connection without closing it, and `putPreviousDatabaseBack`
(`src/main/backupRestore/databaseFiles.js:69`) leaves the new database's `-wal` beside the old one.
Fix: close the connection, and remove `-wal` and `-shm` before putting the old file back.

**4. A failed backup counts as a backup.** A failure is stored with the time of the attempt
(`backupManager.js:292`), and neither the scheduler nor the reminder looks at `success`. A weekly
backup that fails once is not tried again for 7 days, a monthly one for 30. In 60 days of failing
daily backups the reminder never appeared. Fix: store and use the time of the last success.

**5. Enter on «إلغاء» starts the restore.** In the restore's password window, with the password typed
and the focus on «إلغاء», Enter replaces the database and restarts the app.
`PasswordPromptModal.jsx:30` listens for Enter on the whole window. Fix: a real form with a submit
button.

**6. A change made after next month was billed leaves next month wrong.** Next month is billed from
the 25th (`charge_generation_day`). On 27 October:

- a 50% discount: October becomes 20, November stays 40;
- a student moved from a special class (90) to the standard fee (40): November stays 90;
- a student moved to an age group that pays yearly: the year's 300 is billed and November's 40 stays.

The start-up in November does not correct it. Fix: pass `rebillLaterMonths` from `students:update`
and `students:restore` (`studentHandlers.js:526`, `:590`), `classes:updateEnrollments`
(`classHandlers.js:278`) and the fee group choice (`chargeSync.js:617`).

**7. Editing or deleting a class never updates charges.** A special class changed from 90 to 60 on
27 October keeps November at 90, and deleting the class keeps its charges. A class moved to a yearly
age group on 5 October keeps October's unpaid 40, and the next start-up adds the year's 300 on top.
Fix: bill the class's students again in `classes:update`, `classes:delete` and `classes:restore`.

**8. Correcting an old attendance day deletes other students' records.** The page lists only students
still active and enrolled, but `attendance:save` deletes the whole day first
(`attendanceHandlers.js:83`). In a class of four where one has since left, one moved class and one was
deleted, correcting the fourth leaves one record out of four. Fix: delete only the records of the
students the page lists.

**9. Editing an imported class can blank the whole app.** The import keeps a schedule it can't read
(«السبت من 8 إلى 10») as plain text (`classRow.js:157`). «تعديل» on that class throws in
`ClassFormModal.jsx:103`, nothing catches it, and the window stays empty until a restart. Fix: refuse
such a schedule at import, read it safely in the form, and add an error boundary around the pages.

**10. Unticking every role of a user makes them Administrator**, without a word
(`UserFormModal.jsx:94`). Fix: refuse to save without a role.

**11. Printed receipts are cut.** The receipt is printed inside its window, so it starts in the middle
of the page and is limited to one page. On A4 the stamp box of the shortest receipt is cut in half;
with a long description, or on A5, the signature and the stamp are missing. Fix: in
`VoucherPrintModal.css`, hide everything else with `display: none` and give the window a normal
position when printing.

**12. Saving an age group also saves the other settings.** Its window sits inside the settings form,
and its submit reaches that form. A half-typed yearly fee of 9 was stored, and billed to every
student, by saving an age group. Fix: `e.stopPropagation()` in `AgeGroupsTab.jsx:134`.

**13. A real Excel date is refused by the import** of students, teachers, classes, inventory,
attendance and users: «SQLite3 can only bind numbers, strings, bigints, buffers, and null». Typing a
date in Excel makes such a cell. A formula, or a cell with partly formatted text, refuses its row too.
Only «العمليات المالية» reads cells correctly. Fix: read every sheet with `utils/importValues.js`.

**14. A phone or identity number typed as a number is stored as `22123456.0`** (students, teachers,
users). Saving such a student again is then refused, even without a change: «رقم الهاتف يجب أن يتكون من
8 أرقام». Same fix as 13.

**15. Inventory quantities typed as text are glued together.** 10 in stock plus `'5'` makes 105
(`inventoryRow.js:48`). Same fix as 13.

## Medium

**16. No scheduled backup when the folder is missing at start.** With a USB stick plugged in after the
app was opened, the scheduler never starts (`backupManager.js:394`) and nobody is told. Fix: check the
folder at each run, not at start.

**17. A backup is written straight over the file it replaces.** When the disk fills up meanwhile, a
good 7,191-byte backup becomes a broken 100-byte one (`backupManager.js:267`). Fix: write to a
temporary file, then rename it.

**18. A student who leaves still owes the month billed ahead.** Set inactive on 27 October, the
student keeps November's 40. A student who becomes exempt shows 80 owed on the details and 0 in the
fees list. Fix: remove the unpaid months billed ahead (`chargeSync.js:366`).

**19. A fee receipt can't have the number of an expense voucher** _(decided: stays)_. With expense voucher
101 recorded, a fee payment with receipt 101 is refused, while a donation with receipt 101 is accepted
(`feePayments.js:65`). The user guide says that a number is used once across fees, income and
expenses; the database allows it once per type. The code and the guide should agree on one rule.

**20. A user name accepted by the setup can block the profile.** The first-run setup accepts
`admin_1`; the profile then refuses every save, in English. Fix: use the setup's rule in
`validationSchemas.js:155`.

**21. Refunded payments are exported like normal ones.** A fees export of 40 and a refunded 600 adds
up to 640 (`exportData.js:334`). Fix: leave refunded payments out, or mark them.

**22. Cancelling an in-kind donation leaves its items in stock** _(decided: fixed)_, and the message does not
say so. Either take them out, or tell the user to correct the stock.

**23. A refund can't be edited at all**, not even its description, although the refusal says that the
description can be: `voucher_number` is required and a refund has none
(`validationSchemas.js:277`).

**24. Words the import does not know are stored as typed, or refused in English.**

- Stored: gender «ولد», status «نشط » with a space, civil status «متزوجة» (from the app's own
  template), capacity «عشرون», class status «مفتوح».
- Refused with a database message: fee category «معفى», attendance «متأخر», and for users «متطوع»,
  «نشط» and «عزباء».
- Dates typed as `05/10/2026` are stored as they are. In attendance they count as a success and show
  as 10/05/2026.
- Fix: accept a list of known words and dates per column, and refuse the rest in Arabic with the
  accepted values.

**25. «إنشاء قالب Excel» always fails on the attendance page**: no template sheet has that name
(`export/excelTemplate.js:30`).

**26. Guardian, emergency contact, health and school can't be exported from any screen** _(decided:
fixed)_.
The students page still hands these columns to the export window (`StudentsPage.jsx:235`), which
stopped using them with the age groups of November 2025 (`e356876`). Bring them back, or remove them.

**27. After eight hours the session ends without the app saying so.** Pages stay open with empty
lists, some saying «لا يوجد طلاب مسجلون حالياً» as if the data were gone. The user has to press «خروج»
and log in again. Fix: send the existing `force-logout` event when there is no session
(`ipcSecurity.js:315`).

**28. An emptied fee can't be saved.** The answer is «"annual_fee" must be a number» and nothing is
stored. The billing-day box shows 25 again when it is emptied, and saving fails too
(`FeesTab.jsx:105`). Fix: treat an empty box as 0, and as 25 for the day.

**29. Students ticked for one class are still ticked for the next.** Ticks made in the enrolment
window and then cancelled come back for the next class opened. Fix: clear them when
`EnrollmentModal.jsx` opens.

**30. Searches miss names written differently.** «احمد» does not find «أحمد بن علي», nor «فاطمه»
«فاطمة», nor «هدي» «هدى», nor «محمد» «مُحمّد». A space before or after the name finds nothing, `%` and
`_` list everybody, and the transactions search ignores the number shown in its list. Fix: compare
names in one normal form.

**31. Imported students have no charges until the next start-up.** Fix: bill them at the end of
`studentRow.js`.

**32. Two Excel reports lose their layout.** In «التقرير المالي» and «سجل الجرد» the bold, centred and
wrapped cells are reset at the end (`financialExportService.js:321`, `:472`). The line listing the
incomes is cut on the page after about 4 of 7. Fix: keep what a cell already has.

**33. Importing a corrected row a second time counts it twice.** «المخزون» and «العمليات المالية» have
a number column in the template, but the import ignores it: 100 dinars become 200, 10 items become 20,
the corrections are lost, and the wizard reports success. Fix: correct the record that has that
number, as the students sheet does.

**34. Money recorded with versions 1.0.x is no longer shown anywhere** _(decided: stays)_. Up to 1.0.3-beta,
payments, donations, expenses and salaries went into four tables that 1.1.0 stopped using in October
2025. The code that would copy them into `transactions` (`migrateToUnifiedTransactions`, in v1.1.0
only) was never called.

- Reproduced with databases of 1.0.0-beta and 1.0.3-beta, upgraded directly or step by step. The rows
  are still there, and backups keep them, but the financial summary, the transactions and the
  student's payments of September 2025 are empty.
- Before copying them, ask the branch whether it typed those weeks in again: they would count twice.

## Low

Reproduced, but rare or with little effect.

**Backups**

- L1. A database born with v1.0.0-beta and upgraded straight to 1.1.0 or later keeps the old layout of
  the unused `salaries` table. If that table has a row, the backup can't be restored; the previous
  data is put back.
- L2. A backup made while the computer's clock was ahead stops weekly and monthly backups, and the
  reminder, until that date.
- L3. A restore bills the current month even when automatic billing is switched off. When only special
  classes have a fee, it bills nothing; the next start-up does.

**Fees and transactions**

- L4. A 100% discount creates an unpaid charge of 0 dinars every month. _Fixed with the discount on the
  yearly fee._
- L5. A fee of 12.345 shows as 12.35, and paying 12.350 leaves a credit of 0.005.
- L6. A refund of 600 is not marked as needing two signatures, while the payment is.
- L7. Years such as 0202 and 2062 are accepted in transaction dates, and 0012 in birth dates. Such a
  transaction is missing from the reports of its real period.
- L8. A student without any charge counts as «مدفوع».
- L9. The form refuses a 12% discount, because the box moves in steps of 5.
- L10. The payment history shows `CASH`, `CHECK` and `TRANSFER`; the receipt of a cheque has no cheque
  number.
- L11. Enter in the read-only year box of «توليد رسوم الطلاب» reloads the window and logs the user out.

**Reports and exports**

- L12. The cash ledger always prints «الرصيد البنكي» 0.000 (`cashLedgerExport.js:173`) and counts
  transfers and cheques as «السيولة». No screen adds a bank account, so this is also a decision for
  the association.
- L13. The ledger of a year, or of a chosen period, is titled and named after its first month.
  Receipts `1/2026` and `2/2026` of one day print as «من عدد :001 إلى عدد 002».
- L14. In the Word report the columns of the expenses table run from left to right.
- L15. A user with two roles appears twice in the users export.
- L16. English in exported files: roles, the class status `completed`, and the titles "Classes
  Report", "Inventory Report", "Student-fees Report", "Income Report" and "Expenses Report".
- L17. Cancelling an export shows a red error in English («Export canceled by user.»); an empty export
  says «No data available for the selected criteria.».

**Import**

- L18. A second student with the same name but another birth date is refused. A teacher without an
  identity number, or a class, is added again at each import.
- L19. The name of a deleted student is refused as «موجود بالفعل» without saying that the student is
  deleted. Correcting a deleted student by number reports success, but the student stays hidden.
- L20. Inventory cells «عشرة», «12,500», −4 and 2.5 are stored as typed. _Fixed with 13 to 15, except a
  negative unit value, which is still accepted._
- L21. `.xls` files are offered but always fail. Errors name the row in English («Row 3»). The wizard
  says «تم الاستيراد بنجاح» in green when every row failed.
- L22. The template's note about the number column never reaches the file, and its first example row is
  bold instead of the header.
- L23. A fees row with «رسوم خاصة» fails («no such column: matricule»), the template's own example too.
  No screen offers that import.

**People, classes and inventory**

- L24. Saving a student while one of their classes is deleted loses that enrolment, also after the
  class is restored. The unpaid current month is then billed again without that class. _Fixed with the
  rule for yearly payers._
- L25. «تسجيل المجموعات المختارة» also enrols inactive members and skips the age check. It only
  concerns groups made with older versions.
- L26. A class over its capacity gives no warning. Completed classes are offered in the student form.
- L27. `inventory:add` accepts an empty name and quantities such as −3 and 1.5; the form accepts −3
  too. In the in-kind quantity box, erasing and typing 5 gives 15.
- L28. Accepted without a warning: the same name and birth date twice, the same teacher identity
  number twice, two age groups with one name, a student name made of spaces. The name of a deleted
  group is refused without saying that the group is deleted.

**Messages**

- L29. Electron's prefix and English validation texts reach the user, for example «Error invoking
  remote method 'in-kind-categories:add': Error: فشل في إضافة الفئة» and «"email" must be a valid
  email». About 25 places show `err.message` as it is, in the financial pages, settings, profile,
  accounts, and the import and export windows. One shared function that cleans the message would
  cover them.

**Documentation**

- L30. `security.md`, `architecture.md`, `deployment.md` and `building.md` say there is no
  auto-updater, but the About page downloads and installs updates (`updateHandlers.js`).
  `development.md` says Electron 32; the app uses 45. `api.md` lacks six channels, which
  `npm run docs:api` adds. _Corrected._
- L31. The user manual does not mention the backup key asked for at first run.
  `import-export-map.md` has a broken second Classes table and allows a schedule in free text, which
  is what causes finding 9. _Both are corrected._

## From reading the code only

Not reproduced, or not looked at in the running app.

- `generateAllFeeCharges` ignores a failure of its monthly part and reports success. _Corrected._ After
  a read error, `calculateStudentMonthlyCharges` returns 0 and the unpaid month is then deleted.
- `db.js:547` answers «Incorrect password or corrupt database.» to every failure at start, a full
  disk or a failed migration included. The keychain message (`keyManager.js:300`) is in English too.
  _Both are corrected._
- `app-logs.txt` has no size limit. The identity numbers of donors (`sponsor_cin`, `donor_cin`) are
  not in the pattern that hides sensitive fields (`logger.js:8`).
- `recordStudentPayment` still writes to `process.stderr`.
- Exporting over a file open in Excel gives «Export failed: EBUSY» or, for the ledgers, a message
  without the reason. _Corrected._
- An uploaded logo is announced as saved but is kept only after «حفظ جميع التغييرات», and there is no
  way to remove a logo.
- The student's details show no emergency contact, health, classes or fee category, and an empty
  enrolment date shows as 1970.
- A class outside the student's age range is not shown in the student form, and «تحديد الكل» or
  «إلغاء تحديد الكل» removes it without a word.
- The enrolment window says «تم تسجيل … بنجاح» before anything is saved. A student taken out and put
  back in the same window gets «عمر الطالب غير محدد», because birth dates are not loaded for enrolled
  students. The gender in one of its messages is in English.
- The classes page opens the «add» form when loading a class to edit fails.
- The payment and charges windows close on a click outside, and what was typed is lost. Escape can
  close the import wizard while it works.
- A refunded payment prints as a normal receipt.
- Adding a user shows no success message.
- The «توليد الرسوم» option warns of duplicate fees, but it only replaces this month's unpaid charge.
- Fixed or wrong texts: the release date «١ سبتمبر ٢٠٢٥» for every version, PDF reports promised on the
  About page, and roles and a bank field in the setup guide that do not exist.

## The decisions

The association answered on 24 December 2026.

| Question | Decision |
|---|---|
| Can a fee receipt have the number of an expense voucher (19)? | No, as today. Nothing changed |
| Do the items of a cancelled in-kind donation leave the stock (22)? | Yes |
| Do the guardian, emergency contact, health and school columns come back in the students export (26)? | Yes |
| Is the hidden money of versions 1.0.x copied back (34)? | No. Nothing changed: the rows stay in the database and in its backups |
| Does the discount apply to the yearly fee? | Yes |
| What does a student who pays yearly owe once their class ends or is deleted? | Nothing more for that school year. The monthly fee starts when they join a class paid monthly, or with the next school year |
| Are the registration fee and the fee of a class paid yearly one amount? The app asked for one: a student who paid the registration fee of 20, then joined a class at 300 for the year, was never asked for the 300 | No, they are two fees: 20 + 300 = 320. This school year too, also for the students who have paid their year |

What to know about the five that changed the app:

- **22.** Only the donated quantity leaves: items added to the same line of the stock since stay. A
  donation imported from Excel has no item, so the app asks to check the stock.
- **26.** All 30 columns are ticked at first, health included. A Word export of more than four columns
  is in landscape.
- **The discount.** A yearly fee already billed in full keeps its amount until «إعادة ضبط الرسوم», and
  one with a payment on it never changes. After the update, a branch presses that button once if
  students with a discount still owe a yearly fee.
- **Yearly payers.** A student taken out of the class by hand before paying anything for its year is
  billed as a student without a class. An age group paid yearly that asks for neither fee bills no
  year, so nothing tells later that its students paid yearly: they are billed the monthly fee when
  their class ends, as before.
  Migration 067 marks the years billed by earlier versions. Months these versions added after a class
  had ended stay as they were billed; «إعادة ضبط الرسوم» removes the current month if it is unpaid.
- **The two fees.** An age group paid yearly has a new field, «رسوم الفصل السنوية». Migration 068 moves
  to it the annual fee typed for the group when it is above the branch's; the group's registration
  fee is then the branch's. An annual fee that was empty or not above the branch's stays the
  registration fee, and nothing changes for the group's students until the price of the year is typed.
  What was billed in the last school year as one amount counts as the year when it is nearer to the
  price of a year than to a registration fee. No payment changes or moves to another charge. At its
  first start, the new version bills the registration fee to the students of these classes. Where the
  price of the year includes it, the branch types 0 as the registration fee of the age group, then
  uses «إعادة ضبط الرسوم».

## The fixes

| Findings | Commit |
|---|---|
| 1, 2, 3, 4, 16, 17 | `e3d6c91` backups and restore |
| 6, 7, 18 | `e8bf892` student fees |
| 8 | `1e28a06` attendance |
| 13, 14, 15, 24, 25, 31, 33, and the import part of 9 | `5001426` Excel import |
| 20, 21, 23, 32 | `1991dca` refunds, user names, Excel reports |
| 5, 9, 10, 11, 12, 27, 28, 29 | `be4e8b0` screens, receipts, session |
| 30 | `e1ca908` searches |
| 26 | `f51dcae` students export |
| 22 | `4a6130f` inventory |
| The discount, L4 | `8a33f8b` yearly fee |
| Yearly payers, L24 | `6cd14ea` student fees |
| The two fees | `4e63b03`, `48037dc` student fees |

Where a fix does more than the text of its finding suggests, or something else:

- **7.** A class that ends or is deleted leaves what its students were billed until then, as the
  window that deletes a class says; only the months billed in advance follow. A new class fee applies
  from the next month, as an age group's does.
- **9.** The import accepts the prayer times of the class form («السبت بعد صلاة العصر») besides hours.
- **18.** A student who becomes exempt no longer owes the unpaid current month and yearly fees either.
- **30.** Every search compares names in one form: students, teachers, users, classes, groups,
  inventory, transactions, student fees, and the lists of surahs and hizbs.
- **31.** A corrected student is billed again only when the status or the fee category changes.

None of them changes a payment, or the amount of a charge with something paid on it.

There are two database migrations: 067 marks the charges of yearly payers, and 068 tells the
registration fee from the year of a class. A backup made with this version therefore can't be restored
with 1.4.2, 1.4.3 or 1.4.4, nor with 1.5.0 as it was reviewed (it was not released), which answer
«حدّث البرنامج ثم أعد المحاولة»; versions before 1.4.2 don't check. Every computer of a branch should
be updated.

## Found while fixing

Three more low findings, reproduced and not changed: they were not part of the review's.

- L32. A students row with «مستوى الحفظ» filled is refused: «table students has no column named
  memorization_level». The app's own export writes that column.
- L33. An attendance row for a day that already has a mark is refused with a database message in
  English. The mark in place is kept.
- L34. A student in a class paid yearly and a class paid monthly, for whom the monthly age group is
  chosen («اختر فئة الرسوم»), owes the registration fee only: no month, since they pay yearly, and no
  year, since the chosen age group has none.

## Packages

`npm audit --omit=dev` reports known problems in 16 of the packages the app ships (10 high, 6 moderate,
on 25 December 2026). None can be reached from outside in this app:

- `exceljs` brings `unzipper`, `tmp`, `minimatch` and `brace-expansion` for its streaming reader and
  writer; the app opens and saves whole workbooks. `uuid` is affected in v3, v5 and v6, and `exceljs`
  uses v4. No code of the app uses its own `uuid` dependency.
- `electron-updater` reads the `latest.yml` of the project's own releases with `js-yaml` and `semver`.
- `electron-store` brings `ajv`, `fast-uri` and `semver` to check a schema, and the app gives it none.
- `joi`, `react-router` and `nanoid` (from `docx`) are affected by rules, addresses and sizes that come
  from outside; the app only gives them its own.

`npm audit fix` clears nine of them without a breaking change. It is better done at the start of the
next version than right before a release, along with Electron (45.1.0, when 45.8.2 is out).

## Tests

| File | What it checks |
|---|---|
| `tests/db/moneySimulation.spec.js` | Three random branches through the real handlers, over two school years, with fees and classes changed on any day; the money must add up after every step. Other seeds: see the file's header |
| `tests/db/financialFiles.spec.js` | The ledger, the summary, the inventory files and the Word report, read back figure by figure |
| `tests/db/importSheets.spec.js` | The app's own template is accepted, a row with a number corrects that record only, imported students are billed |
| `tests/db/importCells.spec.js` | What each kind of cell accepts and refuses: dates, numbers, words, schedules |
| `tests/db/classEligibility.spec.js` | The four places that decide who fits a class agree, birthdays included |
| `tests/db/backups.spec.js` | Backups of old databases, keys made of digits, failed and interrupted backups and restores |
| `tests/db/studentFees.monthsAhead.spec.js` | What a change after the 25th does to the months billed in advance |
| `tests/db/studentFees.yearlyClassEnds.spec.js` | What a yearly payer owes once their class ends or is deleted, with the years billed by earlier versions (migration 067) |
| `tests/db/studentFees.registrationFee.spec.js` | The registration fee and the year of a class: what each student is billed, what is billed again or removed, and what a payment settles first |
| `tests/db/migration068.spec.js` | What the update makes of the years that earlier versions billed as one amount |

The other fixes are tested in the existing files of their feature, in new files for the windows
(`tests/renderer/components/`, `layouts/`, `pages/`) and in the end-to-end tests. Run against the app
before the fixes, these tests fail.

Results on `release-1.5.0`, with the fixes and the decisions merged:

| Suite | Result |
|---|---|
| Jest, main process and renderer | 110 suites, 1,447 tests pass |
| `npm run test:db` | 48 suites, 610 tests pass |
| Playwright | 137 tests pass |
| Real-world scenario (`QBM_REALWORLD=1`) | 5 tests pass. One step moved the clock by 12 days with the app open: the session had ended, so finding 27's fix showed the login page. It now passes midnight within one session |
| Random branches | 205 runs over two school years each, no money error. The first ones had found a mistake in the new fee rules, fixed in `48037dc` |
| Branches billed by the reviewed version, opened with this one | 240 random ones with 3,031 students: no payment lost or changed, no year asked twice |
| A branch made with the published 1.4.3, opened with this version | 11 students: every payment and the cash box unchanged, and only yearly payers owe more, the registration fee. The backup of 1.4.3 restores here with the same amounts; the backup made here is refused by 1.4.3 with its message to update |
| `npm run lint`, `vite build` | clean |

Not tested, as for the review: the Windows installer, the Windows key store and a real printer.
