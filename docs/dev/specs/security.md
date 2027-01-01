# Security

How the app protects its data, as implemented. Procedures for staff (recovery, key rotation,
incidents) are in [security-runbook.md](../security-runbook.md). The app never updates on its own: an
administrator installs a new version from the About page, or by hand from the GitHub Releases page.

## Threat Model

The app runs offline on one shared office computer. What it protects: students' and staff's
personal data (names, birth dates, national IDs, phone numbers), financial records, and user
accounts. The main risks are:

- someone else using the computer, or a staff member reaching data outside their role;
- the database file or a backup being copied off the computer;
- a tampered backup or import file;
- content loaded into the window trying to reach Node.js or privileged IPC.

## Process Isolation

- The window runs with `nodeIntegration: false` and `contextIsolation: true`. The renderer can
  only call the named methods `preload.js` exposes on `window.electronAPI`; there is no generic
  `invoke`, no `fs` and no `require`.
- A Content Security Policy in `index.html` allows only the app's own scripts:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: safe-image:; font-src 'self' data:`.
  Inline styles stay allowed because react-toastify adds its style sheet to the page by itself:
  without them, its messages lose their look.
- The `safe-image://` protocol (branch logos) rejects `..`, NUL bytes and absolute paths and only
  serves files under the app's user-data and bundled `public` folders.
- `webviewTag` is disabled, and DevTools are off in the installed app (`devTools: !app.isPackaged`).
- The installed app has its Electron fuses set at packaging (`build/afterPack.js`): it cannot run
  as plain Node (`ELECTRON_RUN_AS_NODE`), read `NODE_OPTIONS` or take `--inspect`, and only loads
  its code from `app.asar`. It refuses to start with Chromium's `--remote-debugging-port`/`-pipe`
  (`startupGuard.js`). Without these, anyone at the computer could run code in the main process
  and skip every role check.

## Authentication

- **Passwords:** bcrypt hashes (cost 10). Wherever a password is set — first-run setup,
  `users:add`, `users:update`, the profile password change, and the forced change after a
  legacy-password login — it must be at least 6 characters and must not be in the bundled
  common-password list (`src/main/commonPasswords.js`, case-insensitive), with an Arabic message
  for each rule. The renderer (`src/renderer/utils/passwordPolicy.js`) repeats the length rule to
  fail fast; the main process is authoritative and also checks the common-password list. Logging in is unchanged: older passwords keep working;
  no forced reset.
- **Development exception:** a run from source with `QBM_RELAXED_PASSWORDS=1` in `.env` accepts
  any non-empty password except the legacy default `123456`, logs a warning at startup, and shows
  it under the password fields. The installed app ignores the variable (it never reads `.env`,
  and `isPolicyEnforced` returns true whenever `app.isPackaged`); so do the unit and e2e tests.
- **First run:** no default account is ever seeded; the first superadmin is created in the setup
  form (`auth:setup-superadmin`).
- **Lockout:** 5 failed logins for a username lock that username for 5 minutes (state kept in the
  main process store, per username); other accounts can still log in. An unknown username is
  checked against a dummy bcrypt hash, so it takes as long to refuse as a wrong password.
- **Inactive users** («غير نشط») cannot log in; their records are kept.
- **Sessions:** a successful login creates a session in the main process (`sessionManager.js`),
  tied to that window and expiring after 8 hours. A login with the legacy default password
  `123456` gives a session that can only change the password, read the profile and log out
  (`PASSWORD_CHANGE_CHANNELS` in `ipcSecurity.js`) until the new password is saved. It ends on logout, when the window closes, or
  when the app quits. The renderer holds the user's name and roles for display only.

## Authorization

`ipcSecurity.js` wraps every `ipcMain.handle` / `ipcMain.on` registration. For each call it:

1. checks the sender is the app window (exactly the built `dist/renderer/index.html` that
   `index.js` loads, any hash route included, or `http://localhost:3000` in development);
2. lets `PUBLIC_CHANNELS` through (login, first-run setup, version, logo);
3. otherwise requires a live session, and that one of the user's roles is allowed for the channel
   in `CHANNEL_ROLES`.

Roles (a user can hold several):

| Role | Scope |
|---|---|
| Superadmin | Everything, including user management, logs and database import |
| Administrator | Everything except user management, logs and database import |
| FinanceManager | Finances, student fees and financial reports; attendance; read access to inventory, students, teachers and classes |
| SessionSupervisor | Attendance; read access to students, teachers, classes and groups |

`students:getById` gives roles that only read students (FinanceManager, SessionSupervisor) the
fields the student details view shows; health conditions, emergency contacts, sponsors and family
links go only to the roles that edit students.

The exact matrix per channel is in [api.md](api.md). The renderer mirrors it
(`utils/permissions.js`) only to hide what a user cannot use; hiding is not the protection.

## Data Protection

- **Database:** SQLite encrypted with SQLite3 Multiple Ciphers (SQLCipher compatible), through
  `better-sqlite3-multiple-ciphers`.
- **Keys:** the database key is 32 random bytes generated per installation and stored as a
  64-character hex string, protected by the OS through Electron's `safeStorage` (DPAPI on Windows,
  Keychain on macOS, libsecret on Linux). When `safeStorage` is unavailable, the key is stored in
  a plaintext file with owner-only permissions (`0o600`). `keyManager.validateHexKey` accepts only
  64 hex characters; `db.js` refuses an invalid key before the file is opened, and every PRAGMA
  `key` / `rekey` goes through `applyKeyPragma`, which validates it again. Logins sign no token:
  the session lives in the main process (`sessionManager`, 8 hours), and the `jwt_secret` older
  versions kept in electron-store is deleted at startup. A copied database file is useless
  without that OS account or key file.
- **Backups:** `.qdb` files encrypted with AES-256-GCM, whose authentication tag makes a modified
  file fail to restore. The key is stretched with PBKDF2-SHA256, 600,000 rounds, written in a
  `QDB2` header (backups from 1.3.0 to 1.4.x have no header and 100,000 rounds; they still open;
  a file asking for more than 5,000,000 rounds is refused). Stretching runs on libuv's thread pool,
  so the window does not freeze. The key is the association transfer key
  (so another branch computer can restore it), otherwise this computer's database key.
  Older SQL-script backups carry an HMAC-SHA256 signature that is checked on import.
- **Association transfer key («رمز حماية النسخ الاحتياطية»):** chosen at first-run setup
  (`auth:setup-superadmin`, required: 8+ characters, confirmed, different from the password —
  `src/main/transferKeyPolicy.js`). An install without one asks its Superadmin after login, with a
  prompt that cannot be dismissed. The key never reaches the window: `settings:get` returns only
  `has_transfer_key`, `settings:update` ignores the key, and manual backups and restores read it
  from the settings table in the main process. The Superadmin reveals it
  (`backup:reveal-transfer-key`, shown for 30 seconds) or changes it (`backup:set-transfer-key`)
  only after typing their password again; other roles see only whether it is set.
- **Database key rotation:** no longer offered in the UI (removed 2026-10-02: the
  database key is automatic and never handled by staff, and a rotation logged everyone out).
  `db.rotateDatabaseKey` and the startup recovery of an interrupted rotation (pending key finished
  or discarded) are kept.
- **Backup folder (`backupManager.validateBackupPath`):** only an absolute, existing,
  writable folder without NUL characters. Otherwise a scheduled backup is skipped and tried again
  every hour (the folder may be a USB stick; with a relative path the scheduler does not start), a
  manual backup returns the Arabic reason, and the safety copy before a restore is skipped with a
  warning.
- **Restore** needs the logged-in user's password. The saved transfer key is tried
  automatically; a key is typed only for a backup made with another key (e.g. before a change).
  The whole file is read and checked before anything changes. A backup from before 1.3.0 (a plain
  ZIP, neither encrypted nor signed) is restored only after the user accepts a warning. Only
  `INSERT`/`REPLACE INTO` rows of tables the app already has are run (never schema changes,
  `ATTACH`, triggers, `PRAGMA`, `INSERT ... SELECT` or the `migrations` table). The current
  database is moved to `quran_assoc_manager.sqlite.pre-restore`. The new database gets the schema
  the backup was made with (the migrations listed on the first line of its SQL; today's schema
  for a backup from before that line existed), the rows are imported in one transaction, then the
  later migrations run on them, as an upgrade would. A backup that lists a migration this version
  does not have was made by a newer version and is refused; the 14 names that 1.0.1-beta to 1.1.0
  gave to migrations renumbered since are known (`renumberedMigrations.js`). If anything fails the
  previous database is put back and opened again; after a successful restore it stays there until
  the next one.

## Input Handling

- All SQL uses `?` parameters. Dynamic column lists (updates, imports) are built only from
  whitelists of known columns.
- Inputs that create or change records are validated with Joi (`validationSchemas.js`,
  `settingsValidation.js`) and unknown fields are stripped.
- Excel imports map known Arabic headers to known columns (`importConstants.js`). Each sheet
  needs the roles of the channel that writes its records (`SHEET_WRITE_CHANNELS` in
  `importManager.js`, roles from `CHANNEL_ROLES`): only the Superadmin imports users, only
  Superadmin/Administrator import students, teachers, classes, groups and inventory. A users sheet
  can only give the four known roles and cannot take the last active Superadmin's role away;
  imported accounts get a random password from `crypto`.
- Every IPC channel has an argument schema (`CHANNEL_ARG_SCHEMAS` in `ipcValidation.js`, one Joi
  schema per positional argument, matching `preload.js`). The guard checks it after the session and
  role checks and before the handler: wrong types, missing ids, extra arguments or a non-object
  payload are refused with «بيانات غير صالحة.», and the log names the channel and the failed rule,
  never the values. Handlers still validate payload contents with their own schemas.

## Window Navigation

`navigationGuard.js` hardens the `BrowserWindow`'s `webContents`:

- `window.open` / `target="_blank"` is always denied inside Electron; allowlisted external URLs
  are handed to the system browser instead.
- `will-navigate` and `will-redirect` are allowed only for internal URLs (the app's own page:
  `http://localhost:3000` in development, `dist/renderer/index.html` otherwise); allowlisted
  external URLs (exact hosts: `mailto:`, `github.com`, `www.github.com`, `linkedin.com`,
  `www.linkedin.com`, `wa.me`, `api.whatsapp.com`; no credentials in the URL) are opened in the
  system browser; anything else is blocked and logged.

## Errors and Logs

- Handlers log the technical error and send the renderer a short Arabic message, not a stack
  trace or SQL. A SQLite error a handler lets through is caught by the IPC guard
  (`ipcSecurity.runHandler`): it is logged with the channel name, and the window gets
  `ERRORS.DATABASE` («تعذر إتمام العملية بسبب خطأ في قاعدة البيانات…»).
- `logger.js` writes `app-logs.txt` in the user-data folder and redacts any field whose name
  matches `pass`, `password`, `token`, `secret`, `transfer_key`, `national_id`, `credit` or `card`,
  in objects and in text that already holds JSON (`"password": "..."` inside a message). Neither
  the database key nor a hash of it is ever logged.

## Development Rules

- Never expose Node.js modules or a generic IPC `invoke` through the preload script.
- Add every new channel to `CHANNEL_ROLES`; keep `PUBLIC_CHANNELS` to what the login screen needs.
- Validate input in the main process even when the form already does.
- Keep secrets out of the repository; `.env` is for development only and is ignored by git.
- Run `npm audit` before a release and update vulnerable dependencies.

## Reporting a Vulnerability

Email the maintainer at elheni.selim@gmail.com rather than opening a public issue.
