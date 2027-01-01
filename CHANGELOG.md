# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **A student's cancelled payments are hidden from the list in the payment window.** The switch
  «عرض الملغاة» shows them, as on the income and expense pages.
- **The daily fee check also bills the month that has started**, as a start of the app does. A computer
  asleep from the generation day to the end of the month, with the app left open, missed that month
  until the next start.

### Fixed

- **English text shown to users.** The payment method in a student's payment history («CASH»), error
  messages, import errors, save windows, file names and several exported values are in Arabic. An error
  that is not in Arabic goes to the log, and the window shows an Arabic reason.
- **Balances are exact to the millime**, as payments already were: 195.125 was shown as 195.13.
- **«توليد الرسوم» said that all fees were created when they were not.** When the month of one student
  could not be written, only the students before them were billed for it, and the button showed a
  success. It now bills everyone or no one, and shows the error. With no fee set, it says so.
- **Saving new fees in the settings** had the same false success. The page now confirms the settings,
  then warns that some fees could not be created, with the reason.
- **A start-up that fails names its real cause.** Nearly every failure was blamed on a damaged database
  or a wrong key, which invites restoring an old backup over good data. Only a file that cannot be read
  is called that now. A failed database update and missing program files (removed by an antivirus, for
  example) have their own message, and the window gives the place of the log.
- The cheque number is passed to the printed fee receipt.
- The title row of Excel exports was empty.
- Cancelling an export, a backup, an import or the choice of a logo is no longer shown as an error.
- The financial report (Word and Excel), the cash ledger and the two inventory files say in Arabic why
  their file could not be written, for example when it is open in another program.
- A scheduled backup whose check fails, for example because the settings file is locked, leaves its
  error in the log. It used to disappear. The next check is an hour later, as before.
- Developer scripts: `guide-film/seed.js` deleted the content of any folder it was given and now only
  takes one inside the film's own folder, `guide-film/shoot.js` refuses an unknown part, and
  `capture-demo.js` says when a picture shows the wrong page.

## [1.5.0] - 2026-12-26

The code is reorganised into smaller parts (`docs/dev/review-2026-12-structure.md`). The whole app was
then reviewed (`docs/dev/review-2026-12-release-1.5.0.md`): 32 of its 34 findings are fixed here, and
the association decided the rules under "Changed".

Two database migrations (067 and 068): a backup made with this version cannot be restored with 1.4.2,
1.4.3 or 1.4.4, which ask to update the program first. Update every computer of a branch.

### Added

- **A new income type, «ترسيم شهري»**, in the income form and the Excel import. The dashboard and
  the reports count it on its own line. It does not settle a student's charges: fees billed in the
  app are still paid from the student fees tab.

### Changed

Decided by the association:

- **The registration fee and the fee of a class paid yearly are two fees.** Its students owe both: with
  a registration fee of 20 and a class at 300 for the year, 320. They were asked for one amount, and a
  student who had paid the registration fee before joining the class was never asked for the year. An
  age group paid yearly has a new field, «رسوم الفصل السنوية», and each fee has its own line in the
  student's details.
  - **This school year too:** the students of these classes are asked for the registration fee at the
    first start of this version, also when they have paid their year. What they paid stays the price of
    the year.
  - **Check these age groups after the update** in «فئات عمرية»: the annual fee typed for one is now the
    price of its year, and its registration fee is the branch's. If it was empty or not above the
    branch's, it stays the registration fee: type the price of the year. If the price of the year
    includes the registration, type 0 as the registration fee, then use «إعادة ضبط الرسوم».
- **The discount reduces the registration fee and the yearly fee too.** One already billed in full keeps
  its amount until «إعادة ضبط الرسوم»; one with a payment on it never changes. A discount of 100% bills
  nothing: it added a charge of 0 dinars every month.
- **A student who pays yearly owes nothing more for the school year once their class ends or is
  deleted.** The monthly fee was added from the next time the program was opened, for that month too.
  It now starts when the student joins a class paid monthly, or with the next school year. The same
  goes for a student who leaves the class after a payment for its year.
- **Cancelling an in-kind donation takes its items out of the stock**, the donated quantity only. The
  confirmation names the item, and a message says what left. When the item can't be found, as for a
  donation imported from Excel, the message asks to check the stock.
- **The students export offers the guardian, emergency contact, health and school columns again.** A
  Word export of more than four columns is in landscape.
- **An income is money («نقدي») or goods («عيني»), and money has a type («نوع المدخول»).** The list gave
  a membership or an activity the category «التبرعات النقدية». Money is also a cheque, a transfer and
  the students' fees. Only the names changed, not the saved data.
  - **The income list has two filters, «الفئة» and «نوع المدخول»**, which can be used together. Student
    fees could not be filtered before, and memberships and activities came with the donations.
  - The types are those of the income form and «رسوم الطلاب», then the older ones a branch's data holds.
    The form offered «معلوم سنوي», «معلوم الترسيم» and «معلوم شهري» from 1.1.0 to 1.1.3, and the Excel
    import «هبة», «صدقة» and «زكاة» until 1.4.2. An income with such a type keeps it when it is edited,
    unless another is chosen. One imported as «مداخيل أخرى» can now be given a type too.
  - **The type has one name.** The dashboard and the Excel template called it «نوع الوصل», and the
    receipt «الفئة». In the template, an income is now «نقدي» or «عيني»; files made with an older one are
    still read.
  - The exported list has a column for the type.
  - Goods imported from Excel with a type («تبرع») are on the dashboard's line «التبرعات العينية», no
    longer on the line of that type. The total is the same.

Also:

- **The filters of the income and expense lists say what they are**, «الفئة (الكل)», and are wide
  enough for their names: they were cut.
- The fee rules, transactions, Excel import, export and restore each have their own modules, with no
  import loop left between them; `tests/architecture.spec.js` keeps it so.

### Fixed

**Backups**

- **The backups of the oldest databases can be restored.** A database that ever ran a version from
  1.0.1-beta to 1.1.0 made backups that the restore refused, as if a newer version had made them.
  The backups already made open too.
- **The same for a database that ever ran 1.2.8.** Five migrations existed only in that version, so
  its backups were refused too. When a backup is refused, the log now names the unknown migrations.
- **A protection key made of digits only works.** Its manual backups opened only on the computer
  that made them, its scheduled backups failed, and the window asking for a key came back at every
  login. Make a new backup with this version: the old manual ones still open only on that computer.
- **A failed backup no longer counts as a backup:** it is tried again within the hour, and the
  reminder counts from the last one that succeeded.
- **A USB stick or network drive can be connected after the app is opened.** The scheduled backup
  never started when its folder was missing at start.
- **A backup that fails half-way leaves the file it was replacing as it was.**
- **A restore that stops half-way no longer leaves an app that cannot start.** The previous data is
  back.

**Student fees**

- **A change made after next month was billed (from the 25th) corrects that month too:** the
  student's classes, discount, fee category, status or fee group, while nothing is paid on it.
- **A change to a class bills its students again.** Opening or restoring it, or giving it another age
  group, applies at once; a new class fee applies from the next month. A class that ends or is
  deleted leaves what its students were billed until then.
- **A student who leaves no longer owes the month billed in advance.** One who becomes exempt no
  longer owes the unpaid current month, registration fee and yearly fee either.
- **A class that is restored gets all its students back.** The ones whose file was saved while it was
  deleted were no longer in it.
- **Fees in the settings and in a class can be entered to the millime**, and the warning about
  changing the fees now matches what happens: months billed in advance and not paid get the new fee.

**Attendance**

- **Correcting an old day keeps the marks of the students the page no longer lists:** those who
  left, changed class or were deleted since.

**Excel import**

- **Dates typed in Excel are accepted in every sheet**, and `05/10/2026` too. Phone and identity
  numbers keep their digits (22123456 was stored as `22123456.0`), and an inventory quantity typed as
  text is added to the stock (10 and 5 made 105).
- **Known words are accepted however they are spelled**, and any other word is refused in Arabic with
  the words accepted. It was stored as typed, or refused in English.
- **A class schedule is read with its hours or prayer time**, and refused when it cannot be read.
- **A row of the inventory or the transactions that holds its number corrects that record.** It was
  added a second time.
- **Imported students are billed at once**, not at the next start-up.
- **«إنشاء قالب Excel» works on the attendance page.**
- **After an Excel import, the teachers and users lists reload once** and show the message once, not
  twice.

**Receipts, reports and exports**

- **A receipt is printed whole**, from the top of the page.
- **The fees export leaves refunded payments out**, so it adds up to the money kept.
- **«التقرير المالي» and «سجل الجرد» keep their layout.** The line that lists the incomes was cut.
- **An income printed again from the list is a receipt («وصل استلام»)**, no longer a payment order
  («إذن بالدفع»), and a receipt names a membership, monthly registration or activity instead of
  «التبرعات النقدية». So does the Word report where it lists where the income came from.
- **The exported income list writes a donated item in words**, as on its receipt: «مصحف (كتب): 4 ×
  20,000 د.ت، الحالة: جديد». Its description was the raw stored data.
- **The Word export shows the national logo in the installed app.** It looked for the app's own
  logo in a folder that exists only in development, so the document had one only if a logo had been
  uploaded in the settings. The file did not declare the type of that logo either, and Word can call
  such a file damaged.

**Screens**

- **Enter on «إلغاء» in the password window cancels.** It started the restore.
- **An account cannot be saved without a role.** It became Administrator.
- **Saving an age group no longer saves the other settings**, and an emptied fee is saved as 0.
- **A class with a schedule the app cannot read opens for editing**, and a page that fails to draw
  shows a message. The whole window went blank.
- **When the session ends, the login page opens** instead of pages with empty lists.
- **Students ticked for a class and cancelled are not ticked for the next one.**
- **The description of a fee refund can be corrected.**
- **A user name with «\_», which the first-run setup accepts, no longer blocks the profile.**
- **Every search finds names written differently:** «احمد» finds «أحمد», «فاطمه» finds «فاطمة». Vowel
  marks and spaces around the name are ignored, and the transactions search also looks at the number
  shown in the list.
- **Income list:** amounts are green, not red; student fees and in-kind donations show their type in
  Arabic instead of `fee_payment` or «-».
- **Expenses list:** fee refunds («استرجاع رسوم») can be filtered, and the «نوع المدخول» column is gone.
- **Both lists** number their rows on from one page to the next.
- **A transaction can be saved again after a refused cash amount.** Typing more than 500 TND in cash
  and then choosing an in-kind donation left «حفظ» disabled with no message.
- **The students list says that nothing matches** when only a surah or hizb filter is set, instead
  of saying there are no students.
- **In the surah and hizb dialogs, a click on the name ticks its box**, not only a click on the box.
- **Settings:** if the last backup's status cannot be read, the page still opens, with a message.
- **The About page shows the release date of the installed version.** It said 1 September 2025 for
  every version.

### Performance

- **Teachers, users and classes:** a search is sent once typing pauses, as for the students, and a
  changed filter asks the database once instead of twice.

## [1.4.4] - 2026-12-21

No database migration in this version.

### Fixed

- **A damaged salt file no longer stops the app from starting.** After a power cut,
  `db-salt-config.json` could be left empty or unreadable, and the app then failed on every launch.
  The damaged file is now moved aside (`db-salt-config.corrupt-<date>.json`) and a new salt is
  made. No password, key or data depends on the old value.
- **Student fees are shown to the millime** (3 decimals), like the other finance screens: the
  student fees tab with its details, payments and earlier years, and the fees of the age groups in
  the settings. Amounts were rounded to 2 decimals on these two screens only.
- **A fee payment can be typed to the millime** (for example 45.125).

## [1.4.3] - 2026-12-12

Fixes and speed-ups from the financial and performance review of December 2026
(`docs/dev/review-2026-12.md`). The first start runs migrations 063–066: make a backup before
installing.

### Added

- **The app asks before it closes** («هل تريد إغلاق التطبيق؟»), so a click on ✕ or Alt+F4 by
  mistake does not end the work. The question uses the app's usual confirmation window, on every
  screen including the login screen. Installing an update and Windows shutting down close it
  without asking.
- **«ما الجديد» after an update:** on the first launch of a new version, what changed is shown once,
  as soon as the app opens (on the login screen, before anyone logs in). A new installation does
  not show it.

### Changed

- **A new fee applies to what is billed next.** When an age group's or the branch's monthly fee
  changes, the current month keeps the amount it was billed and the new fee applies from the next
  month; months already billed in advance get the new fee if nothing was paid on them. An annual
  charge already billed keeps its amount too. «إعادة ضبط الرسوم» still bills both at the new fees.
- **Fee payments follow the rules of other income:** cash over 500 TND is refused, amounts over
  500 TND are flagged for a second signature, the account must exist and be active, and the
  academic year must be valid (`2025/2026` is accepted as `2025-2026`; a year typed as `2026` is
  refused). The annual charge is settled first, then the months in calendar order.
- A fee payment can carry the date of its receipt (not a future date). The Excel fee import keeps
  each receipt's date and records the importing user.
- The national ID (CIN) field is shown only for students aged 18 and over; a CIN already stored
  for a younger student is kept.
- Amounts are shown with 3 decimals (millimes) on the finance screens and in the cash and
  inventory ledgers. The student fees tab still shows 2.

### Fixed

- **The app no longer stops for good when its key file is damaged.** After a power cut or a hard
  reset, the file holding the database key (`db-secure-config.json`) could come back empty, and
  every launch then failed with "is not valid JSON". The key is now written so that a crash
  leaves the old file or the new one, never an empty one, and a backup copy is kept next to it
  (`db-secure-config.backup.json`): a damaged key file is moved aside as
  `db-secure-config.corrupt-<date>.json` and the key is restored from the copy. Without a usable
  copy, the app says which files to move and to restore a backup, instead of a JSON error.
- A damaged settings file (`config.json`) is moved aside as `config.corrupt-<date>.json` and the
  app starts with empty settings (cached logo, last backup status, login lockouts) instead of
  failing to start.
- **Fee tools no longer lose charges.** «إعادة ضبط الرسوم» no longer deletes unpaid charges it
  cannot bill again; it only brings the current academic year's charges in line with the fee
  settings. «توليد الرسوم» refuses an empty, malformed, past or future academic year, and charges
  billed under a malformed year are removed.
- **No more «0.00» credits.** Payments, voids and refunds count exact millimes: paying exactly
  what is owed no longer leaves a phantom credit that blocked voiding earlier payments, and a fully
  voided or refunded charge is unpaid again. Amounts finer than a millime are refused. Migration
  064 repairs existing records.
- **Every student is billed the annual fee**, even after an early registrant. The daily check
  bills missing annual charges, and start-up respects "automatic generation" being off. Moving,
  reactivating or restoring a student and changing an age group's fees now bill the same charges;
  a special class no longer sets the student's standard fee.
- **Databases created by versions 1.0.2-beta to 1.2.1 open again** («Incorrect password or
  corrupt database»). They are converted to the current format, and the file as it was is kept
  next to it.
- **Reports agree with the dashboard.** The summary, the Word report and the cash ledger give the
  same income and expense totals as the dashboard. Liquidity («السيولة») counts only money: in-kind
  donations are part of the income, not of the cash. A month's cash ledger ends where the next one
  begins. Fee rows have Arabic labels, and the inventory register lists in-kind donations entered
  on the income form.
- **In-kind donations:** donations worth more than 500 TND can be recorded, with no payment method
  and no second signature. Editing one from the income list keeps its item, quantity, value and
  amount, and its receipt names the item instead of printing raw data.
- **Transactions:**
  - new incomes can be saved again after an income was changed into an expense;
  - fee payments edited from the income page keep their receipt number, method and student;
    refunds can no longer be voided on their own;
  - an older cash entry over 500 TND can have its description corrected;
  - a transaction can no longer be booked to a non-existent account, and a double void no longer
    reverses the balance twice;
  - the donor's ID card number is saved and printed on the receipt.
- **The transactions Excel import** follows the rules of the income and expense screens (date
  cells, `05/10/2026`, decimal commas, the form's receipt types, in-kind donations, optional columns
  left out). Each refused row is listed with its reason. An amount stored as text by an older import
  no longer makes the account balance wrong at start-up.
- **Finance screens:** the student fees refresh button works; the fee tab follows a new academic
  year; lists keep their page and open dialogs on reload; date filters work with one bound; read
  errors are shown instead of zero totals; cash donations with an empty receipt type count as
  «تبرع»; the inventory form no longer saves twice.
- Opening the app while it is already open brings its window back instead of starting a second
  copy on the same data.
- A PDF export no longer waits forever; it fails with the reason.

### Performance

- The app opens about a third faster: the Excel, Word, PDF and ZIP libraries load on first use,
  and the login screen appears before the charges missed while the app was closed are billed.
- Indexes on the lookups that read whole tables, and each query compiled once: the fee list,
  monthly billing, voiding payments and the financial summaries are much faster with many students,
  and resetting a year's charges takes a fraction of a second instead of several seconds.
- The fees list loads with six queries instead of three per student (about 10 times faster with
  2,000 students).
- The students search waits for a pause in typing and no longer reloads the filter lists on every
  keystroke.
- Finance tabs load their data when first opened, and a payment reloads the fee list once instead
  of twice.

## [1.4.2] - 2026-11-14

Security and reliability fixes from the October 2026 review (`docs/dev/review-2026-10.md`).

### Security

- **Exports could read any table.** The columns of an export are now a fixed list per screen; a
  column name sent by the window can no longer put SQL into the query (it could read the backup
  transfer key and the password hashes with Finance Manager rights).
- **The Excel import could create a Superadmin.** Each sheet needs the rights of the screen that
  writes it: only the Superadmin imports users, only Superadmin/Administrator import students,
  teachers, classes, groups and inventory. Imported users get a random password from `crypto`
  and only one of the four roles; the last active Superadmin cannot be demoted by an import.
- **Restoring a backup only brings rows.** A backup can no longer change the database schema,
  add triggers, attach files or skip migrations. Backups from before 1.3.0 (neither encrypted nor
  signed) are restored only after accepting a warning.
- **The forced password change** for accounts still on `123456` is enforced by the main process:
  until the new password is saved, the account can do nothing else.
- **Login lockout per account:** five wrong passwords lock that username, not every account,
  and an unknown username takes as long to refuse as a wrong password.
- **No debugger in the installed app:** Electron fuses turn off Node mode and `--inspect`, the
  app refuses `--remote-debugging-port`, and DevTools are off.
- **Electron 45** (from 32, unsupported since early 2025), with the SQLite module 13.
- **Backups are harder to brute-force:** the backup key is stretched with 600,000 PBKDF2 rounds
  (new `QDB2` format). Backups from 1.3.0–1.4.x still restore; backups made by this version
  cannot be restored by 1.4.x.
- Roles sent to «تعديل مستخدم» are validated (an account always keeps a role); restored users
  without a role no longer become Administrators; old backups map their single role correctly.
- Finance Managers and Session Supervisors no longer receive a student's health, emergency
  contact and sponsor details.
- Log files redact passwords and keys inside JSON text too, and no longer contain a hash of the
  database key. Only the app's own page may call the main process.

### Fixed

- The home page showed «فشل في تحميل بيانات لوحة التحكم» to Finance Managers and Session
  Supervisors on every visit, and lost its counts: it also asked for the backup reminder, which only
  Superadmin/Administrator may read.
- The student list gave wrong results when the memorised-surahs or hizbs filter was combined with
  the search, gender, status or fee filter, or when surahs and hizbs were filtered together. The
  list is also paged by the database now, and the total under an age filter is exact.
- Saving a class's enrolments removed every inactive student from the class (they are not listed
  in the dialog). Only the students the dialog shows are added or removed now.
- The window now shows each role what the user manual says it does, as the main process already
  allowed: Administrators get «الشؤون المالية» and «الإعدادات» (restoring a backup stays the
  Superadmin's), the financial officer takes attendance and reads teachers and classes, the
  session supervisor reads teachers. Buttons the main process would refuse (Excel export and
  import for the session supervisor, inventory changes for the financial officer, which only
  Superadmin/Administrator may make) are no longer shown.
- An in-kind donation is saved whole: the income and the inventory item together, or neither
  (when the item failed, the income used to stay without it). Database errors that some screens
  passed on as raw SQL text now also show the Arabic message.
- An age group used by a class can no longer be deactivated: the class's enrolment dialog then
  stopped filtering students by age and gender without saying so.
- A migration that met a column already present was recorded as applied although the rest of it
  had been rolled back (new databases missed the `classes.age_group_id` index this way). Only the
  existing column's `ADD COLUMN` is skipped now, anything else that fails stops the migration,
  and broken foreign keys are reported after migrating.
- The log file (`app-logs.txt`) recorded every error as `{}`; it now has the message and stack.
- The attendance register only takes a real day written `YYYY-MM-DD` and the statuses present,
  absent and late; a date in another format was saved under a day no other screen finds.
- A database error no longer shows its SQL text (table, column and constraint names) in the
  window: it says «تعذر إتمام العملية بسبب خطأ في قاعدة البيانات», and the details go to the
  log.
- Scheduled backups and fee charges failed while the login screen showed: logging out closed the
  database. It now stays open. The automatic backup is also checked a minute after the app
  starts, so a computer used less than an hour a day still gets its backups.
- A failed restore no longer loses the data: the previous database is kept aside and put back.
- A restored backup now goes through the database changes made since it was taken, as an
  upgrade would: backups record the schema they were made with, the restore rebuilds it, loads
  the rows, then runs the later changes on them (before, an older backup's rows skipped the data
  fixes, such as the removal of the duplicate September charge). A backup made by a newer
  version of the app is refused instead of losing the columns this version doesn't know.
  Backups from before this version are restored as before.
- Two saves at the same moment could undo each other: the database had one transaction for the
  whole app, so a save that failed could roll back another one's changes, or let it read data
  that was then cancelled. Each save now has its own transaction, one at a time.
- A student can no longer get the same month, or the same academic year's annual fee, billed
  twice: the database refuses the second charge. A database that still holds such duplicates
  from before keeps working, and gets the check at the first start after they are removed (with
  «إعادة ضبط الرسوم» for unpaid ones).
- Exports now include the expense/income category, the class age group, the fee payment's
  sponsor, the student's enrolment date and memorised surahs/hizbs, which were silently left out.

### Changed

- CI runs lint, the unit tests and the database tests on every push.
- Removed code nothing used: the login token (JWT; sessions live in the main process, 8 hours, as
  before) and the `jsonwebtoken` package, the pre-2025 «financial-report» export and its
  `legacyFinancialHandlers`, and the channels no screen called (`financial:reconcile`,
  `receipts:generate`, `receipts:getStats`, `receipts:validate`, `receipt-books:check-exists`).
  A test now checks that every main-process channel is called from the window.
- The SQLite module is no longer rebuilt after `npm install` or when packaging: version 13 ships
  binaries for every platform (no build tools needed).
- Development only: `QBM_RELAXED_PASSWORDS=1` in `.env` makes a run from source accept any
  non-empty password, for throwaway accounts. The installed app is unchanged and cannot be
  relaxed.
- A backup that lists a lettered migration (`059a-…`, added in 1.4.1) is accepted on restore.

## [1.4.1] - 2026-11-03

### Fixed

- **The app would not start after updating to 1.4.0 on some older databases.** A database that
  already had one of the age-group fee or payment-system columns from an earlier build skipped
  the rest of migrations 056/057, so `students.fee_age_group_id` was never added and migration
  060 failed on every launch («Failed to open database»). Migrations 059a-059d add whichever of
  these columns is missing; on other databases they change nothing. An affected install repairs
  itself on the next launch, with all its data.
- The log file now records an error's message and stack (it wrote `{"code":"SQLITE_ERROR"}`,
  which hid the reason).

## [1.4.0] - 2026-10-27

First stable release of 1.4.0: it is 1.4.0-beta.2 promoted to stable, with no code changes. The
entries below are the changes since 1.4.0-beta.1; the 1.4.0-beta.1 entries further down are part
of this release too.

### Changed

- **Nothing is deleted any more (migration 061).** Deleting a student, teacher, class, user,
  inventory item or in-kind category keeps it: it leaves the lists, pickers, counts and exports,
  and its payments, transactions and attendance stay in the reports and history. «عرض المحذوفات»
  lists the deleted records with a «استعادة» (restore) button. A deleted student's unpaid charges
  are cancelled and come back on restore; a deleted student is not billed or paid for; a deleted
  user can't log in. Usernames and IDs of deleted records stay taken.
- **Money is voided, not deleted.** Deleting a transaction or a student payment now voids it
  («إلغاء»): it stays in history marked «ملغاة» («عرض الملغاة» on the income and expense lists),
  is taken back out of the account balance and no longer counts in totals, balances or reports.
  Its receipt number can be used again for the corrected entry.

- The license is stated consistently as CC BY-NC-SA 4.0 (it said MIT in `package.json`):
  source-available, no commercial use, credit the project. A `NOTICE` file explains how to credit
  it and ships with the app, and the About page shows the license.
- Documentation reviewed against the code. The Arabic user guides are rewritten for the current
  screens (first-run setup, roles, age groups, student fees, arrears, backups and the transfer
  key); the developer guides, architecture, security and financial specs describe what is
  implemented; the IPC reference is generated from the code (`npm run docs:api`).

### Removed

- Fee settings nothing read: `charge_generation_frequency`, `pre_generate_months_ahead`,
  `last_charge_generation_check` and `men_/women_/kids_payment_frequency` (payment frequency is
  set per age group). Values stored by older databases are ignored.
- The legacy financial IPC channels (`get-expenses`, `add-donation`, …), which were never
  registered, from the preload script and the role matrix.
- The `tests/business` specs, which never ran and did not test the app.
- Unused code and files: the unwired groups and receipt-books tabs and other components nothing
  imported, scripts that could no longer run, one-off verification scripts and screenshots,
  and the leftovers of the removed Google Drive backup (setup guide, `GOOGLE_*` variables,
  `google-auth-library`). Unused dependencies `docxtemplater`, `react-select`, `d3-shape` and
  `@fortawesome/fontawesome-free` were dropped.

### Fixed

- Adding or editing a student younger than 4 showed «حدث خطأ غير متوقع في الخادم.» instead of the
  minimum-age message.
- A new database no longer carries an empty `users_new` table (migration 059), and the mixed
  «المراهقون (12-17 سنة)» age group, which overlapped the 12-14 and 15-17 groups, is deactivated
  unless a class or student uses it (migration 060).
- `npm run seed:manual` works again and fills the database `npm run dev` opens.
- The students search e2e test failed because it typed while a closing dialog still held focus;
  e2e steps now wait for dialogs to be fully closed.
- The students table showed «NaN» as the age of a student with an unreadable birth date
  (now «غير متوفر»), and the age filters kept such students.
- The About page's project link pointed to a repository that does not exist.
- **The first month of an academic year was billed twice.** Next month's charges billed from
  the generation day (e.g. 25 August) took the ending academic year, so September was billed
  under 2025-2026 and again under 2026-2027 when it started (and showed as last year's arrears).
  Migration 058 removes the unpaid duplicates already created, or moves the charge to the new
  year when September has not started yet; paid charges are left as they are.
- **The academic year follows the configured start month everywhere.** The student fees tab and
  the financial dashboard's "current academic year" assumed September; with another start month
  they used a different year from the charges, so payments were not applied to them.
- **A student's credit stays visible after the academic year changes.** Credit is used by the
  next payment whatever year it came from; it is now counted in the current year's balance
  instead of disappearing with last year.
- After deleting or refunding a payment from an earlier year's arrears dialog, the dialog
  reloads that year's payments and balance, not the current year's.
- A student billed annually who is in several age groups defaults to the annual group's fee.
- Discounted fees are rounded to cents, so paying the displayed amount marks the charge paid.
- **An inactive user could still log in.** Setting a user to «غير نشط» now blocks their login
  (with a message to contact the administrator); their data is kept.
- The monthly fees chart is labelled "last 12 months", which is what it shows.
- The e2e test clock can no longer be switched on in a packaged build.
- README screenshots moved to `docs/screenshots/` so they are not bundled into the app.
- **A deleted payment could take the student's credit with it.** When a payment used credit
  from an earlier overpayment, deleting or refunding it now gives that credit back. A payment
  whose own credit a later payment already used can only be reversed after that later one.
- **Deleting a class deleted its students' fee charges**, paid ones and earlier years' arrears
  included. The charges now stay on the students' accounts.
- **Fee payments deleted from the income list stayed «paid».** Deleting one there now reverses
  it the way the student fees tab does; its amount, account and date can only be changed from
  the student fees tab, and a fee refund cannot be deleted on its own.
- **Saving a profile with a birth or start date failed**, and the profile update wrote any
  field the page sent (a plain `password` was stored unhashed). Only the profile's own fields
  are saved now.
- The last active Superadmin can no longer be deleted, deactivated or demoted, and a user can
  no longer delete their own account; the users page says why.
- Weekly and monthly automatic backups ran every day once the backup time had passed.
- The association transfer key was written to the log file when settings were saved.
- Transactions, refunds and receipts now record the user who made them (they recorded none, or
  user 1).
- **The first Superadmin could not be edited from the users page.** The first-run setup gave it
  a 6-digit ID (U-000001) that the user form rejects; it now gets U-0001, and migration 062
  converts existing ones. A user without a work type («طبيعة العمل») could not be saved either
  (an English validation error); the field is optional again and the edit form saves the
  «متطوع» it shows.
- The inventory list ignored its filters (the deleted items view, the page and the page size).
- The student fees tab kept showing old totals after money changed elsewhere (e.g. a fee
  payment voided from the income list) until «تحديث» was clicked.
- A duplicate receipt number on a fee payment showed «Failed to record student payment.»
  instead of the Arabic message saying the receipt number is already used.
- Restoring a backup could write its asset files outside the app's data folder.
- A database import confirmed the password of the user id the page sent, not the logged-in
  user's.
- A SQLite module built for another platform (left behind by `npm run dist`, which builds for
  Windows) was reported as «Incorrect password or corrupt database» and the app closed without
  a word. It is now named, with the fix (`npx electron-builder install-app-deps`), and startup
  errors are shown in a dialog. The encryption check no longer warns that encryption is missing.

## [1.4.0-beta.1] - 2026-09-24

Pre-release for testing on Windows. Entries for 1.1.0 to 1.3.1 were not recorded here.

### Upgrade notes

- **Payment system (monthly/annual) moved to each age group.** The three men/women/children
  settings are gone from the fees tab; each age group now has its own payment system, and its
  classes follow it. On upgrade, groups under 18 take the old children setting and adult
  male/female groups the men/women setting. Those settings never reached classes created in
  the app before, so a branch that had set one of them to annual will now see annual billing
  for those groups.
- **A month is billed once it starts.** Adding a student, changing a class, recording a
  payment or refreshing charges no longer bills future months. Next month is still billed from
  the configured generation day (default 25). On upgrade, untouched monthly charges two or more
  months ahead are removed; they are recreated when their month arrives.
- **Fees per age group.** Each age group can set its own annual and monthly fee; groups left
  empty keep the branch fees, so nothing changes on upgrade. A student in classes of age groups
  with different fees pays the higher fee and is flagged "اختر فئة الرسوم" until an administrator
  picks the group in the fee details. A new group fee applies from the next bill; while a
  student's annual charge is unpaid, it follows their group when their classes change.
- **Earlier years' unpaid fees are kept apart.** A fee payment now settles charges of its own
  academic year only; it no longer pays off last year's arrears first. Arrears are flagged on
  the student's row, listed by year in the fee details, and paid from there.
- **Set the association transfer key before relying on backups.** Backups made without it can
  only be restored on the same computer; the backup tab now warns while it is empty.

### Added

- Monthly fees chart on the home dashboard for finance roles (net fees per month, after refunds).
- Payment system field and column in the age groups settings.
- Annual and monthly fee per age group, and a per-student fee group choice in the fee details
  (with a "بحاجة لاختيار فئة الرسوم" filter in the fees list).
- Warning in the backup tab while no association transfer key is set.
- Voucher numbers can be corrected when editing a transaction.
- Previous years' arrears in student fees: a "متخلدات سابقة" flag and filter in the fees list,
  a per-year section in the fee details with a button to pay each year.
- Financial dashboard: "current academic year" period (September to August).
- End-to-end test suite (Playwright + Electron, 87 tests) and real-world scenario tests
  (`npm run test:e2e`, `npm run test:e2e:realworld`): 123 students with finances, fees, a
  backup and a restore on a fresh install; and a branch's finances run month by month from
  September to January with the app clock moved forward, plus an academic-year rollover.

### Changed

- `npm run lint` now checks the React (`.jsx`) and `.mjs` files too; they were never linted.
- README screenshots now come from the real-world test data (`npm run docs:screenshots`).

### Fixed

- Editing any income or expense failed ("طريقة الدفع غير صالحة").
- In-kind donations without a voucher number could not be saved.
- Duplicate voucher numbers showed a raw database error instead of the Arabic message.
- Logging out right after first-run setup showed the setup form again.
- Adding a student billed three months at once; recording one student's full payment could
  bill every student for next month; enrollment changes left months billed ahead at the old fee.
- The payment system settings had no effect on classes created in the app.
- The academic year rolled over in December instead of the configured start month when
  billing ahead.
- Records made between 00:00 and 01:00 (fees, payments, receipts, date defaults and month
  ranges) were dated the previous day.
- Student fee payments were stored with a UTC timestamp and compared as date-times, so the
  financial dashboard could count them in the wrong month and left out payments made on a
  period's last day.
- Financial dashboard: month totals missed the last day of the month; the refresh and export
  buttons never appeared; totals did not update after fee payments or in-kind donations.
- The financial dashboard kept showing the month it was first opened in; it now opens on the
  current month, follows the date while the app stays open, and shows the selected period.
- Imported fee payments without an academic year went to the previous academic year.
- Counts in the financial summary cards (paid, partly paid and unpaid students; number of
  transactions) were shown with two decimals, like amounts.
- The income and expense window loaded every student and class each time it opened, for a
  student picker that was never shown.
- Enrollment warned about gender for every student in male-only or female-only classes.
- Class statuses "pending" and "completed" were shown in English.

## [1.0.0] - 2025-08-27

### Added

- Initial release of the Quran Association Manager application.
- Core features include student, teacher, and class management.
- Attendance tracking and reporting.
- Financial management for payments, salaries, donations, and expenses.
- User authentication with role-based access control.
- Arabic language support with RTL interface.
