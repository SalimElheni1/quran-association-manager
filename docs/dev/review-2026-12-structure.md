# Structure review (December 2026)

Fifteen questions about how the code is organised, from a static scan of 2026-12-13, checked against
the code and answered here. The financial and performance review is `review-2026-12.md`.

Checked again on 2026-12-26: some numbers were wrong, and three questions are only partly settled
(7, 12 and 14). What remains is under [Left to do](#left-to-do).

## Outcome

| # | Question | Outcome |
|---|---|---|
| 1 | Import loop: financial, student fees, charge scheduler, settings | **Done.** What closed the loop moved to services (`settingsStore`, `cashRule`, `financialEvents`). |
| 2 | Fee rules, SQL and IPC in `studentFeeHandlers.js` | **Done.** The rules are in `services/fees/`; `feeRules.js` needs no database. The handler file only declares channels. |
| 3 | `StudentFeesTab.jsx`, one component | **Done.** The list, and one hook and component per dialog, in `components/financial/studentFees/`. |
| 4 | `age.js` in the main process and in the renderer | **Kept.** The two files give the same age, and `tests/renderer/utils/age.spec.js` fails if they stop. The main process decides; the screens only display. A module shared by both builds is more machinery than 50 lines are worth. |
| 5 | `SettingsPage.jsx`, `settingsHandlers.js` | **Done.** One component per tab; the age groups have their own handlers. |
| 6 | `StudentFormModal.jsx`, highest complexity | **Done.** It came from repeated field markup and sections per age. One shared field, one component per section, one hook. |
| 7 | `StudentsPage.jsx`, `registerStudentHandlers` | **Done** for the page (filters, table, `usePagedList`). **Not done** for the handlers: their queries and rules are still in `studentHandlers.js`. `EnrollmentModal` is long but simple: kept. |
| 8 | `importManager.js` | **Done.** One module per sheet in `excelImport/`; the restore in `backupRestore/`. |
| 9 | `exportManager.js` | **Done.** Reading, wording and one module per file format, in `export/`. |
| 10 | `financialHandlers.js`, `TransactionModal.jsx` | **Done.** The rules, and the saving of a transaction, are in `services/finance/`; the form's rules are plain functions. The queries of the lists, the dashboard, the accounts and the in-kind categories stay in the handler file. |
| 11 | No data-access layer | **Not pursued.** See below. |
| 12 | Dependencies pointing the wrong way | **Done** for the handlers: only `index.js` and the handlers import them. **Not done** for the database code: `src/db` still imports four helpers of `src/main`. |
| 13 | Loop between `db.js` and the seeder | **Done.** The surahs and hizbs are in `quranReference.js`. |
| 14 | Repeated code in the list pages | **Done** where it had a cost: `usePagedList` and `useImportCompleted`. Tables and dialogs differ per page and stay. `ClassFormModal` is long but simple: kept. One copied function is left, `formatSchedule`. |
| 15 | `register*Handlers` functions | **Kept.** They are lists of channels: 135 handlers, half of them of 13 lines or fewer. The longest is `students:update`, 143 lines. |

`tests/architecture.spec.js` fails if an import loop, or an import of a handler from outside
`index.js` and the handlers, comes back.

## Sizes

| File | 1.4.4 | 1.5.0 |
|---|---|---|
| `main/handlers/studentFeeHandlers.js` | 2,683 | 320 |
| `main/importManager.js` | 2,184 | 177 |
| `main/exportManager.js` | 1,764 | 22 |
| `main/handlers/financialHandlers.js` | 1,135 | 681 |
| `main/handlers/settingsHandlers.js` | 634 | 305 |
| `main/handlers/studentHandlers.js` | 690 | 699 |
| `components/financial/StudentFeesTab.jsx` | 1,379 | 307 |
| `components/StudentFormModal.jsx` | 659 | 75 |
| `components/financial/TransactionModal.jsx` | 455 | 252 |
| `pages/StudentsPage.jsx` | 740 | 245 |
| `pages/SettingsPage.jsx` | 701 | 193 |

The code moved to other files rather than disappearing. What is gained is that a rule has one place,
and can be read and tested without the rest.

## Left to do

None of this is a bug.

| What | Where |
|---|---|
| The student handlers hold their queries and rules (7) | `students:update` (143 lines), `students:add` (94) and `students:get` (92), in `studentHandlers.js`. The fee handlers were the same before their rules moved to `services/fees/`. |
| The database code imports helpers of the main process (12) | `db.js`, `quranReference.js` and `seederFunctions.js` import `logger`, `keyManager`, `utils/dates` or `utils/searchKey`. There is no loop: none of the four leads to the database or to a handler. |
| A function is copied (14) | `formatSchedule`, the same 23 lines in `ClassDetailsModal.jsx` and `ClassesPage.jsx`. |
| Three functions have many branches (8, 9, 10) | See the table below. |

Complexity, as counted by ESLint's `complexity` rule; every other function is at 26 or below:

| Function | 1.4.4 | 1.5.0 |
|---|---|---|
| `fetchExportData`, `main/export/exportData.js` | 33 | 33 |
| `TransactionModal`, `components/financial/TransactionModal.jsx` | 38 | 32 |
| `processTransactionRow`, `main/excelImport/transactionRow.js` | 24 | 31 |

## Why no data-access layer (11)

Putting every query behind one repository per table would touch most of the main process for no change
a user sees. The expected gains are mostly there already: the money rules can be tested without the
IPC layer, and the database tests run on the real encrypted SQLite. A second application on the same
data would be the reason to do it; the web version is out of scope. Until then: new rules and their
queries go in `services/`, not in handlers.

## How behaviour was checked

- **Main process:** functions were moved by script and their syntax trees compared with the originals.
- **Screens:** the student form, settings, students and transaction screens were rendered next to the
  old ones and driven through the same steps; the markup and the calls to the main process had to be
  identical. The differences kept on purpose are the fixes in `CHANGELOG.md`.
- **Everything:** lint, unit tests, database tests and the end-to-end suite.

## Open

- What still waits for a decision on fees and accounts is in `review-2026-12.md`, under
  "Decisions for the maintainer". What the association decided on 24 December is in
  `review-2026-12-release-1.5.0.md`.
- The student form shows the guardian fields for ages 5 to 13 only, although a student can be 4 years
  old: is that intended?
