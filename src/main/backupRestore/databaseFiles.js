/**
 * @fileoverview Moves the database files aside during a restore, and back if it fails.
 */

const fs = require('fs').promises;
const fsSync = require('fs');
const { log, error: logError, warn: logWarn } = require('../logger');
const { isDbOpen, closeDatabase, initializeDatabase } = require('../../db/db');

// The database files: the main file and SQLite's WAL companions.
const DB_FILE_SUFFIXES = ['', '-wal', '-shm'];

// Where the current database waits while a backup is restored. It stays there afterwards (the
// next restore replaces it), so the data from before the last restore can still be recovered.
const PREVIOUS_DB_SUFFIX = '.pre-restore';

// How Windows reports a file that an antivirus or the search indexer holds for a moment.
const IN_USE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

async function renameWithRetry(from, to, retries = 5, delay = 100) {
  for (let i = 0; i < retries; i++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      if (IN_USE_CODES.has(error.code) && i < retries - 1) {
        logWarn(
          `${error.code} renaming ${from}, retrying in ${delay}ms (attempt ${i + 1}/${retries})`,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      } else {
        throw error;
      }
    }
  }
}

async function unlinkWithRetry(filePath, retries = 5, delay = 100) {
  for (let i = 0; i < retries; i++) {
    try {
      await fs.unlink(filePath);
      log(`Successfully unlinked ${filePath}`);
      return;
    } catch (error) {
      if (error.code === 'EBUSY' && i < retries - 1) {
        logWarn(
          `EBUSY error, retrying unlink on ${filePath} in ${delay}ms... (Attempt ${i + 1}/${retries})`,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      } else {
        logError(`Failed to unlink ${filePath} after ${i + 1} attempts.`);
        throw error;
      }
    }
  }
}

/** Moves the database files at `fromPath` (and their -wal/-shm) to `toPath`. */
async function moveDatabaseFiles(fromPath, toPath) {
  for (const suffix of DB_FILE_SUFFIXES) {
    if (fsSync.existsSync(`${toPath}${suffix}`)) await unlinkWithRetry(`${toPath}${suffix}`);
  }
  for (const suffix of DB_FILE_SUFFIXES) {
    if (fsSync.existsSync(`${fromPath}${suffix}`)) {
      await renameWithRetry(`${fromPath}${suffix}`, `${toPath}${suffix}`);
    }
  }
}

/**
 * After a failed restore: drops the half-imported database, puts the previous one back and
 * opens it again, so the app keeps working with the data it had.
 */
async function putPreviousDatabaseBack(currentDbPath, previousDbPath) {
  try {
    if (isDbOpen()) await closeDatabase();
    // moveDatabaseFiles first removes every file of the half-built database, its -wal and -shm
    // included: SQLite would apply them to the previous database. Nothing to put back: keep them.
    if (fsSync.existsSync(previousDbPath)) await moveDatabaseFiles(previousDbPath, currentDbPath);
    await initializeDatabase();
    log('The database from before the restore is back in place.');
  } catch (error) {
    logError(
      `CRITICAL: could not put the previous database back; it is kept at ${previousDbPath}.`,
      error,
    );
  }
}

module.exports = {
  PREVIOUS_DB_SUFFIX,
  renameWithRetry,
  moveDatabaseFiles,
  putPreviousDatabaseBack,
};
