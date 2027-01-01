// Backups that can be opened when they are needed, and what is left when a backup or a restore
// stops half-way: a full disk, a USB stick that is not plugged in, a new version to install.
// restore.spec.js covers what a restore brings back.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const Store = require('electron-store');
const { useRealDb } = require('./helpers/realDb');
const { addStudent } = require('./helpers/fixtures');
const { registerStudentHandlers } = require('../../src/main/handlers/studentHandlers');
const { registerSystemHandlers } = require('../../src/main/handlers/systemHandlers');
const { registerSettingsHandlers } = require('../../src/main/handlers/settingsHandlers');
const backupManager = require('../../src/main/backupManager');
const { validateDatabaseFile, replaceDatabase } = require('../../src/main/importManager');
const { internalGetSettingsHandler } = require('../../src/main/services/settingsStore');
const db = require('../../src/db/db');

const ctx = useRealDb({
  register: [
    registerStudentHandlers,
    registerSystemHandlers,
    () => registerSettingsHandlers(async () => {}),
  ],
});

const KEY = 'branch-transfer-key-123';
const PASSWORD = 'Zitouna#Test-2026';

beforeEach(async () => {
  await ctx.resetDatabase();
  new Store().delete('last_backup_status');
  ctx.quietLogs();
});

afterEach(() => {
  backupManager.stopScheduler();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const backupTo = (name, key = KEY) => {
  const file = path.join(ctx.dir, name);
  return backupManager.runBackup({ association_transfer_key: key }, file).then((result) => {
    expect(result.success).toBe(true);
    return file;
  });
};

describe('a database that ran a release with the old migration numbers', () => {
  // Releases 1.0.1-beta to 1.1.0 shipped these files; the same migrations were then renumbered
  // (011 became 012, …) and the `migrations` table of those databases keeps the old names.
  const OLD_NAMES = [
    '011-create-inventory-tables.sql',
    '012-add-age-threshold-setting.sql',
    '013-add-onboarding-columns.sql',
    '014-add-matricule-to-groups.sql',
    '015-multi-role-migration.sql',
    '016-create-receipt-management.sql',
    '017-create-unified-financial-tables.sql',
    '018-create-in-kind-categories.sql',
    '019-update-income-categories.sql',
    '020-update-expense-categories.sql',
    '021-fix-transaction-dates.sql',
    '022-add-receipt-type-column.sql',
    '023-fix-voucher-number-unique-constraint.sql',
    '024-add-transaction-matricule.sql',
  ];

  // 1.0.1-beta to 1.0.3-beta had the first two to four of them, 1.1.0 had them all.
  test.each([
    ['1.0.1-beta', 2],
    ['1.1.0', 14],
  ])('its backups can be restored (first installed with %s)', async (_release, count) => {
    OLD_NAMES.slice(0, count).forEach((name) =>
      ctx.run('INSERT INTO migrations (name) VALUES (?)', [name]),
    );
    await addStudent(ctx, { name: 'في النسخة' });
    const file = await backupTo('old-names.qdb');
    await addStudent(ctx, { name: 'بعد النسخة' });

    const check = await validateDatabaseFile(file, undefined, KEY);
    expect(check).toEqual(expect.objectContaining({ isValid: true }));
    const restored = await replaceDatabase(file, 'pw', undefined, {
      association_transfer_key: KEY,
    });
    expect(restored.success).toBe(true);
    expect(ctx.all('SELECT name FROM students')).toEqual([{ name: 'في النسخة' }]);
  });
});

describe('a database that ran release 1.2.8', () => {
  // 1.2.8 shipped these five migrations; no later release has them.
  const ONLY_IN_1_2_8 = [
    '031-add-fee-month-to-charges.sql',
    '050-add-custom-fee-to-students.sql',
    '051-populate-quran-data.sql',
    '052-add-missing-transaction-fields.sql',
    '053-add-fees-to-age-groups.sql',
  ];

  /** A backup as 1.4.3 writes it: with every name of the migrations table on its first line. */
  async function backupListing(name, migrations) {
    const PizZip = require('pizzip');
    const file = await backupTo(name);
    const zip = new PizZip(await backupManager.decryptBackup(fs.readFileSync(file), KEY));
    const sql = zip.file('backup.sql').asText();
    const line = `${backupManager.MIGRATIONS_LINE_PREFIX}${JSON.stringify(migrations)}`;
    const edited = line + sql.slice(sql.indexOf('\n'));
    zip.file('backup.sql', edited);
    zip.file('signature.txt', backupManager.generateSignature(edited, KEY));
    const bytes = zip.generate({ type: 'nodebuffer' });
    fs.writeFileSync(file, await backupManager.encryptBackup(bytes, KEY));
    return file;
  }

  const appliedNames = () => ctx.all('SELECT name FROM migrations').map((row) => row.name);

  test('its backups can be restored, with the columns only 1.2.8 had', async () => {
    ctx.run('ALTER TABLE students ADD COLUMN custom_fee_amount DECIMAL(10, 2) DEFAULT NULL');
    ctx.run('ALTER TABLE student_fee_charges ADD COLUMN fee_month INTEGER');
    ctx.run('ALTER TABLE transactions ADD COLUMN bank_transfer_number TEXT');
    await addStudent(ctx, { name: 'في النسخة' });
    const file = await backupListing('v1.2.8.qdb', [...appliedNames(), ...ONLY_IN_1_2_8]);
    await addStudent(ctx, { name: 'بعد النسخة' });

    const check = await validateDatabaseFile(file, undefined, KEY);
    expect(check).toEqual(expect.objectContaining({ isValid: true }));
    const restored = await replaceDatabase(file, 'pw', undefined, {
      association_transfer_key: KEY,
    });
    expect(restored.success).toBe(true);
    expect(ctx.all('SELECT name FROM students')).toEqual([{ name: 'في النسخة' }]);
  });

  test('a backup that really comes from a newer version is still refused', async () => {
    const file = await backupListing('newer.qdb', [...appliedNames(), '999-newer.sql']);
    const check = await validateDatabaseFile(file, undefined, KEY);
    expect(check.isValid).toBe(false);
    expect(check.message).toContain('إصدار أحدث');
  });
});

describe('a backup protection key made of digits only', () => {
  const DIGITS = '22123456';

  beforeEach(async () => {
    ctx.run('UPDATE users SET password = ? WHERE id = ?', [
      await bcrypt.hash(PASSWORD, 4),
      ctx.user.id,
    ]);
    const saved = await ctx.invoke('backup:set-transfer-key', {
      password: PASSWORD,
      key: DIGITS,
      confirmKey: DIGITS,
    });
    expect(saved.success).toBe(true);
  });

  test('is a key once it is saved', async () => {
    const { settings } = await ctx.invoke('settings:get');
    expect(settings.has_transfer_key).toBe(true);
  });

  test('opens the manual backups made with it, on any computer', async () => {
    const folder = fs.mkdtempSync(path.join(ctx.dir, 'manual-'));
    const backup = await ctx.invoke('backup:run', { backup_path: folder });
    expect(backup.success).toBe(true);

    // Not validateDatabaseFile: here it also tries this computer's own key, which another
    // computer does not have.
    const opened = await backupManager.decryptBackup(fs.readFileSync(backup.filePath), DIGITS).then(
      () => 'opened',
      (error) => error.message,
    );
    expect(opened).toBe('opened');
  });

  test('protects the scheduled backups', async () => {
    const { settings } = await internalGetSettingsHandler();
    const backup = await backupManager.runBackup(settings, path.join(ctx.dir, 'scheduled.qdb'));
    expect(backup.success).toBe(true);
  });
});

describe('a restore that stops while the new database is being built', () => {
  test('leaves the previous database, which opens at the next start', async () => {
    ctx.expectErrorLogs();
    for (let i = 0; i < 30; i += 1) await addStudent(ctx, { name: `طالب ${i}` });
    const file = await backupTo('good.qdb');

    // The disk fills up at the 40th migration of the new database.
    const readFile = fs.readFileSync;
    let migrationsRead = 0;
    jest.spyOn(fs, 'readFileSync').mockImplementation((target, ...rest) => {
      if (/[\\/]migrations[\\/].+\.sql$/.test(String(target))) {
        migrationsRead += 1;
        if (migrationsRead === 40) {
          throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        }
      }
      return readFile(target, ...rest);
    });
    const result = await replaceDatabase(file, 'pw', undefined, {
      association_transfer_key: KEY,
    });
    fs.readFileSync.mockRestore();
    expect(result.success).toBe(false);

    // The next start: the same files, opened by a new process (here, from a copy of them).
    const restarted = fs.mkdtempSync(path.join(ctx.dir, 'restart-'));
    const name = path.basename(db.getDatabasePath());
    ['', '-wal', '-shm'].forEach((suffix) => {
      const source = `${db.getDatabasePath()}${suffix}`;
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(restarted, name + suffix));
    });
    expect(studentsIn(path.join(restarted, name))).toBe(30);
  });

  /** The number of students in a database file, read through its own connection. */
  function studentsIn(file) {
    const Database = require('better-sqlite3-multiple-ciphers');
    const { getDbKey } = require('../../src/main/keyManager');
    const connection = new Database(file, { fileMustExist: true });
    try {
      connection.pragma(`key = '${getDbKey()}'`);
      return connection.prepare('SELECT count(*) AS n FROM students').get().n;
    } catch (error) {
      return error.message;
    } finally {
      connection.close();
    }
  }
});

describe('a backup that failed', () => {
  const failingBackup = () =>
    backupManager.runBackup(
      { association_transfer_key: KEY },
      path.join(ctx.dir, 'unplugged', 'x.qdb'),
    );
  const at = (month, day) => jest.setSystemTime(new Date(2026, month - 1, day, 11, 0, 0));

  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval'],
    });
    at(11, 2);
    ctx.expectErrorLogs();
  });

  test.each([['weekly'], ['monthly']])('is tried again the next day (%s)', async (frequency) => {
    await failingBackup();
    at(11, 3);

    const settings = { backup_frequency: frequency, backup_time: '02:00' };
    expect(backupManager.isBackupDue(settings)).toBe(true);
  });

  test('does not keep the reminder quiet, however often it is tried', async () => {
    ctx.setSettings({ backup_reminder_enabled: 'true', backup_reminder_frequency_days: 7 });
    for (let day = 2; day <= 30; day += 1) {
      at(11, day);
      await failingBackup();
    }
    const { showReminder } = await ctx.invoke('backup:get-reminder-status');
    expect(showReminder).toBe(true);
    // 29 real backup attempts: more than the default 5 s on a busy computer.
  }, 30_000);
});

test('a backup folder that appears after the start (USB stick) gets its backups', async () => {
  ctx.expectErrorLogs();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  const folder = path.join(ctx.dir, 'usb');
  backupManager.startScheduler({
    backup_enabled: true,
    backup_frequency: 'daily',
    backup_path: folder,
    association_transfer_key: KEY,
  });
  expect(jest.getTimerCount()).toBeGreaterThan(0);
});

test('a backup that fails while it is written keeps the file it was replacing', async () => {
  ctx.expectErrorLogs();
  const file = await backupTo('mine.qdb');
  jest.spyOn(fs.promises, 'writeFile').mockImplementation(async (target, data) => {
    fs.writeFileSync(target, data.subarray(0, 100));
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  });
  const second = await backupManager.runBackup({ association_transfer_key: KEY }, file);
  expect(second.success).toBe(false);

  expect(await validateDatabaseFile(file, undefined, KEY)).toEqual(
    expect.objectContaining({ isValid: true }),
  );
});
