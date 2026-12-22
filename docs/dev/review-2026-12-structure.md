# Structure review (December 2026)

Fifteen questions about how the code is organised, from a static scan of 2026-12-13, checked against
the code and answered here. The financial and performance review is `review-2026-12.md`.

## Outcome

| # | Question | Outcome |
|---|---|---|
| 1 | Import loop: financial, student fees, charge scheduler, settings | **Done.** What closed the loop moved to services (`settingsStore`, `finance/cashRule`, `financialEvents`). |
| 2 | Fee rules, SQL and IPC in `studentFeeHandlers.js` | **Done.** The rules are in `services/fees/`; `feeRules.js` needs no database. The handler file only declares channels. |
| 3 | `StudentFeesTab.jsx`, one component | **Done.** The list, and one hook and component per dialog, in `components/financial/studentFees/`. |
| 4 | `age.js` in the main process and in the renderer | **Kept.** The two files give the same age, and `tests/renderer/utils/age.spec.js` fails if they stop. The main process decides; the screens only display. A module shared by both builds is more machinery than 50 lines are worth. |
| 5 | `SettingsPage.jsx`, `settingsHandlers.js` | **Done.** One component per tab; the age groups have their own handlers. |
| 6 | `StudentFormModal.jsx`, highest complexity | **Done.** It came from repeated field markup and sections per age. One shared field, one component per section, one hook. |
| 7 | `StudentsPage.jsx`, `registerStudentHandlers` | **Done** for the page (filters, table, `usePagedList`). `EnrollmentModal` is long but simple: kept. |
| 8 | `importManager.js` | **Done.** One module per sheet in `excelImport/`; the restore in `backupRestore/`. |
| 9 | `exportManager.js` | **Done.** Reading, wording and one module per file format, in `export/`. |
| 10 | `financialHandlers.js`, `TransactionModal.jsx` | **Done.** Rules and storage in `services/finance/`; the form's rules are plain functions. |
| 11 | No data-access layer | **Not pursued.** See below. |
| 12 | Dependencies pointing the wrong way | **Done.** Only `index.js` and the handlers import handlers. |
| 13 | Loop between `db.js` and the seeder | **Done.** The surahs and hizbs are in `quranReference.js`. |
| 14 | Repeated code in the list pages | **Done** where it had a cost: `usePagedList` and `useImportCompleted`. Tables and dialogs differ per page and stay. `ClassFormModal` is long but simple: kept. |
| 15 | `register*Handlers` functions | **Kept.** They are lists of channels: 78 handlers, median 18 lines, longest 94 (`auth:login`). |

`tests/architecture.spec.js` fails if an import loop, or an import of a handler from outside
`index.js` and the handlers, comes back.

## Sizes

| File | 1.4.4 | 1.5.0 |
|---|---|---|
| `main/handlers/studentFeeHandlers.js` | 2,683 | 320 |
| `main/importManager.js` | 2,184 | 177 |
| `main/exportManager.js` | 1,764 | 22 |
| `main/handlers/financialHandlers.js` | 1,135 | 659 |
| `main/handlers/settingsHandlers.js` | 634 | 305 |
| `components/financial/StudentFeesTab.jsx` | 1,379 | 307 |
| `components/StudentFormModal.jsx` | 659 | 75 |
| `components/financial/TransactionModal.jsx` | 455 | 244 |
| `pages/StudentsPage.jsx` | 740 | 249 |
| `pages/SettingsPage.jsx` | 701 | 186 |

The code moved to other files rather than disappearing. What is gained is that a rule has one place,
and can be read and tested without the rest.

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

- The fee questions waiting for the association are in `review-2026-12.md`.
- The student form shows the guardian fields for ages 5 to 13 only, although a student can be 4 years
  old: is that intended?
