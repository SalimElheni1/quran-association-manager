// What the user is told when the database does not open at start-up. Only a file SQLite cannot
// read is called damaged: whoever reads that restores a backup, and loses data if the file was fine
// and something else had failed. (A migration that fails: migrations.spec.js.)
const fs = require('fs');
const path = require('path');
const { useRealDb } = require('./helpers/realDb');
const db = require('../../src/db/db');
const { arabicReason } = require('../../src/main/utils/arabicMessages');

// The real driver, except while `mockDriverFailure` holds the code its loading fails with.
let mockDriverFailure = null;
jest.mock('better-sqlite3-multiple-ciphers', () => {
  const Driver = jest.requireActual('better-sqlite3-multiple-ciphers');
  return function Database(...args) {
    if (!mockDriverFailure) return new Driver(...args);
    throw Object.assign(new Error("Cannot load 'better_sqlite3.node'"), {
      code: mockDriverFailure,
    });
  };
});

const ctx = useRealDb();

const UNREADABLE = 'تعذر فتح قاعدة البيانات: ملفها تالف أو مفتاحها غير صحيح.';
const REINSTALL = 'ملفات البرنامج ناقصة أو محجوبة. أعد تثبيت البرنامج، ولن تتأثر بياناتك.';

/** The reason the start-up error box gives for a database that does not open. */
async function shownReason(opening) {
  try {
    await opening;
  } catch (error) {
    return arabicReason(error);
  }
  throw new Error('Expected the database not to open.');
}

beforeEach(async () => {
  await ctx.resetDatabase();
  await db.closeDatabase();
  ctx.expectErrorLogs();
});

afterEach(() => jest.restoreAllMocks());

test.each([
  ['emptied', (file) => fs.truncateSync(file, 0)],
  ['cut in half', (file) => fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2))],
  ['replaced by another file', (file) => fs.writeFileSync(file, 'not a database\n'.repeat(500))],
])('a database file that was %s is called damaged', async (_label, damage) => {
  damage(ctx.dbPath);

  expect(await shownReason(db.initializeDatabase())).toBe(UNREADABLE);
});

test('another cause keeps its own reason, and the database opens once it is gone', async () => {
  const readFile = fs.readFileSync;
  const readDir = fs.readdirSync;
  jest
    .spyOn(fs, 'readdirSync')
    .mockImplementation((dir, ...rest) =>
      path.basename(String(dir)) === 'migrations'
        ? [...readDir(dir, ...rest), '999-in-use.sql']
        : readDir(dir, ...rest),
    );
  jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...rest) => {
    if (!String(file).endsWith('999-in-use.sql')) return readFile(file, ...rest);
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
  });

  expect(await shownReason(db.initializeDatabase())).toBe(
    'الملف مفتوح في برنامج آخر. أغلقه ثم أعد المحاولة.',
  );

  jest.restoreAllMocks();
  await db.initializeDatabase();
  expect(db.isDbOpen()).toBe(true);
});

// MODULE_NOT_FOUND: the driver's file is gone (an antivirus removed it). ERR_DLOPEN_FAILED: it is
// there but does not load (damaged, or built for another platform).
test.each(['MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED'])(
  'a database driver that does not load (%s) asks to reinstall the app',
  async (code) => {
    mockDriverFailure = code;
    try {
      expect(await shownReason(db.initializeDatabase())).toBe(REINSTALL);
    } finally {
      mockDriverFailure = null;
    }
  },
);
