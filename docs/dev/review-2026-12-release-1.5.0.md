# Full review of release 1.5.0 (December 2026)

A review of the whole app at `release-1.5.0` (`de9c416`): main process, database, money, people,
imports and exports, and the screens. A finding is listed here only after it was reproduced
against a real, migrated SQLite database through the IPC handlers the app registers, or in the
running app. The app's code was not changed by this review.

The earlier reviews (`review-2026-10.md`, `review-2026-12.md`, `review-2026-12-structure.md`) and
their open items are not repeated.

## Progress

> Working section, removed when the review is finished. A resumed session reads this first.

- [x] Baseline of the untouched branch.
- [x] Main process and screens read in full.
- [x] Database checks: backup and restore, billing, attendance, imports, exports.
- [x] Upgrade from the databases of old releases, then backup and restore.
- [x] Suspected screen bugs checked in the running app.
- [ ] Last small suspects (reports, searches, validation messages, logos, log file).
- [ ] Real-world end-to-end run and a multi-year data set with money invariants.
- [ ] Missing tests, then the final report (this list goes away).

## Baseline

On 2026-12-24, before any change:

| Check | Result |
|---|---|
| `npm run lint` | clean |
| Jest, main process | 58 suites, 1,103 tests pass |
| Jest, renderer | 40 suites, 281 tests pass |
| `npm run test:db` | 37 suites, 365 tests pass |
| `vite build` | succeeds |
| Playwright end-to-end | 134 tests pass |

## Findings

Severity: **critical** (data can't be recovered), **high** (money or data is wrong, or a safeguard
does not work), **medium** (wrong in a narrower case), **low**.

### Backups and restore

- **critical — backups of the oldest databases can't be restored.** Versions 1.0.1-beta to 1.1.0
  shipped migrations 011 to 024 under numbers that were shifted by one on 2025-10-11. A database
  that ever ran one of them keeps the old names in its `migrations` table. Every backup lists
  those names (since 1.4.2), and `readBackupMigrations`
  (`src/main/backupRestore/backupPackage.js`) refuses a name it does not know: «هذه النسخة
  الاحتياطية من إصدار أحدث من البرنامج».
  - Reproduced with databases built from the real schema and migrations of v1.0.3-beta,
    1.0.3-beta and v1.1.0, upgraded directly or through v1.1.3-beta, v1.2.9, v1.3.1 and v1.4.3.
    They open in 1.5.0 with every row, the backup reports success, and the restore refuses it.
  - Manual, scheduled and pre-restore safety backups are all affected.
  - Databases first installed with v1.1.3-beta or later restore correctly.
  - With the old names removed from the table, the same backups restore with every row.
- **critical — a backup protection key made of digits only does not work.** Saving `98765432`
  reports success, but `getSetting`/`getAllSettings` turn every setting that looks like a number
  into a Number (`src/main/services/settingsStore.js:43`), and the key's readers expect text.
  - The settings screen then says no key is set, and «reveal» finds none.
  - A manual backup reports success but is encrypted with this computer's own key, so it can't be
    restored on another computer with the protection key.
  - Every scheduled backup fails: «The "key" argument must be of type string».
- **high — a restore that stops half-way leaves the app unable to start.** Simulated: the disk
  fills up while the new database is being built. The message says the previous data is untouched
  (`بقيت البيانات السابقة كما هي`), but the next start fails with «file is not a database».
  - `initializeDatabase` (`src/db/db.js`) forgets the connection without closing it, and
    `putPreviousDatabaseBack` leaves the new database's `-wal` beside the old one.
  - The data is still there: without that `-wal` file the same database opens, complete.
- **high — a failed backup counts as a backup.** A failure is stored with the time of the attempt
  (`src/main/backupManager.js`), and neither the scheduler nor the reminder looks at `success`.
  After one failure a weekly backup is not tried again for 7 days, a monthly one for 30. In 60
  days of failing daily backups the reminder was shown on none of them.
- **high — Enter on «إلغاء» starts the restore.** In the restore's password window, with the
  password typed and the focus on «إلغاء», Enter replaces the database and restarts the app
  (`PasswordPromptModal.jsx` listens for Enter on the whole window).
- **medium — no scheduled backup when the folder is missing at start.** With a USB stick plugged
  in after the app was opened, the scheduler never starts (`startScheduler`); nothing tells the
  user.
- **medium — a backup is written straight over its target.** When the disk fills up while a backup
  replaces an existing file, a good 7,191-byte backup becomes a broken 100-byte one.
- **low — a backup made while the computer's clock was ahead** stops weekly and monthly backups,
  and the reminder, until that date.
- **low — a restore bills the current month** even when automatic billing is switched off.

### Student fees

- **high — a change made after next month was billed leaves next month wrong.** From the 25th
  (`charge_generation_day`) next month is already billed. On 27 October:
  - a 50% discount: October becomes 20, November stays 40;
  - a student moved from a special class (90) to the standard fee (40): November stays 90;
  - a student moved to an age group that pays annually: the year's 300 is billed and November's
    monthly 40 stays.

  The start-up in November does not correct it. `students:update` and `classes:updateEnrollments`
  call `triggerChargeRegenerationForStudent` without `rebillLaterMonths`.
- **high — editing or deleting a class never updates charges.** A special class changed from 90 to
  60 on 27 October keeps November at 90, and deleting the class keeps its charges. A class moved
  to an annual age group on 5 October keeps October's unpaid 40, and the next start-up adds the
  annual 300 on top.
- **medium — a student who leaves still owes the month billed ahead.** Set inactive on 27 October,
  the student keeps November's 40. A student who becomes exempt shows 80 owed on the details
  page and 0 in the fees list.
- **medium — a fee receipt can't have the number of an expense voucher.** With expense voucher 101
  recorded, a fee payment with receipt 101 is refused, while a donation with receipt 101 is
  accepted (`assertReceiptNumberIsFree` in `feePayments.js` does not look at the type).

### Attendance, classes and users

- **high — correcting an old attendance day deletes other students' records.** The page lists only
  students still active and enrolled, and `attendance:save` deletes the whole day before it writes
  what the page sent. In a class of four where one student has since left, one moved class and one
  was deleted, correcting the fourth leaves one record out of four.
- **high — editing an imported class can blank the whole app.** The import keeps a schedule it
  can't read («السبت من 8 إلى 10») as plain text. «تعديل» on that class then throws in
  `ClassFormModal.jsx`, no error boundary catches it, and the window stays empty until a restart.
- **high — unticking every role of a user makes them Administrator**, without a word
  (`UserFormModal.jsx`).
- **medium — a user name accepted by the setup can block the profile.** The first-run setup accepts
  `admin_1`; the profile then refuses every save («"username" must only contain alpha-numeric
  characters»).

### Money screens and receipts

- **high — printed receipts are cut.** The receipt is printed inside its pop-up, so it starts in
  the middle of the page and is limited to one page. On A4 the stamp box of the shortest receipt is
  cut in half; with a long description, or on A5, the signature and the stamp are missing.
- **high — saving an age group also saves the other settings.** The dialog sits inside the settings
  form, and its submit reaches it. A half-typed annual fee of 9 on the fees tab was stored, and
  billed to every student, by saving an age group.
- **medium — refunded payments are exported like normal ones**: a fees export of 40 and a refunded
  600 adds up to 640.
- **medium — cancelling an in-kind donation leaves its items in stock**, and the message does not
  say so.
- **medium — a refund can't be edited at all**, not even its description, although the refusal says
  that the description can be.

### Excel import and export

- **high — a real Excel date cell is refused** in students, teachers, classes, inventory, attendance
  and users: «SQLite3 can only bind numbers, strings, bigints, buffers, and null».
- **high — a phone or CIN typed as a number is stored as `22123456.0`** (students, teachers, users),
  and the person can then no longer be saved: «رقم الهاتف يجب أن يتكون من 8 أرقام».
- **high — inventory quantities typed as text are glued together**: 10 in stock plus `'5'` makes 105.
- **medium — words the import does not know are stored as typed** or refused with an English
  database message (gender «ولد», status «نشط » with a space, fee category «معفى», «متأخر»).
- **medium — «إنشاء قالب Excel» always fails on the attendance page.**
- **medium — guardian, emergency contact, health and school can't be exported from any screen.**

### After eight hours

- **medium — the session ends without the app saying so.** Every page stays open with empty lists
  and «مطلوب تسجيل الدخول.»; the user has to press «خروج» and log in again.
