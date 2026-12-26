const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Store = require('electron-store');
const { log, error: logError } = require('./logger');
const {
  writeFileDurably,
  readJsonStoreFile,
  quarantineFile,
  quarantineIfCorrupt,
} = require('./storeFileGuard');

// SEC-03: legacy hardcoded protector. Kept ONLY to decrypt store files written
// by previous versions during the one-time migration to safeStorage. The live
// store is never protected by this constant.
const LEGACY_ENCRYPTION_KEY = 'your-base64-encoded-master-key';

const KEY_STORE_NAME = 'db-secure-config';
const SALT_STORE_NAME = 'db-salt-config';

const DB_KEY_NAME = 'db-encryption-key';
const DB_SALT_NAME = 'db-salt';

const BLOB_PREFIX = 'enc:v1:';

// Store for the database salt. Nothing depends on its value any more: passwords are hashed by
// bcrypt, which keeps its own salt in each hash, and the database key is random. It is still
// written into every backup, because restoring one requires it (importManager.js).
// Never encrypted (the salt is portable by design — it travels in backups).
// Opened on first use, not when this module loads: see getSaltStore.
let saltStore = null;

// Store for the database encryption key. The key value is always stored as a
// safeStorage-encrypted blob (OS-level protection: DPAPI / Keychain / libsecret).
// Created lazily: a legacy store file (encrypted with the old hardcoded key)
// must be migrated to the new format before the plain store can be opened.
let keyStore = null;

/**
 * Opens the salt store on first use. An unreadable file (empty or NUL bytes after a power cut)
 * is moved aside first, since electron-store throws on it; getDbSalt() then makes a new salt,
 * which is safe (see saltStore). It was opened when this module loaded, so a damaged file
 * stopped every launch.
 * @returns {Store}
 */
function getSaltStore() {
  if (saltStore) return saltStore;
  try {
    const { app } = require('electron');
    const movedTo = quarantineIfCorrupt(
      path.join(app.getPath('userData'), `${SALT_STORE_NAME}.json`),
    );
    if (movedTo) {
      logError(`The file ${SALT_STORE_NAME}.json was damaged and was moved to ${movedTo}.`);
    }
  } catch (error) {
    // The store below opens the file itself, and reports it if it cannot be read.
    logError(`Could not check the file ${SALT_STORE_NAME}.json:`, error);
  }
  saltStore = new Store({ name: SALT_STORE_NAME });
  return saltStore;
}

function getSafeStorage() {
  try {
    // Lazy require so plain-node contexts (e.g. scripts/manual-seeder.js)
    // degrade gracefully instead of crashing.
    const electron = require('electron');
    return electron && electron.safeStorage ? electron.safeStorage : null;
  } catch {
    return null;
  }
}

function isSecureStorageAvailable() {
  const safeStorage = getSafeStorage();
  if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function') return false;
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

/**
 * Encrypts the key via safeStorage and returns the blob string.
 * @param {string} keyHex
 * @returns {string} blob string with BLOB_PREFIX
 */
function encryptKeyBlob(keyHex) {
  const safeStorage = getSafeStorage();
  const encrypted = safeStorage.encryptString(keyHex);
  return BLOB_PREFIX + Buffer.from(encrypted).toString('base64');
}

/**
 * Decrypts a blob string back to the key hex.
 * @param {string} blob
 * @returns {string}
 */
function decryptKeyBlob(blob) {
  const safeStorage = getSafeStorage();
  const encrypted = Buffer.from(blob.slice(BLOB_PREFIX.length), 'base64');
  return safeStorage.decryptString(encrypted);
}

/**
 * Attempts to open the store file using the legacy hardcoded encryption key.
 * @returns {Store|null} The legacy store, or null when it cannot be read.
 */
function tryOpenLegacyKeyStore() {
  try {
    return new Store({ name: KEY_STORE_NAME, encryptionKey: LEGACY_ENCRYPTION_KEY });
  } catch {
    return null;
  }
}

/**
 * Replaces the store file with the given JSON data. The write survives a crash or power cut
 * (temporary file, flushed to disk, then renamed over the old file): the old file stays whole
 * until the new one is complete. A plain fs.writeFileSync here left an empty key file after a
 * hard VM reset (December 2026), and with it a database nobody could open.
 * @param {string} filePath - Absolute path of the store file.
 * @param {Object} data - The new store content.
 */
function replaceStoreFile(filePath, data) {
  writeFileDurably(filePath, JSON.stringify(data, null, '\t'));
}

/** Where the key store file lives (it cannot be asked of a store that fails to open). */
function keyStoreFilePath() {
  return path.join(path.dirname(getSaltStore().path), `${KEY_STORE_NAME}.json`);
}

/** The backup copy kept next to a key store file: db-secure-config.backup.json. */
function keyBackupFilePath(storePath) {
  const ext = path.extname(storePath);
  return `${storePath.slice(0, storePath.length - ext.length)}.backup${ext || '.json'}`;
}

/**
 * The key cannot be recreated, so the key store is kept twice: the store file and a backup
 * copy, each written so that a crash leaves it whole. Called after every change to the key
 * store and when it is first opened (which gives existing installs their backup).
 * Never throws: a failed backup is logged and the app carries on with the live store.
 * @param {Store} store
 */
function syncKeyBackup(store) {
  try {
    const data = { ...store.store };
    if (typeof data[DB_KEY_NAME] !== 'string') return;
    const backupPath = keyBackupFilePath(store.path);
    const current = readJsonStoreFile(backupPath);
    if (current.state === 'ok' && JSON.stringify(current.data) === JSON.stringify(data)) return;
    writeFileDurably(backupPath, JSON.stringify(data, null, '\t'), { mode: 0o600 });
  } catch (error) {
    logError('Failed to update the backup copy of the database key:', error);
  }
}

/** The backup copy's content when it holds a database key, otherwise null. */
function readKeyBackup(storePath) {
  try {
    const backup = readJsonStoreFile(keyBackupFilePath(storePath));
    if (backup.state === 'ok' && typeof backup.data[DB_KEY_NAME] === 'string') return backup.data;
  } catch (error) {
    logError('Failed to read the backup copy of the database key:', error);
  }
  return null;
}

/**
 * Thrown when the key store file is unreadable and no backup copy can replace it. Its message
 * is shown to the user in the startup error dialog, so it says what to do.
 */
class KeyStoreDamagedError extends Error {
  constructor(folder) {
    super(
      'ملف مفتاح قاعدة البيانات تالف ولا يمكن قراءته، ولا توجد منه نسخة احتياطية.\n' +
        'يحدث هذا عادةً بعد انقطاع الكهرباء أو إيقاف الجهاز فجأة.\n\n' +
        `المجلد: ${folder}\n\n` +
        'لإعادة تشغيل التطبيق: أغلقه، ثم انقل الملفين db-secure-config.json و ' +
        'quran_assoc_manager.sqlite من هذا المجلد إلى مكان آخر، ثم شغّله من جديد ' +
        'واستعد آخر نسخة احتياطية.',
    );
    this.name = 'KeyStoreDamagedError';
    this.code = 'KEY_STORE_DAMAGED';
  }
}

/**
 * The key store file cannot be read (empty, NUL bytes, truncated). Moves it aside and puts the
 * backup copy in its place. Without a usable backup nothing is touched: the files stay as they
 * are for the user (or support) to deal with, and the same clear error shows on every launch.
 * @param {Error} readError - Why the store failed to open.
 * @returns {Store} The restored store.
 * @throws {KeyStoreDamagedError}
 */
function restoreKeyStoreFromBackup(readError) {
  const storePath = keyStoreFilePath();
  const backup = readKeyBackup(storePath);
  if (!backup) {
    logError('The database key file is damaged and there is no backup copy of it:', readError);
    throw new KeyStoreDamagedError(path.dirname(storePath));
  }
  const movedTo = quarantineFile(storePath);
  logError(
    `The database key file is damaged (${readError.message}). ` +
      (movedTo ? `It was moved to ${movedTo}.` : 'It could not be moved aside; replacing it.'),
  );
  writeFileDurably(storePath, JSON.stringify(backup, null, '\t'), { mode: 0o600 });
  log('The database key was restored from its backup copy.');
  return new Store({ name: KEY_STORE_NAME });
}

/**
 * Opens the key store, migrating a legacy (hardcoded-key-encrypted) store file
 * to the current safeStorage format on first access. Existing installs keep
 * their current key — no re-keying, so existing databases remain decryptable.
 * @returns {Store} The key store instance.
 */
function getKeyStore() {
  if (keyStore) return keyStore;
  let store;
  try {
    store = new Store({ name: KEY_STORE_NAME });
    store.get(DB_KEY_NAME); // Forces a read; throws when the file is not plain JSON.
  } catch (error) {
    store = migrateLegacyKeyStore() || restoreKeyStoreFromBackup(error);
  }
  if (typeof store.get(DB_KEY_NAME) !== 'string') {
    // A readable store without the key (the file deleted or emptied to {}) while the backup
    // still has it: the database was encrypted with that key, so bring it back.
    const backup = readKeyBackup(store.path);
    if (backup) {
      store.store = backup;
      log('The database key was missing from its file and was restored from the backup copy.');
    }
  }
  keyStore = store;
  syncKeyBackup(store);
  return keyStore;
}

/**
 * Migrates a store file written by an older version (encrypted with the legacy hardcoded key)
 * to the current format.
 * @returns {Store|null} The migrated store, or null when the file is not a legacy store.
 */
function migrateLegacyKeyStore() {
  const legacyStore = tryOpenLegacyKeyStore();
  if (!legacyStore) return null;
  const legacyData = { ...legacyStore.store };
  if (typeof legacyData[DB_KEY_NAME] !== 'string') return null;

  log('Migrating the legacy encrypted key store to the safeStorage format.');
  legacyData[DB_KEY_NAME] = isSecureStorageAvailable()
    ? encryptKeyBlob(legacyData[DB_KEY_NAME])
    : legacyData[DB_KEY_NAME];

  replaceStoreFile(legacyStore.path, legacyData);
  if (!isSecureStorageAvailable()) restrictKeyStorePermissions(legacyStore.path);
  log('Legacy key store migrated successfully.');
  return new Store({ name: KEY_STORE_NAME });
}

function restrictKeyStorePermissions(storePath) {
  try {
    if (storePath) fs.chmodSync(storePath, 0o600);
  } catch (error) {
    logError('Failed to restrict database key file permissions:', error);
  }
}

/**
 * Retrieves the database encryption key (hex string).
 *
 * Storage strategy (SEC-03):
 * - The key is generated randomly per install (unchanged).
 * - It is stored as a safeStorage-encrypted blob in the electron-store file;
 *   there is no hardcoded master key anywhere in the live format.
 * - Existing installs keep their current key: the legacy encrypted store file
 *   is migrated in place (re-encrypted under safeStorage) — no re-keying, so
 *   existing databases remain decryptable.
 * - When safeStorage is unavailable (e.g. Linux without a keyring), the key
 *   falls back to a plaintext store entry with restrictive file permissions
 *   and a warning log.
 * @returns {string} The database encryption key as a hex string.
 */
function getDbKey() {
  const store = getKeyStore();
  const stored = store.get(DB_KEY_NAME);

  if (stored && typeof stored === 'string' && stored.startsWith(BLOB_PREFIX)) {
    try {
      return decryptKeyBlob(stored);
    } catch (error) {
      logError('Failed to decrypt the database key with safeStorage:', error);
      throw new Error('Failed to unlock the database key. The OS keychain may be locked.');
    }
  }

  if (isSecureStorageAvailable()) {
    if (stored && typeof stored === 'string') {
      // Plaintext key from the safeStorage-unavailable fallback: upgrade it.
      log('Migrating the database encryption key to safeStorage.');
      store.set(DB_KEY_NAME, encryptKeyBlob(stored));
      syncKeyBackup(store);
      return stored;
    }

    log('No database encryption key found. Generating a new one.');
    const key = crypto.randomBytes(32).toString('hex');
    store.set(DB_KEY_NAME, encryptKeyBlob(key));
    syncKeyBackup(store);
    log('New database encryption key generated and stored securely.');
    return key;
  }

  // Fallback: no OS keychain available. Plaintext with restrictive permissions.
  log(
    'safeStorage is unavailable on this system. The database key is stored with restrictive file permissions instead of OS-level encryption.',
  );
  if (stored && typeof stored === 'string') {
    return stored;
  }
  log('No database encryption key found. Generating a new one.');
  const key = crypto.randomBytes(32).toString('hex');
  store.set(DB_KEY_NAME, key);
  restrictKeyStorePermissions(store.path);
  syncKeyBackup(store);
  return key;
}

/**
 * Retrieves the database salt.
 * If a salt doesn't exist, it generates a new secure 128-bit salt,
 * stores it, and returns it.
 * @returns {string} The database salt as a hex string.
 */
function getDbSalt() {
  let salt = getSaltStore().get(DB_SALT_NAME);

  if (!salt) {
    log('No database salt found. Generating a new one.');
    salt = crypto.randomBytes(16).toString('hex');
    getSaltStore().set(DB_SALT_NAME, salt);
    log('New database salt generated and stored.');
  }

  return salt;
}

/**
 * Overwrites the stored database salt with a new value.
 * This is primarily used when restoring a database from a backup.
 * @param {string} newSalt - The new salt to store (in hex format).
 */
function setDbSalt(newSalt) {
  if (!newSalt || typeof newSalt !== 'string' || newSalt.length < 32) {
    logError('setDbSalt received an invalid or missing salt.');
    return;
  }
  getSaltStore().set(DB_SALT_NAME, newSalt);
  log('Database salt has been updated.');
}

/**
 * Returns the file path of the salt configuration file.
 * @returns {string} The absolute path to the salt config file.
 */
function getSaltConfigPath() {
  return getSaltStore().path;
}

const HEX_KEY_PATTERN = /^[0-9a-f]{64}$/i;
const PENDING_DB_KEY_NAME = 'db-encryption-key-pending';

/**
 * Generates a new database key: 32 random bytes as 64 hex characters.
 * @returns {string}
 */
function generateDbKey() {
  return crypto.randomBytes(32).toString('hex');
}

// Stores a key the same way getDbKey keeps the live one: encrypted with safeStorage when the
// OS offers it, otherwise in plaintext in a file only this user can read.
function storeKeyValue(name, keyHex) {
  const store = getKeyStore();
  if (isSecureStorageAvailable()) {
    store.set(name, encryptKeyBlob(keyHex));
  } else {
    store.set(name, keyHex);
    restrictKeyStorePermissions(store.path);
  }
  syncKeyBackup(store);
}

/**
 * SEC-017: the key a rotation is moving the database to. It is stored before the database is
 * re-keyed and promoted to the live key once the new key is verified, so a crash in between
 * never leaves the app without the key that opens its database.
 * @returns {string|null}
 */
function getPendingDbKey() {
  const stored = getKeyStore().get(PENDING_DB_KEY_NAME);
  if (!stored || typeof stored !== 'string') return null;
  return stored.startsWith(BLOB_PREFIX) ? decryptKeyBlob(stored) : stored;
}

/** Stores the key a rotation is about to apply (see getPendingDbKey). */
function setPendingDbKey(keyHex) {
  storeKeyValue(PENDING_DB_KEY_NAME, validateHexKey(keyHex));
}

/** Makes the pending key the live database key and forgets the old one. */
function promotePendingDbKey() {
  const pending = getPendingDbKey();
  if (!pending) return false;
  storeKeyValue(DB_KEY_NAME, validateHexKey(pending));
  getKeyStore().delete(PENDING_DB_KEY_NAME);
  syncKeyBackup(getKeyStore());
  log('The rotated database key is now the live key.');
  return true;
}

/** Drops a pending key that was never applied to the database. */
function clearPendingDbKey() {
  getKeyStore().delete(PENDING_DB_KEY_NAME);
  syncKeyBackup(getKeyStore());
}

/**
 * Checks that a database key is the 64-character hex string this app generates (32 random
 * bytes), so it can be placed in a SQLCipher PRAGMA without any risk of breaking out of the
 * quoted value.
 * @param {string} key The database encryption key.
 * @returns {string} The same key, when valid.
 * @throws {Error} When the key is missing or not 64 hex characters.
 */
function validateHexKey(key) {
  if (typeof key !== 'string' || !HEX_KEY_PATTERN.test(key)) {
    throw new Error('Invalid database encryption key: expected 64 hexadecimal characters.');
  }
  return key;
}

module.exports = {
  getDbKey,
  getDbSalt,
  setDbSalt,
  getSaltConfigPath,
  validateHexKey,
  generateDbKey,
  getPendingDbKey,
  setPendingDbKey,
  promotePendingDbKey,
  clearPendingDbKey,
  KeyStoreDamagedError,
};
