const { ipcMain, app, dialog } = require('electron');
const Joi = require('joi');
const Store = require('electron-store');
const db = require('../../db/db');
const fs = require('fs');
const path = require('path');
const {
  startScheduler: startFeeChargeScheduler,
  runManualCheck: runManualFeeChargeCheck,
} = require('../feeChargeScheduler');
const { log, warn: logWarn, error: logError } = require('../logger');
const { findImageFile } = require('../imagePaths');
const { invalidDataError } = require('../utils/handlerData');
const { arabicReason } = require('../utils/arabicMessages');
const { defaultSettings, internalGetSettingsHandler } = require('../services/settingsStore');
const chargeSync = require('../services/fees/chargeSync');
const chargeGeneration = require('../services/fees/chargeGeneration');

/**
 * Safely attempt to rollback a transaction if one is active.
 * Prevents "cannot rollback - no transaction is active" errors.
 * @returns {Promise<boolean>} true if rollback was attempted, false if skipped
 */
async function safeRollback() {
  try {
    await db.runQuery('ROLLBACK;');
    return true;
  } catch (err) {
    if (err.message && err.message.includes('cannot rollback')) {
      logWarn('Attempted rollback but no transaction was active (this is expected in some cases)');
      return false;
    }
    logError('Error during rollback attempt:', err);
    return false;
  }
}

// Joi schema for settings validation
const settingsValidationSchema = require('../settingsValidation')(Joi);

const internalCopyLogoAsset = async (tempPath) => {
  if (!tempPath || !fs.existsSync(tempPath)) {
    return null;
  }
  const userDataPath = app.getPath('userData');
  const logosDir = path.join(userDataPath, 'assets', 'logos');
  if (!fs.existsSync(logosDir)) {
    fs.mkdirSync(logosDir, { recursive: true });
  }
  const fileName = path.basename(tempPath);
  const newPath = path.join(logosDir, fileName);
  fs.copyFileSync(tempPath, newPath);
  return path.join('assets', 'logos', fileName).replace(/\\/g, '/');
};

// A logo is valid when it is a file the user added or an image bundled with the app (the
// default national logo, g247.png, is bundled).
const validateLogoPath = (logoPath) => {
  if (!logoPath) return true;
  return findImageFile(logoPath) !== null;
};

const internalUpdateSettingsHandler = async (settingsData) => {
  const { SETTINGS_KEYS } = require('../settingsValidation');
  const filteredData = {};
  for (const [key, value] of Object.entries(settingsData || {})) {
    if (SETTINGS_KEYS.includes(key)) {
      filteredData[key] = value;
    }
  }

  if (filteredData.national_logo_path && !validateLogoPath(filteredData.national_logo_path)) {
    filteredData.national_logo_path = defaultSettings.national_logo_path;
  }
  if (
    filteredData.regional_local_logo_path &&
    !validateLogoPath(filteredData.regional_local_logo_path)
  ) {
    filteredData.regional_local_logo_path = '';
  }

  const validatedData = await settingsValidationSchema.validateAsync(filteredData);

  try {
    return await db.withTransaction(async () => {
      for (const [key, value] of Object.entries(validatedData)) {
        const dbValue = value === null || value === undefined ? '' : String(value);
        await db.runQuery('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
          key,
          dbValue,
        ]);
      }

      return { success: true, message: 'تم تحديث الإعدادات بنجاح.' };
    });
  } catch (error) {
    logError('Failed to update settings:', error);
    throw new Error('فشل تحديث الإعدادات.');
  }
};

/**
 * Copy of settings safe to write to the log: the association transfer key encrypts backups.
 * @param {object} settings
 * @returns {object}
 */
function redactSettings(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const copy = { ...settings };
  if (copy.association_transfer_key) copy.association_transfer_key = '[redacted]';
  return copy;
}

/**
 * Copy of settings safe to send to the window: the association transfer key never leaves the
 * main process (a Superadmin reveals it with their password, see backup:reveal-transfer-key);
 * the window only learns whether one is set.
 * @param {object} settings
 * @returns {object}
 */
function toRendererSettings(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const transferKey = settings.association_transfer_key;
  const copy = { ...settings };
  delete copy.association_transfer_key;
  copy.has_transfer_key = typeof transferKey === 'string' && transferKey.trim() !== '';
  return copy;
}

/**
 * Stores the association transfer key. Callers check the key's rules and who is asking.
 * @param {string} key
 */
async function internalSetTransferKey(key) {
  await db.runQuery('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
    'association_transfer_key',
    key,
  ]);
}

function registerSettingsHandlers(refreshSettings) {
  ipcMain.handle('settings:get', async () => {
    try {
      if (!db.isDbOpen()) {
        return { success: true, settings: {} };
      }
      const result = await internalGetSettingsHandler();
      return { ...result, settings: toRendererSettings(result.settings) };
    } catch (error) {
      logError('Error in settings:get IPC wrapper:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  ipcMain.handle('settings:update', async (_event, settingsData) => {
    try {
      log(
        '[DEBUG] settings:update IPC handler called with settingsData:',
        JSON.stringify(redactSettings(settingsData), null, 2),
      );

      const { settings: oldSettings } = await internalGetSettingsHandler();
      const oldAnnualFee = parseFloat(oldSettings.annual_fee || '0');
      const oldMonthlyFee = parseFloat(oldSettings.standard_monthly_fee || '0');
      const feesWereNotSet = oldAnnualFee <= 0 && oldMonthlyFee <= 0;

      log('[DEBUG] settings:update - oldFees:', { oldAnnualFee, oldMonthlyFee, feesWereNotSet });

      // The transfer key has its own password-checked channel (backup:set-transfer-key).
      const updatableSettings = { ...settingsData };
      delete updatableSettings.association_transfer_key;
      const result = await internalUpdateSettingsHandler(updatableSettings);

      log(`[Settings] Update result: ${JSON.stringify(result)}`);

      if (result.success) {
        log('Settings updated, restarting backup scheduler...');
        const { settings: newSettings } = await internalGetSettingsHandler();

        log(`[Settings] New settings loaded: ${JSON.stringify(redactSettings(newSettings))}`);

        if (newSettings) {
          const backupManager = require('../backupManager');

          backupManager.startScheduler(newSettings);
          startFeeChargeScheduler(newSettings);

          const newAnnualFee = parseFloat(newSettings.annual_fee || '0');
          const newMonthlyFee = parseFloat(newSettings.standard_monthly_fee || '0');

          log(
            `[Settings] Fees check - Old Annual: ${oldAnnualFee}, Old Monthly: ${oldMonthlyFee}, New Annual: ${newAnnualFee}, New Monthly: ${newMonthlyFee}`,
          );

          const feesWerePreviouslySet = oldAnnualFee > 0 || oldMonthlyFee > 0;
          const feesBeingSetNow = newAnnualFee > 0 || newMonthlyFee > 0;
          const isFirstTimeSetup = !feesWerePreviouslySet && feesBeingSetNow;
          const feesActuallyChanged =
            oldAnnualFee !== newAnnualFee || oldMonthlyFee !== newMonthlyFee;

          // A new monthly fee applies from the next month: months already billed in advance are
          // billed again; the current month keeps what it was billed.
          if (oldMonthlyFee !== newMonthlyFee) {
            await chargeSync.rebillLaterMonthsForAllStudents();
          }

          if (feesBeingSetNow && (isFirstTimeSetup || feesActuallyChanged)) {
            if (isFirstTimeSetup || newSettings.auto_charge_generation_enabled) {
              log(
                `[Settings] Charges need to be generated - First setup: ${isFirstTimeSetup}, Fees changed: ${feesActuallyChanged}`,
              );
              const chargeResult =
                await chargeGeneration.checkAndGenerateChargesForAllStudents(newSettings);
              log(`[Settings] Charge result: ${JSON.stringify(chargeResult)}`);

              if (chargeResult.success && !chargeResult.skipped) {
                result.message += ' تم توليد الرسوم لجميع الطلاب بنجاح.';
              } else if (!chargeResult.success) {
                // The settings are saved all the same: the page confirms that, then warns.
                result.warning = `تعذر توليد بعض الرسوم: ${chargeResult.message}`;
              }
            } else {
              log(
                '[Settings] Fee values changed but auto-generation disabled - skipping charge regeneration',
              );
            }
          } else if (feesBeingSetNow) {
            log(
              '[Settings] Fees configured but no change detected - no charge regeneration needed',
            );
          } else {
            log('[Settings] No fees configured - skipping charge generation');
          }
        }
        await refreshSettings();
      }
      return result;
    } catch (error) {
      await safeRollback();
      logError('Error in settings:update IPC wrapper:', error);
      const failure = error.isJoi ? invalidDataError(error) : error;
      return { success: false, message: arabicReason(failure) };
    }
  });

  ipcMain.handle('fee-charges:runManualCheck', async (_event, force = false) => {
    try {
      const { settings } = await internalGetSettingsHandler();
      return await runManualFeeChargeCheck(settings, force);
    } catch (error) {
      logError('Error in fee-charges:runManualCheck:', error);
      return { success: false, message: 'فشل في تشغيل الفحص اليدوي.' };
    }
  });

  // The logo for the sidebar and login screen: the local branch logo, else the national one
  // (the bundled default g247.png counts), else none.
  ipcMain.handle('settings:getLogo', async () => {
    try {
      if (db.isDbOpen()) {
        const { settings } = await internalGetSettingsHandler();
        for (const logo of [settings.regional_local_logo_path, settings.national_logo_path]) {
          if (logo && findImageFile(logo)) {
            return { success: true, path: `safe-image://${logo}` };
          }
        }
      } else {
        const store = new Store();
        const cachedLogoPath = store.get('cached_logo_path');
        if (cachedLogoPath && findImageFile(cachedLogoPath)) {
          return { success: true, path: `safe-image://${cachedLogoPath}` };
        }
      }

      return { success: true, path: null };
    } catch (error) {
      logError('Failed to get logo:', error);
      return { success: false, message: `تعذر تحميل الشعار: ${arabicReason(error)}` };
    }
  });

  ipcMain.handle('settings:uploadLogo', async () => {
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'الصور', extensions: ['png', 'jpg', 'jpeg', 'gif'] }],
      });
      if (canceled || !filePaths || filePaths.length === 0) {
        return { success: false, cancelled: true, message: 'لم يتم اختيار أي ملف.' };
      }
      const tempPath = filePaths[0];
      const relativePath = await internalCopyLogoAsset(tempPath);
      if (relativePath) {
        return { success: true, path: relativePath };
      } else {
        return { success: false, message: 'تعذر نسخ ملف الشعار.' };
      }
    } catch (error) {
      logError('Failed to upload logo:', error);
      return { success: false, message: arabicReason(error) };
    }
  });
}

module.exports = {
  registerSettingsHandlers,
  internalGetSettingsHandler,
  internalUpdateSettingsHandler,
  internalSetTransferKey,
  toRendererSettings,
};
