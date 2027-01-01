/**
 * @fileoverview Opens a backup file (.qdb, encrypted or not) and checks it can be restored here.
 */

const fs = require('fs').promises;
const Store = require('electron-store');
const { error: logError, warn: logWarn } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const backupManager = require('../backupManager');
const { listMigrationFiles } = require('../../db/db');
const { BackupFileError } = require('./backupFileError');
const { RENUMBERED_MIGRATIONS } = require('./renumberedMigrations');
const { INVALID_BACKUP_MESSAGE } = require('./sqlScript');

// pizzip is loaded on first use, not at start-up.
let PizZip;

const pizzip = () => (PizZip ??= require('pizzip'));

const mainStore = new Store();

/**
 * Extracts raw ZIP buffer from encrypted or plaintext file.
 * Handles auto-detection for legacy unencrypted backups (v1.2.9 or earlier) vs encrypted .qdb files.
 * @param {Buffer} fileBuffer
 * @param {string} [userPassword]
 * @returns {Buffer}
 */
function isZipBuffer(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  );
}

/**
 * The transfer keys to try on a backup: the one passed by the caller (read from the settings
 * table before the database is closed), else the legacy store entry.
 * @param {string} [savedTransferKey]
 * @returns {string|undefined}
 */
function resolveTransferKey(savedTransferKey) {
  if (savedTransferKey) return savedTransferKey;
  const settings = mainStore.get('settings') || {};
  return settings.association_transfer_key;
}

async function extractZipFromBuffer(fileBuffer, userPassword, savedTransferKey) {
  if (!Buffer.isBuffer(fileBuffer)) {
    return fileBuffer;
  }

  // Check for PK ZIP magic bytes (0x50 0x4b 0x03 0x04) or short/mock buffers
  if (
    fileBuffer.length < 44 ||
    (fileBuffer[0] === 0x50 &&
      fileBuffer[1] === 0x4b &&
      fileBuffer[2] === 0x03 &&
      fileBuffer[3] === 0x04)
  ) {
    return fileBuffer;
  }

  // Encrypted format: Candidate keys for decryption
  const associationKey = resolveTransferKey(savedTransferKey);
  const { getDbKey } = require('../keyManager');

  const candidateKeys = [userPassword, associationKey, getDbKey()].filter(Boolean);

  for (const key of candidateKeys) {
    try {
      return await backupManager.decryptBackup(fileBuffer, key);
    } catch (err) {
      // Try next key
    }
  }

  return fileBuffer;
}

const WRONG_KEY_MESSAGE =
  'تعذر فتح النسخة الاحتياطية: رمز النسخة الاحتياطية (رمز النقل) غير صحيح، أو الملف ليس نسخة احتياطية صالحة.';

const NEWER_BACKUP_MESSAGE =
  'هذه النسخة الاحتياطية من إصدار أحدث من البرنامج. حدّث البرنامج ثم أعد المحاولة.';

/**
 * Opens a backup: decrypts it with the candidate keys, checks its signature, and reads its SQL
 * and salt. Nothing is changed.
 * @returns {Promise<{zip: PizZip, sqlScript: string, salt: string, migrations: string[]|null,
 *   unsigned: boolean}>} `migrations`: see readBackupMigrations.
 *   `unsigned` is true for a plain ZIP without a signature (backups made before version 1.3.0):
 *   nothing proves who made it, so the user confirms before it is restored.
 * @throws {BackupFileError} When the file is not a backup this app can restore.
 */
async function readBackupPackage(filePath, backupPassword, savedTransferKey) {
  const rawBuffer = await fs.readFile(filePath);
  const zipBuffer = await extractZipFromBuffer(rawBuffer, backupPassword, savedTransferKey);
  // AES-GCM authenticates what it decrypts: a decrypted backup was made with one of the keys.
  const decrypted = zipBuffer !== rawBuffer;
  if (!decrypted && rawBuffer.length >= 44 && !isZipBuffer(rawBuffer)) {
    // An encrypted backup that none of the keys could decrypt.
    throw new BackupFileError(WRONG_KEY_MESSAGE);
  }

  const zip = new (pizzip())(zipBuffer);
  const sqlFile = zip.file('backup.sql');
  const configFile = zip.file('salt.json') || zip.file('config.json'); // config.json: legacy name
  if (!sqlFile || !configFile) {
    throw new BackupFileError(INVALID_BACKUP_MESSAGE);
  }
  const sqlScript = sqlFile.asText();

  const signatureFile = zip.file('signature.txt');
  if (signatureFile) {
    const { getDbKey } = require('../keyManager');
    const candidateKeys = [backupPassword, resolveTransferKey(savedTransferKey), getDbKey()].filter(
      Boolean,
    );
    const signature = signatureFile.asText();
    if (!candidateKeys.some((key) => backupManager.verifySignature(sqlScript, key, signature))) {
      throw new BackupFileError(
        'توقيع النسخة الاحتياطية غير مطابق. قد يكون الملف تالفاً أو تم تعديله.',
      );
    }
  }

  let salt = null;
  try {
    salt = JSON.parse(configFile.asNodeBuffer().toString())['db-salt'];
  } catch {
    salt = null;
  }
  if (!salt) {
    throw new BackupFileError(INVALID_BACKUP_MESSAGE);
  }

  const migrations = readBackupMigrations(sqlScript);
  return { zip, sqlScript, salt, migrations, unsigned: !decrypted && !signatureFile };
}

// Three digits, then an optional letter (059a-...: a file placed between two numbers).
const MIGRATION_FILE_NAME = /^\d{3}[a-z]?-[\w-]+\.sql$/;

/**
 * The migrations of the database a backup was made from (the first line of its SQL), or null
 * for a backup from before they were recorded. A backup with a migration this version of the
 * app does not have comes from a newer version, and is refused.
 * @param {string} sqlScript
 * @returns {string[]|null}
 */
function readBackupMigrations(sqlScript) {
  const prefix = backupManager.MIGRATIONS_LINE_PREFIX;
  if (!sqlScript.startsWith(prefix)) return null;
  const lineEnd = sqlScript.indexOf('\n');
  let names;
  try {
    names = JSON.parse(sqlScript.slice(prefix.length, lineEnd === -1 ? undefined : lineEnd));
  } catch {
    names = null;
  }
  const isMigrationName = (name) => typeof name === 'string' && MIGRATION_FILE_NAME.test(name);
  if (!Array.isArray(names) || !names.every(isMigrationName)) {
    throw new BackupFileError(INVALID_BACKUP_MESSAGE);
  }
  const known = new Set(listMigrationFiles());
  const present = names.filter((name) => !RENUMBERED_MIGRATIONS.has(name));
  const unknown = present.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    logWarn(`Backup refused, migrations unknown to this version: ${unknown.join(', ')}`);
    throw new BackupFileError(NEWER_BACKUP_MESSAGE);
  }
  return present;
}

/**
 * Reads and checks a backup without changing anything.
 * @returns {Promise<{isValid: boolean, message: string, unsigned?: boolean, backup?: object}>}
 *   `backup`: the package read, for replaceDatabase, so the file is decrypted only once.
 */
async function validateDatabaseFile(filePath, backupPassword, savedTransferKey) {
  try {
    const backup = await readBackupPackage(filePath, backupPassword, savedTransferKey);
    return {
      isValid: true,
      unsigned: backup.unsigned,
      backup,
      message: 'تم التحقق من ملف النسخ الاحتياطي بنجاح.',
    };
  } catch (error) {
    if (error instanceof BackupFileError) return { isValid: false, message: error.message };
    logError('Error during backup validation:', error);
    return { isValid: false, message: `خطأ في قراءة ملف النسخ الاحتياطي: ${arabicReason(error)}` };
  }
}

module.exports = {
  mainStore,
  extractZipFromBuffer,
  readBackupPackage,
  validateDatabaseFile,
};
