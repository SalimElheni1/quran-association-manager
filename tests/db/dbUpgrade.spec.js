// Databases written by earlier versions of the app must still open, with their data:
// - 1.0.x used plain sqlite3: the file is not encrypted;
// - 1.0.2-beta to 1.2.1 used @journeyapps/sqlcipher: the file is in SQLCipher 4 format;
// - from 1.2.2 the app uses better-sqlite3-multiple-ciphers, whose own format is ChaCha20.
// Each test builds a full app database, converts it to the older format with the same key,
// then opens it the way the app does at startup.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3-multiple-ciphers');
const { assertInsideTmpdir } = require('./helpers/realDb');

const KEY = 'c3'.repeat(32);
jest.mock('../../src/main/keyManager', () => ({
  ...jest.requireActual('../../src/main/keyManager'),
  getDbKey: () => 'c3'.repeat(32),
}));

const PLAINTEXT_HEADER = 'SQLite format 3\u0000';
const header = (file) => fs.readFileSync(file).subarray(0, 16).toString('latin1');

/** Re-encrypts the closed app database at `file` with `configure` (or decrypts it). */
function convert(file, configure) {
  const raw = new Database(file);
  raw.pragma(`key = '${KEY}'`);
  configure(raw);
  raw.close();
}

/** Whether `file` opens as a SQLCipher database of the given compatibility version. */
function opensAsSqlcipher(file, legacy) {
  const raw = new Database(file, { fileMustExist: true });
  try {
    raw.pragma("cipher='sqlcipher'");
    raw.pragma(`legacy=${legacy}`);
    raw.pragma(`key = '${KEY}'`);
    raw.prepare('SELECT count(*) FROM sqlite_master').get();
    return true;
  } catch {
    return false;
  } finally {
    raw.close();
  }
}

describe('opening a database written by an earlier version', () => {
  let electron;
  let db;
  let dir;
  let dbPath;

  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    electron = require('electron');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qbm-db-upgrade-'));
    electron.__setUserDataDir(dir);
    db = require('../../src/db/db');
    dbPath = db.getDatabasePath();
    assertInsideTmpdir(dbPath);

    // A database of the current version, with one student.
    await db.initializeDatabase();
    await db.runQuery(
      "INSERT INTO students (name, gender, status) VALUES ('طالب قديم', 'Male', 'active')",
    );
    await db.closeDatabase();
  });

  afterEach(async () => {
    await db.closeDatabase();
    electron.__setUserDataDir(null);
    fs.rmSync(dir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  const expectStudentKept = async () => {
    await db.initializeDatabase();
    expect(db.isDbOpen()).toBe(true);
    const row = await db.getQuery("SELECT name FROM students WHERE name = 'طالب قديم'");
    expect(row).toEqual({ name: 'طالب قديم' });
  };

  it('encrypts a plaintext database (1.0.x) and keeps its data', async () => {
    convert(dbPath, (raw) => raw.pragma("rekey = ''"));
    expect(header(dbPath)).toBe(PLAINTEXT_HEADER);

    await expectStudentKept();

    expect(header(dbPath)).not.toBe(PLAINTEXT_HEADER);
  });

  it.each([
    ['SQLCipher 4 (1.0.2-beta to 1.2.1)', 4],
    ['SQLCipher 3', 3],
  ])('opens a %s database, keeps its data and converts it', async (_label, legacy) => {
    // Through plaintext, with the page size of that SQLCipher version (1024 bytes for 3).
    convert(dbPath, (raw) => raw.pragma("rekey = ''"));
    const raw = new Database(dbPath);
    raw.pragma('journal_mode = DELETE');
    if (legacy === 3) {
      raw.pragma('page_size = 1024');
      raw.exec('VACUUM');
    }
    raw.pragma("cipher='sqlcipher'");
    raw.pragma(`legacy=${legacy}`);
    raw.pragma(`rekey = '${KEY}'`);
    raw.close();
    expect(opensAsSqlcipher(dbPath, legacy)).toBe(true);

    await expectStudentKept();
    await db.closeDatabase();

    // Converted to the app's own format: it opens again without any fallback...
    expect(opensAsSqlcipher(dbPath, legacy)).toBe(false);
    await expectStudentKept();
    // ...and the file as it was is kept next to it.
    const kept = fs.readdirSync(dir).filter((f) => f.includes(`sqlcipher-v${legacy}`));
    expect(kept).toHaveLength(1);
    expect(opensAsSqlcipher(path.join(dir, kept[0]), legacy)).toBe(true);
  });

  it('still refuses a database that no known format opens with the key', async () => {
    convert(dbPath, (raw) => raw.pragma(`rekey = '${'d4'.repeat(32)}'`));

    await expect(db.initializeDatabase()).rejects.toThrow(
      'تعذر فتح قاعدة البيانات: ملفها تالف أو مفتاحها غير صحيح.',
    );
    expect(fs.readdirSync(dir).filter((f) => f.includes('sqlcipher-v'))).toHaveLength(0);
  });
});
