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
- [x] Main process read: start-up, security, IPC, sessions, keys, backups, restore, all handlers
      and services, exports, Excel import.
- [x] First database checks: backup key, failed backups, billing after changes.
- [ ] Excel import with messy files.
- [ ] Remaining money and people suspects.
- [ ] Screens (`src/renderer`).
- [ ] Real-world end-to-end run and a multi-year data set with money invariants.
- [ ] Missing tests, then the final report.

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

### Backups

- **critical — a backup protection key made of digits only does not work.** Saving `98765432`
  reports success, but `getSetting`/`getAllSettings` turn every setting that looks like a number
  into a Number (`src/main/services/settingsStore.js:43`), and the key's readers expect text.
  - The settings screen then says no key is set, and «reveal» finds none.
  - A manual backup reports success but is encrypted with this computer's own key, so it can't be
    restored on another computer with the protection key.
  - Every scheduled backup fails: «The "key" argument must be of type string».
- **high — a failed backup counts as a backup.** A failure is stored with the time of the attempt
  (`src/main/backupManager.js`), and neither the scheduler nor the reminder looks at `success`.
  After one failure a weekly backup is not tried again for 7 days, a monthly one for 30. In 60
  days of failing daily backups the reminder was shown on none of them.
- **medium — a backup is written straight over its target.** When the disk fills up while a backup
  replaces an existing file, a good 7,191-byte backup becomes a broken 100-byte one.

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
