const Database = require('better-sqlite3-multiple-ciphers');
const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');
const { app } = require('electron'); // <-- Import `app` from Electron
const schema = require('./schema');
const { seedSurahs, seedHizbs } = require('./quranReference');
const {
  getDbKey,
  getDbSalt,
  validateHexKey,
  generateDbKey,
  getPendingDbKey,
  setPendingDbKey,
  promotePendingDbKey,
  clearPendingDbKey,
} = require('../main/keyManager');
const { log, error: logError, warn: logWarn } = require('../main/logger');
const { searchKey } = require('../main/utils/searchKey');

// --- Refactor: `db` is now a better-sqlite3 instance ---
let db; // This will hold our database connection object

// Helper function to get database file path
function getDatabasePath() {
  // Check if running in Electron or a plain Node.js script
  const isElectron = 'electron' in process.versions;

  let dbPath;

  if (isElectron && app) {
    // In Electron, use the reliable app.getPath('userData')
    const userDataPath = app.getPath('userData');
    if (!fs.existsSync(userDataPath)) {
      fs.mkdirSync(userDataPath, { recursive: true });
    }
    dbPath = path.join(userDataPath, 'quran_assoc_manager.sqlite');
  } else {
    // In a script (like the seeder), use a local path.
    // The .db directory will be created in the project root.
    const localDbDir = path.join(__dirname, '..', '..', '.db');
    if (!fs.existsSync(localDbDir)) {
      fs.mkdirSync(localDbDir, { recursive: true });
    }
    dbPath = path.join(localDbDir, 'quran_assoc_manager.sqlite');
    console.log(`Running in Node.js script, using local DB path: ${dbPath}`);
  }

  return dbPath;
}

/**
 * Checks whether a Superadmin user already exists.
 * SEC-04: no default credentials are ever seeded; the first superadmin is
 * created through the first-run setup flow (auth:setup-superadmin).
 * @returns {Promise<boolean>} True when at least one Superadmin exists.
 */
async function hasSuperadmin() {
  try {
    const existingAdmin = await getQuery(`
      SELECT u.id FROM users u
      JOIN user_roles ur ON u.id = ur.user_id
      JOIN roles r ON ur.role_id = r.id
      WHERE r.name = 'Superadmin' AND u.deleted_at IS NULL
    `);
    return !!existingAdmin;
  } catch (error) {
    logError('Failed to check for existing superadmin:', error);
    throw error;
  }
}

/**
 * Creates the first Superadmin user with the given credentials.
 * Used exclusively by the first-run setup flow (SEC-04). The password must
 * already be hashed by the caller.
 * @param {string} username - The chosen username (must be unique).
 * @param {string} hashedPassword - The bcrypt-hashed password.
 * @returns {Promise<{id: number, username: string}>} The created user.
 */
async function createSuperadminUser(username, hashedPassword) {
  const existing = await getQuery('SELECT id FROM users WHERE username = ?', [username]);
  if (existing) {
    throw new Error('اسم المستخدم هذا موجود مسبقاً. الرجاء اختيار اسم آخر.');
  }

  const result = await runQuery(
    'INSERT INTO users (username, password, first_name, last_name, email) VALUES (?, ?, ?, ?, ?)',
    [username, hashedPassword, 'Super', 'Admin', `${username}@local.local`],
  );

  if (!result.id) {
    throw new Error('فشل إنشاء المستخدم.');
  }

  // Same 4-digit form as matriculeService (U-0001); the user validation only accepts that.
  const matricule = `U-${result.id.toString().padStart(4, '0')}`;
  await runQuery('UPDATE users SET matricule = ? WHERE id = ?', [matricule, result.id]);

  const superadminRole = await getQuery("SELECT id FROM roles WHERE name = 'Superadmin'");
  if (superadminRole) {
    await runQuery('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [
      result.id,
      superadminRole.id,
    ]);
  } else {
    const roleResult = await runQuery("INSERT INTO roles (name) VALUES ('Superadmin')");
    await runQuery('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [
      result.id,
      roleResult.id,
    ]);
  }

  log(`Superadmin created successfully: ${username}`);
  return { id: result.id, username };
}

/**
 * Checks if a database file is encrypted.
 * @param {string} filePath Path to the database file.
 * @returns {boolean} True if the file is encrypted or does not exist.
 */
function isDbEncrypted(filePath) {
  if (!fs.existsSync(filePath)) {
    return true; // A new DB will be created as encrypted.
  }
  // A plaintext SQLite DB starts with 'SQLite format 3\0'. An encrypted one will not.
  try {
    const buffer = Buffer.alloc(16);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, 16, 0);
    fs.closeSync(fd);
    return buffer.toString('utf8', 0, 16) !== 'SQLite format 3\u0000';
  } catch (err) {
    logError('Error checking if DB is encrypted:', err);
    return false;
  }
}

/**
 * Sets the SQLCipher `key` or `rekey` PRAGMA. The key is validated first (64 hex characters),
 * so nothing but a hex string ever reaches the PRAGMA text.
 * @param {import('better-sqlite3-multiple-ciphers').Database} database
 * @param {'key'|'rekey'} pragmaName
 * @param {string} key
 */
function applyKeyPragma(database, pragmaName, key) {
  validateHexKey(key);
  database.pragma(`${pragmaName} = '${key}'`);
}

/**
 * Whether `key` opens the database file at `dbPath` (a separate, short-lived connection).
 * @returns {boolean}
 */
function openWithKey(dbPath, key) {
  let probe;
  try {
    probe = new Database(dbPath, { fileMustExist: true });
    applyKeyPragma(probe, 'key', key);
    probe.prepare('SELECT count(*) FROM sqlite_master').get();
    return true;
  } catch {
    return false;
  } finally {
    if (probe) probe.close();
  }
}

/**
 * SEC-017: re-encrypts the open database with a new random key.
 * Crash-safe order: the new key is stored as pending, the file is re-keyed (SQLite3MultipleCiphers
 * cannot re-key in WAL mode, so the journal is switched to DELETE for the duration), the new key
 * is verified with a second connection, and only then becomes the live key. initializeDatabase
 * finishes or discards a rotation that was interrupted.
 * Callers must make sure backups do not depend on the old key (the association transfer key is
 * set) and must re-derive the JWT secret and end every session afterwards.
 * No screen offers this any more (the database key stays automatic and invisible); it is kept,
 * with its tests, together with the recovery of interrupted rotations in initializeDatabase.
 * @returns {Promise<void>}
 */
async function rotateDatabaseKey() {
  if (!db || !db.open) throw new Error('Database is not open.');
  const dbPath = getDatabasePath();
  const newKey = generateDbKey();
  setPendingDbKey(newKey);
  try {
    db.pragma('journal_mode = DELETE');
    applyKeyPragma(db, 'rekey', newKey);
  } catch (rekeyError) {
    clearPendingDbKey();
    db.pragma('journal_mode = WAL');
    throw rekeyError;
  }
  if (!openWithKey(dbPath, newKey)) {
    // The file may already use the new key: keep it pending so the next start can recover.
    throw new Error('The database could not be opened with the new key after re-keying.');
  }
  promotePendingDbKey();
  db.pragma('journal_mode = WAL');
  log('[DB_LOG] Database encryption key rotated.');
}

/**
 * Migrates a plaintext SQLite database to an encrypted database.
 * @param {string} dbPath The path to the database file.
 * @param {string} key The encryption key.
 */
async function migrateToEncrypted(dbPath, key) {
  log('Plaintext database detected. Starting migration to encrypted format...');

  // Implementation for better-sqlite3-multiple-ciphers rekey/migration
  // Basic strategy: open plaintext, rekey it.
  try {
    const tempDb = new Database(dbPath);
    // In improved-sqlite3-multiple-ciphers (sqlite3mc), we can typically just attach and rekey,
    // or if the library supports it, use standard sqlcipher_export if compatible.
    // However, simplest valid approach with sqlite3mc often is:
    // 1. Open as plaintext.
    // 2. PRAGMA rekey = 'key';

    // Note: older better-sqlite3 bindings didn't support rekey easily.
    // better-sqlite3-multiple-ciphers supports the "rekey" pragma for SQLCipher.

    log('Applying rekey pragma...');
    applyKeyPragma(tempDb, 'rekey', key);
    // Force a write to ensure encryption is applied? VACUUM is often good practice.
    tempDb.exec('VACUUM');
    tempDb.close();

    log('Database migration completed successfully.');
  } catch (err) {
    logError('Migration failed:', err);
    throw err;
  }
}

// The cipher better-sqlite3-multiple-ciphers uses when none is chosen: every database this
// driver has created is in it.
const APP_CIPHER = 'chacha20';
// SQLCipher versions to try, newest first: @journeyapps/sqlcipher 5 wrote SQLCipher 4.
const SQLCIPHER_VERSIONS = [4, 3];

/**
 * Opens `dbPath` as a SQLCipher database (as 1.0.2-beta to 1.2.1 wrote it) with `key`, keeps
 * a copy of the file as it is, and re-encrypts it in the app's own cipher with the same key.
 * @returns {boolean} false, changing nothing, when no SQLCipher version opens it with the key.
 */
function convertSqlcipherDatabase(dbPath, key) {
  const openAsSqlcipher = (version) => {
    const conn = new Database(dbPath, { fileMustExist: true });
    try {
      conn.pragma("cipher = 'sqlcipher'");
      conn.pragma(`legacy = ${version}`);
      applyKeyPragma(conn, 'key', key);
      conn.prepare('SELECT count(*) FROM sqlite_master').get();
      return conn;
    } catch {
      conn.close();
      return null;
    }
  };

  for (const version of SQLCIPHER_VERSIONS) {
    let conn = openAsSqlcipher(version);
    if (!conn) continue;
    log(`[DB_LOG] SQLCipher ${version} database found; converting it to the app's format.`);
    // Everything in one file, then a copy of it as it is.
    conn.pragma('wal_checkpoint(TRUNCATE)');
    conn.close();
    const keptPath = `${dbPath}.sqlcipher-v${version}-${Date.now()}.bak`;
    fs.copyFileSync(dbPath, keptPath);
    log(`[DB_LOG] The database as it was is kept in ${path.basename(keptPath)}.`);

    conn = openAsSqlcipher(version);
    try {
      conn.pragma(`cipher = '${APP_CIPHER}'`);
      applyKeyPragma(conn, 'rekey', key);
    } finally {
      conn.close();
    }
    log('[DB_LOG] SQLCipher database converted.');
    return true;
  }
  return false;
}

// An "ALTER TABLE t ADD [COLUMN] c ..." statement of a migration file.
const ADD_COLUMN_STATEMENT =
  /ALTER\s+TABLE\s+["`]?(\w+)["`]?\s+ADD\s+(?:COLUMN\s+)?["`]?(\w+)["`]?[^;]*;?/gi;

/**
 * The migration's SQL without the ADD COLUMN statements whose column the table already has (a
 * column added by an earlier migration too, or by hand), so the rest of the file still runs. Any
 * other error fails the migration: a migration is only recorded once all of it ran.
 * @param {string} migrationSql
 * @returns {string}
 */
function withoutExistingColumns(migrationSql) {
  return migrationSql.replace(ADD_COLUMN_STATEMENT, (statement, table, column) => {
    const columns = db.prepare(`PRAGMA table_info("${table}")`).all();
    if (!columns.some((c) => c.name === column)) return statement;
    logWarn(`Migration: ${table}.${column} already exists; its ADD COLUMN is skipped.`);
    return `-- ${table}.${column} already exists\n`;
  });
}

/** Logs the rows whose foreign keys point nowhere (migrations run with the checks off). */
function reportForeignKeyProblems() {
  const problems = db.pragma('foreign_key_check');
  if (problems.length === 0) return;
  const byTable = {};
  problems.forEach(({ table, parent }) => {
    const key = `${table} -> ${parent}`;
    byTable[key] = (byTable[key] || 0) + 1;
  });
  logWarn('[DB_LOG] Rows with a broken foreign key after the migrations:', byTable);
}

// One monthly charge per student and billing month; one registration fee (ANNUAL) and one class
// year (CLASS_YEAR) per student and academic year. Cancelled charges count too: the charge
// generators treat them as there, and restoring the student brings them back.
const FEE_CHARGE_UNIQUE_INDEXES = {
  uq_fee_charges_monthly:
    "ON student_fee_charges(student_id, billing_month) WHERE fee_type = 'MONTHLY'",
  uq_fee_charges_annual:
    "ON student_fee_charges(student_id, academic_year) WHERE fee_type = 'ANNUAL'",
  uq_fee_charges_class_year:
    "ON student_fee_charges(student_id, academic_year) WHERE fee_type = 'CLASS_YEAR'",
};

/**
 * Creates the fee charge unique indexes the data allows. A database that still holds duplicate
 * charges from before them keeps working without the index; it is created at the first start
 * after the duplicates are gone. Never throws: start-up must not depend on it.
 */
function ensureFeeChargeUniqueness() {
  Object.entries(FEE_CHARGE_UNIQUE_INDEXES).forEach(([name, target]) => {
    try {
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${name} ${target}`);
    } catch (error) {
      logWarn(
        `[DB_LOG] ${name} not created: the database holds duplicate fee charges.`,
        error.message,
      );
    }
  });
}

/** Removes the fee charge unique indexes, for rows that may come from before them (restore). */
function dropFeeChargeUniqueness() {
  Object.keys(FEE_CHARGE_UNIQUE_INDEXES).forEach((name) => db.exec(`DROP INDEX IF EXISTS ${name}`));
}

// What the user reads when the database does not open. Only a file SQLite cannot read is called
// damaged: whoever reads that restores a backup, and loses data if the file was fine.
const UNREADABLE_DATABASE_MESSAGE = 'تعذر فتح قاعدة البيانات: ملفها تالف أو مفتاحها غير صحيح.';
const MIGRATION_FAILED_MESSAGE =
  'تعذر تحديث قاعدة البيانات إلى هذا الإصدار من البرنامج. بقيت بياناتك كما هي. ' +
  'أرسل سجل البرنامج إلى الدعم.';
const DRIVER_MISSING_MESSAGE =
  'ملفات البرنامج ناقصة أو محجوبة. أعد تثبيت البرنامج، ولن تتأثر بياناتك.';

/**
 * Whether an error means that SQLite cannot read the database file: it is damaged, has another
 * key, or was emptied (SQLite opens an empty file, which then has none of the app's tables).
 */
function isUnreadableDatabase(error) {
  const code = String(error?.code);
  return (
    code === 'SQLITE_NOTADB' ||
    code.startsWith('SQLITE_CORRUPT') ||
    error?.message === 'no such table: migrations'
  );
}

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

/** The migration files of this version of the app, in the order they run. */
function listMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs.readdirSync(MIGRATIONS_DIR).sort();
}

/**
 * Applies the migration files not applied yet, in filename order.
 * @param {object} [options]
 * @param {string[]} [options.only] Apply only these files: a restore builds the schema the backup
 *   was made with, loads its rows, then runs the rest.
 */
async function runMigrations({ only } = {}) {
  log('Checking for pending migrations...');
  const migrationFiles = listMigrationFiles().filter((file) => !only || only.includes(file));
  const appliedMigrations = (await allQuery('SELECT name FROM migrations')).map((row) => row.name);

  // better-sqlite3 transactions are synchronous: a migration file runs, and is recorded, whole.
  const applyMigration = db.transaction((file, migrationSql) => {
    db.exec(withoutExistingColumns(migrationSql));
    db.prepare('INSERT INTO migrations (name) VALUES (?)').run(file);
  });

  let appliedNow = 0;
  for (const file of migrationFiles) {
    if (!appliedMigrations.includes(file)) {
      log(`Applying migration: ${file}`);
      const migrationSql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      // PRAGMA foreign_keys cannot be changed inside a transaction, and some
      // table-rebuild migrations (e.g. 052 receipt_books) DROP a table that
      // child tables reference. Disable FK enforcement around the migration so
      // the rebuild succeeds; child references are by name and survive the rename.
      db.pragma('foreign_keys = OFF');
      try {
        applyMigration(file, migrationSql);
        appliedNow++;
        log(`Successfully applied migration: ${file}`);
      } catch (err) {
        logError(`Failed to apply migration ${file}:`, err);
        if (isUnreadableDatabase(err)) throw err;
        // Not the error itself: a constraint it breaks would read as a value the user typed twice.
        throw new Error(MIGRATION_FAILED_MESSAGE);
      } finally {
        db.pragma('foreign_keys = ON');
      }
    }
  }
  if (appliedNow > 0) reportForeignKeyProblems();
  log('All migrations are up to date.');
}

/**
 * Initializes the database connection. This is the main entry point for the DB.
 * It handles key derivation, migration, and schema setup.
 * @param {object} [options]
 * @param {string[]} [options.migrations] For a new database, apply only these migrations (a
 *   restore: the schema of the backup).
 */
async function initializeDatabase({ migrations } = {}) {
  log('[DB_LOG] InitializeDatabase called (better-sqlite3).');
  if (db && db.open) {
    log('[DB_LOG] Database already open. Skipping initialization.');
    return; // Already initialized
  }

  const dbPath = getDatabasePath();
  log(`[DB_LOG] Database path: ${dbPath}`);
  // Rejected here, before the database file is touched, when it is not 64 hex characters.
  const key = validateHexKey(getDbKey());

  // --- Migration Check ---
  if (fs.existsSync(dbPath) && !isDbEncrypted(dbPath)) {
    log('[DB_LOG] Plaintext database detected. Starting migration...');
    try {
      await migrateToEncrypted(dbPath, key);
    } catch (migrationError) {
      logError('CRITICAL: Database migration failed.', migrationError);
      throw migrationError;
    }
  }

  const dbExists = fs.existsSync(dbPath);
  log(`[DB_LOG] Database file exists: ${dbExists}`);

  // --- Open the Database ---
  log('[DB_LOG] Opening database connection...');
  try {
    // Open database
    db = new Database(dbPath, { verbose: null }); // verbose: console.log for debug

    // Apply encryption key
    applyKeyPragma(db, 'key', key);

    // DIAGNOSTIC START: Check if encryption is actually working
    try {
      // SQLite3MultipleCiphers reports its active scheme through PRAGMA cipher
      // (it has no SQLCipher-style cipher_version).
      const cipherVersion = db.pragma('cipher', { simple: true });
      log(`[DB_LOG] Cipher: ${cipherVersion}`);
      if (!cipherVersion) {
        logWarn(
          '[DB_LOG] Database encryption support missing or native module not offering cipher_version.',
        );
      }
    } catch (verErr) {
      logWarn(
        '[DB_LOG] Failed to query cipher version (Normal if not using multiple-ciphers build):',
        verErr.message,
      );
    }
    // DIAGNOSTIC END

    // Test encryption / key
    try {
      db.prepare('SELECT count(*) FROM sqlite_master').get();
    } catch (keyErr) {
      // A key rotation that stopped after re-keying the file but before promoting the new
      // key (SEC-017): the pending key opens the database; make it the live key.
      const pendingKey = keyErr.code === 'SQLITE_NOTADB' ? getPendingDbKey() : null;
      if (pendingKey && openWithKey(dbPath, pendingKey)) {
        log('[DB_LOG] Opened with the pending rotated key; finishing the key rotation.');
        db.close();
        db = new Database(dbPath, { verbose: null });
        applyKeyPragma(db, 'key', pendingKey);
        promotePendingDbKey();
      } else if (keyErr.code === 'SQLITE_NOTADB') {
        // Wrong key, a damaged file, or a database written by 1.0.2-beta to 1.2.1, which used
        // @journeyapps/sqlcipher: SQLCipher format, which this driver reads only when told to.
        db.close();
        db = null;
        if (!convertSqlcipherDatabase(dbPath, key)) throw keyErr;
        db = new Database(dbPath, { verbose: null });
        applyKeyPragma(db, 'key', key);
        db.prepare('SELECT count(*) FROM sqlite_master').get();
      } else {
        throw keyErr;
      }
    }

    log('[DB_LOG] Database connection object created and key verified.');
    // A pending key left by a rotation that stopped before re-keying was never applied.
    if (getPendingDbKey() && !openWithKey(dbPath, getPendingDbKey())) {
      clearPendingDbKey();
    }

    // search_key(text): how the search boxes compare names.
    db.function('search_key', { deterministic: true }, searchKey);

    // PRAGMAs
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');

    // Schema / Seeding
    if (!dbExists) {
      log('[DB_LOG] New database detected. Initializing schema...');
      db.exec(schema);
      await runMigrations({ only: migrations }); // This uses db, which is set now
      getDbSalt();
      log('[DB_LOG] Database salt created.');
      // SEC-04: no default superadmin is seeded. The first-run setup flow
      // (auth:setup-superadmin) creates the first Superadmin account.
      log('[DB_LOG] Database schema initialized. First-run superadmin setup required.');
    } else {
      log('[DB_LOG] Existing database detected. Checking migrations...');
      await runMigrations();
    }
    // A restore that builds an older schema adds them once its rows are migrated forward.
    if (!migrations) ensureFeeChargeUniqueness();

    // Ensure the Quran reference data (surahs/hizbs) exists so the
    // memorization pickers are usable on fresh installs. Both seed
    // functions are idempotent (they skip when the tables are non-empty),
    // so this never overwrites or duplicates existing reference data.
    try {
      await seedSurahs({ getQuery, runQuery });
      await seedHizbs({ getQuery, runQuery });
    } catch (seedError) {
      logWarn('[DB_LOG] Could not ensure surahs/hizbs reference data:', seedError.message);
    }

    log(`[DB_LOG] Database initialized successfully at ${dbPath}`);
  } catch (error) {
    // Closed, not only forgotten: an open connection keeps the files in use (Windows then refuses
    // to replace them) and its -wal file would be applied to whatever takes their place.
    try {
      if (db && db.open) db.close();
    } catch (closeError) {
      logWarn('[DB_LOG] Could not close the database after the error:', closeError.message);
    }
    db = null;
    // The driver's own file is missing (MODULE_NOT_FOUND: an antivirus removed it, the package is
    // incomplete) or does not load (ERR_DLOPEN_FAILED): the database was not even touched.
    if (error?.code === 'MODULE_NOT_FOUND' || error?.code === 'ERR_DLOPEN_FAILED') {
      logError(
        '[DB_LOG] Failed to load the SQLite native module. In development, reinstall the ' +
          'dependencies with `npm ci`.',
        error,
      );
      throw new Error(DRIVER_MISSING_MESSAGE);
    }
    logError('[DB_LOG] Failed to open the database:', error);
    // Any other cause (a failed migration, a file in use) keeps its own reason.
    throw isUnreadableDatabase(error) ? new Error(UNREADABLE_DATABASE_MESSAGE) : error;
  }
}

// --- Refactor: Promisify the synchronous API ---
// This maintains compatibility with the rest of the application.

function getDb() {
  if (!db || !db.open) {
    throw new Error('Database is not open. Call initializeDatabase(password) first.');
  }
  return db;
}

// One connection serves every IPC call, so a transaction belongs to the call chain that opened
// it (tracked with AsyncLocalStorage, which follows awaits, timers and callbacks). While it is
// open, the queries and transactions of other call chains wait for it to end: they never read
// its uncommitted rows, never get rolled back with it, and never commit it half-way.
const transactionScope = new AsyncLocalStorage();
// Settles when the transaction now running (if any) ends.
let openTransaction = null;
// Settles when the last transaction queued so far has ended.
let transactionQueue = Promise.resolve();

// The store is { open } and is closed when the transaction ends: work started inside it that
// finishes later is not "inside" any more.
const inOwnTransaction = () => transactionScope.getStore()?.open === true;

/** Runs `query` now, or once another call chain's open transaction has ended. */
function whenNoOtherTransaction(query) {
  if (!openTransaction || inOwnTransaction()) {
    return new Promise((resolve, reject) => {
      try {
        resolve(query());
      } catch (err) {
        reject(err);
      }
    });
  }
  return transactionQueue.then(() => whenNoOtherTransaction(query));
}

// The helpers keep the prepared statements of the open connection, by SQL text: compiling a
// statement costs more than running a small query, and the same queries run again and again
// (the fee list ran ~4,700 for 2,000 students). A statement belongs to its connection, so a new
// connection (restore, reopen) starts with none. The least recently used one is dropped beyond
// STATEMENT_CACHE_SIZE, which holds every query of a session (~375 in the code) while a query
// built with a varying number of placeholders cannot make it grow without end.
const STATEMENT_CACHE_SIZE = 500;
let statementCache = new Map();
let statementCacheConnection = null;

/** The open connection's statement for `sql`, compiled on its first use. */
function prepareCached(sql) {
  const database = getDb();
  if (statementCacheConnection !== database) {
    statementCache = new Map();
    statementCacheConnection = database;
  }
  let statement = statementCache.get(sql);
  if (statement) {
    statementCache.delete(sql); // re-inserted below as the most recently used
  } else {
    statement = database.prepare(sql);
    if (statementCache.size >= STATEMENT_CACHE_SIZE) {
      statementCache.delete(statementCache.keys().next().value);
    }
  }
  statementCache.set(sql, statement);
  return statement;
}

function runQuery(sql, params = []) {
  return whenNoOtherTransaction(() => {
    const info = prepareCached(sql).run(...params);
    return { id: info.lastInsertRowid, changes: info.changes };
  });
}

function getQuery(sql, params = []) {
  return whenNoOtherTransaction(() => prepareCached(sql).get(...params));
}

function allQuery(sql, params = []) {
  return whenNoOtherTransaction(() => prepareCached(sql).all(...params));
}

function dbExec(database, sql) {
  return new Promise((resolve, reject) => {
    try {
      database.exec(sql);
      resolve();
    } catch (err) {
      reject(err);
    }
  });
}

// Close database connection
async function closeDatabase() {
  // Its statements go with it.
  statementCache = new Map();
  statementCacheConnection = null;
  if (db && db.open) {
    try {
      db.close();
      db = null;
      log('Database connection closed.');
    } catch (err) {
      logError('Error closing database:', err);
      throw err;
    }
  }
}

function isDbOpen() {
  return db && db.open;
}

/**
 * Executes an async callback within a transaction (manual BEGIN/COMMIT: better-sqlite3's
 * transaction() is synchronous). A call from inside a transaction of the same call chain joins
 * it; a call from another chain waits until no other transaction is open.
 * @param {Function} callback - Async function containing DB operations
 * @returns {Promise<any>}
 */
async function withTransaction(callback) {
  if (!db || !db.open) throw new Error('Database not initialized');
  // Called from inside a transaction of the same call chain: part of it.
  if (inOwnTransaction()) return callback();

  // One transaction at a time: wait for the ones queued before this one.
  const previous = transactionQueue;
  let finished;
  transactionQueue = new Promise((resolve) => {
    finished = resolve;
  });
  await previous;

  openTransaction = transactionQueue;
  const scope = { open: true };
  try {
    return await transactionScope.run(scope, async () => {
      db.prepare('BEGIN').run();
      try {
        const result = await callback();
        db.prepare('COMMIT').run();
        return result;
      } catch (err) {
        if (db.inTransaction) db.prepare('ROLLBACK').run();
        throw err;
      }
    });
  } finally {
    scope.open = false;
    openTransaction = null;
    finished();
  }
}

module.exports = {
  initializeDatabase,
  closeDatabase,
  runQuery,
  getQuery,
  allQuery,
  getDb,
  getDatabasePath,
  isDbOpen,
  dbExec,
  withTransaction,
  hasSuperadmin,
  createSuperadminUser,
  rotateDatabaseKey,
  withoutExistingColumns,
  listMigrationFiles,
  runMigrations,
  ensureFeeChargeUniqueness,
  dropFeeChargeUniqueness,
  STATEMENT_CACHE_SIZE,
};
