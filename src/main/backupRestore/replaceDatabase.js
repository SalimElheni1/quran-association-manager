/**
 * @fileoverview Restores a backup: a new database from its rows, or the previous one if anything fails.
 */

const fsSync = require('fs');
const path = require('path');
const { log, error: logError, warn: logWarn } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const backupManager = require('../backupManager');
const {
  getDatabasePath,
  isDbOpen,
  closeDatabase,
  initializeDatabase,
  getDb,
  dbExec,
  withTransaction,
  runQuery,
  getQuery,
  allQuery,
  ensureFeeChargeUniqueness,
  dropFeeChargeUniqueness,
  runMigrations,
} = require('../../db/db');
const { setDbSalt } = require('../keyManager');
const { BackupFileError } = require('./backupFileError');
const { mainStore, readBackupPackage } = require('./backupPackage');
const {
  PREVIOUS_DB_SUFFIX,
  moveDatabaseFiles,
  putPreviousDatabaseBack,
} = require('./databaseFiles');
const { executeSqlScriptSafely, LEGACY_USER_ROLES } = require('./sqlScript');

/**
 * Backups made before user_roles existed (versions 1.0 and 1.1) kept one role per user in
 * users.role: those users get the matching role. A backup that has user_roles rows is taken as
 * it is; a user it gives no role keeps none (no role is ever made up).
 * @param {{tablesWithRows: Set<string>, legacyUserRoles: Array<{id: number, role: string}>}} imported
 */
async function giveLegacyUsersTheirRole({ tablesWithRows, legacyUserRoles }) {
  if (tablesWithRows.has('user_roles') || legacyUserRoles.length === 0) return;
  log(`Backup without user_roles: mapping the old role of ${legacyUserRoles.length} user(s).`);
  for (const { id, role } of legacyUserRoles) {
    const roleName = Object.hasOwn(LEGACY_USER_ROLES, role) ? LEGACY_USER_ROLES[role] : null;
    if (!roleName) {
      logWarn(`User ${id} had an unknown role in the backup; no role given.`);
      continue;
    }
    const roleRow = await getQuery('SELECT id FROM roles WHERE name = ?', [roleName]);
    if (roleRow) {
      await runQuery('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)', [
        id,
        roleRow.id,
      ]);
    }
  }
}

/** Old 6-digit matricules (S-000012) become the 4-digit form (S-0012). */
async function convertLegacyMatricules() {
  log('Checking for matricules that need format conversion...');
  const matriculeTables = [
    { name: 'students', prefix: 'S-' },
    { name: 'teachers', prefix: 'T-' },
    { name: 'users', prefix: 'U-' },
    { name: 'groups', prefix: 'G-' },
    { name: 'inventory_items', prefix: 'INV-' },
  ];

  let matriculeFixes = 0;
  for (const table of matriculeTables) {
    // Find matricules that are longer than expected (old 6-digit format)
    const matriculesToFix = await allQuery(`
        SELECT id, matricule
        FROM ${table.name}
        WHERE matricule IS NOT NULL
          AND LENGTH(matricule) > 0
          AND LENGTH(SUBSTR(matricule, INSTR(matricule, '-') + 1)) > 4
      `);

    for (const record of matriculesToFix) {
      // Extract the numeric part and convert to 4-digit format
      const parts = record.matricule.split('-');
      if (parts.length === 2) {
        const prefix = parts[0] + '-';
        const number = Number.parseInt(parts[1], 10);
        const newMatricule = prefix + number.toString().padStart(4, '0');

        await runQuery(`UPDATE ${table.name} SET matricule = ? WHERE id = ?`, [
          newMatricule,
          record.id,
        ]);

        log(`Converted matricule: ${record.matricule} → ${newMatricule}`);
        matriculeFixes++;
      }
    }
  }

  if (matriculeFixes > 0) {
    log(`Fixed ${matriculeFixes} matricule formats during import.`);
  } else {
    log('All matricules were already in the correct format.');
  }
}

/**
 * Loads the backup's rows into the freshly created database, in one transaction: a failure
 * leaves nothing half imported.
 */
async function importBackupRows(sqlScript) {
  // Foreign keys can only be switched outside a transaction. Rows arrive in table order, so
  // they are off while loading, and always turned back on.
  log('Disabling foreign key constraints for import...');
  await dbExec(getDb(), 'PRAGMA foreign_keys = OFF');
  // A backup can hold duplicate fee charges from before the unique indexes: with the indexes in
  // place, its REPLACE rows would silently drop one of each pair (maybe the paid one).
  dropFeeChargeUniqueness();
  try {
    await withTransaction(async () => {
      const imported = await executeSqlScriptSafely(sqlScript);
      await giveLegacyUsersTheirRole(imported);
      await convertLegacyMatricules();
    });
    log('Data import completed successfully.');
  } finally {
    log('Re-enabling foreign key constraints...');
    await dbExec(getDb(), 'PRAGMA foreign_keys = ON');
  }
}

/** Writes the backup's student photos and logos into userData/assets. */
function restoreBackupAssets(zip) {
  try {
    const electron = require('electron');
    const app = electron.app;
    if (app && typeof app.getPath === 'function') {
      const targetAssetsDir = path.join(app.getPath('userData'), 'assets');
      if (!fsSync.existsSync(targetAssetsDir)) {
        fsSync.mkdirSync(targetAssetsDir, { recursive: true });
      }
      const assetFiles = zip.file(/^assets\//);
      for (const assetFile of assetFiles) {
        const relativePath = assetFile.name.replace(/^assets\//, '');
        if (relativePath && !assetFile.dir) {
          const destPath = path.resolve(targetAssetsDir, relativePath);
          // Zip entry names are untrusted: never write outside the assets folder.
          if (!destPath.startsWith(path.resolve(targetAssetsDir) + path.sep)) {
            logWarn(`Skipping backup asset outside the assets folder: ${assetFile.name}`);
            continue;
          }
          fsSync.mkdirSync(path.dirname(destPath), { recursive: true });
          fsSync.writeFileSync(destPath, assetFile.asNodeBuffer());
        }
      }
    }
  } catch (assetExtractErr) {
    logWarn('Asset extraction warning:', assetExtractErr.message);
  }
}

/**
 * Replaces the database with a backup, after a safety copy of the current data.
 * The backup is read and checked before anything changes; the current database is moved aside
 * (not deleted) and put back if the import fails.
 * @param {string} importedDbPath The backup file.
 * @param {string} _password The logged-in user's password (checked by the caller).
 * @param {string} [backupPassword] A key typed in the restore dialog.
 * @param {object} [currentSettings] The settings of the current database, read by the caller
 *   while it is still open: the backup folder for the safety copy, and the transfer key.
 * @param {object} [readBackup] The package validateDatabaseFile already read; the file is
 *   decrypted again only without it (stretching the key takes a few seconds).
 */
async function replaceDatabase(
  importedDbPath,
  _password,
  backupPassword,
  currentSettings,
  readBackup,
) {
  const currentDbPath = getDatabasePath();
  const settings = currentSettings || mainStore.get('settings') || {};
  const savedTransferKey = settings.association_transfer_key;

  let backup;
  try {
    backup =
      readBackup || (await readBackupPackage(importedDbPath, backupPassword, savedTransferKey));
  } catch (error) {
    if (!(error instanceof BackupFileError)) logError('Failed to read the backup:', error);
    return { success: false, message: `فشل استيراد قاعدة البيانات: ${arabicReason(error)}` };
  }

  // Auto-backup safeguard
  try {
    if (settings.backup_path) {
      const validation = backupManager.validateBackupPath(settings.backup_path);
      if (!validation.valid) {
        logWarn(`Skipping auto-backup before import: ${validation.message}`);
      } else {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupPath = path.join(validation.path, `pre-import-backup-${timestamp}.qdb`);
        log(`Creating safeguard backup before import at: ${backupPath}`);
        await backupManager.runBackup(settings, backupPath);
      }
    } else {
      logWarn('Skipping auto-backup before import: No backup path configured.');
    }
  } catch (e) {
    logError('Failed to create auto-backup before import:', e);
  }

  const previousDbPath = `${currentDbPath}${PREVIOUS_DB_SUFFIX}`;
  try {
    if (isDbOpen()) await closeDatabase();
    log(`Moving the current database aside to ${previousDbPath}...`);
    await moveDatabaseFiles(currentDbPath, previousDbPath);
  } catch (error) {
    logError('Could not move the current database aside:', error);
    await putPreviousDatabaseBack(currentDbPath, previousDbPath);
    return { success: false, message: `فشل استيراد قاعدة البيانات: ${arabicReason(error)}` };
  }

  try {
    log('Initializing a new database for the backup...');
    // The schema the backup was made with (today's, for a backup that does not say)...
    await initializeDatabase({ migrations: backup.migrations });
    log('Processing SQL script to import data...');
    await importBackupRows(backup.sqlScript);
    // ...then the migrations that came after it, on its rows.
    await runMigrations();
    ensureFeeChargeUniqueness();
  } catch (error) {
    logError('Failed to import the backup; putting the previous database back:', error);
    await putPreviousDatabaseBack(currentDbPath, previousDbPath);
    return {
      success: false,
      message: `فشل استيراد قاعدة البيانات: ${arabicReason(error)} (بقيت البيانات السابقة كما هي).`,
    };
  }

  setDbSalt(backup.salt);
  log('Salt configuration updated from backup.');
  restoreBackupAssets(backup.zip);

  // Generate missing charges for students after import
  try {
    log('Checking for students without charges...');
    const { checkAndGenerateChargesForAllStudents } = require('../services/fees/chargeGeneration');
    const chargeGenResult = await checkAndGenerateChargesForAllStudents();
    if (chargeGenResult.success) {
      log(`Generated charges for ${chargeGenResult.studentsProcessed} students.`);
    } else {
      logWarn('Failed to generate charges after import:', chargeGenResult.message);
    }
  } catch (error) {
    logError('Generating charges after the import failed:', error);
  }

  mainStore.set('force-relogin-after-restart', true);
  log('Database import successful. Waiting for renderer to relaunch app.');
  return {
    success: true,
    message: 'تم استيراد قاعدة البيانات بنجاح. سيتم إعادة تشغيل التطبيق الآن.',
  };
}

module.exports = {
  replaceDatabase,
};
