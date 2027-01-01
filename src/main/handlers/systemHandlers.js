const { ipcMain, app, dialog } = require('electron');
const path = require('path');
const db = require('../../db/db');
const { log, error: logError, getLogFilePath, clearLogFile } = require('../logger');
const fs = require('fs');

const exportManager = require('../exportManager');
const importManager = require('../importManager');
const backupManager = require('../backupManager');
const { lastSuccessfulBackup } = require('../services/backupStatus');
const { internalGetSettingsHandler, internalSetTransferKey } = require('./settingsHandlers');
const Store = require('electron-store');
const bcrypt = require('bcryptjs');
const { getUserIdForEvent } = require('../sessionManager');
const { requireRoles } = require('../authMiddleware');
const { refreshSettings } = require('../settingsManager');
const { checkTransferKey } = require('../transferKeyPolicy');
const { arabicReason } = require('../utils/arabicMessages');
const { toLocalISODate } = require('../utils/dates');

const WRONG_PASSWORD_MESSAGE = 'كلمة المرور الحالية التي أدخلتها غير صحيحة.';

/** The saved association transfer key, or '' when none is set. */
async function getSavedTransferKey() {
  const { settings } = await internalGetSettingsHandler();
  const key = settings?.association_transfer_key;
  return typeof key === 'string' ? key : '';
}

/**
 * Checks the password of the user logged in on this window.
 * @returns {Promise<boolean>}
 */
async function isCurrentUserPassword(event, password) {
  const userId = getUserIdForEvent(event);
  if (!password || !userId) return false;
  const currentUser = await db.getQuery('SELECT password FROM users WHERE id = ?', [userId]);
  return !!currentUser && (await bcrypt.compare(password, currentUser.password));
}

async function handleGetBackupReminderStatus() {
  try {
    const { settings } = await internalGetSettingsHandler();

    if (!settings.backup_reminder_enabled) {
      return { showReminder: false };
    }

    const lastBackup = lastSuccessfulBackup();
    if (!lastBackup) {
      return { showReminder: true, daysSinceLastBackup: Infinity };
    }

    const lastBackupDate = new Date(lastBackup);
    const today = new Date();
    const daysSinceLastBackup = Math.floor((today - lastBackupDate) / (1000 * 60 * 60 * 24));

    if (daysSinceLastBackup > settings.backup_reminder_frequency_days) {
      return { showReminder: true, daysSinceLastBackup };
    }

    return { showReminder: false };
  } catch (error) {
    logError('Error checking backup reminder status:', error);
    return { showReminder: false, error: 'تعذر التحقق من حالة النسخ الاحتياطي.' };
  }
}

// The title of each export: in its save dialog, its file name and the document itself.
const REPORT_TITLES = {
  students: 'تقرير الطلاب',
  teachers: 'تقرير المعلمين',
  admins: 'تقرير المستخدمين',
  classes: 'تقرير الفصول',
  attendance: 'تقرير الحضور',
  'student-fees': 'تقرير رسوم الطلاب',
  expenses: 'تقرير المصاريف',
  income: 'تقرير المداخيل',
  inventory: 'تقرير المخزون',
};

function registerSystemHandlers() {
  ipcMain.handle('get-app-version', () => {
    return app.getVersion();
  });

  ipcMain.handle('export:generate', async (_event, { exportType, format, columns, options }) => {
    try {
      const reportTitle = REPORT_TITLES[exportType] || 'تقرير';
      const { filePath } = await dialog.showSaveDialog({
        title: `حفظ ${reportTitle}`,
        defaultPath: `${reportTitle}-${toLocalISODate()}.${format}`,
        filters: [
          format === 'pdf'
            ? { name: 'ملفات PDF', extensions: ['pdf'] }
            : format === 'xlsx'
              ? { name: 'ملفات Excel', extensions: ['xlsx'] }
              : { name: 'ملفات Word', extensions: ['docx'] },
        ],
      });

      if (!filePath) {
        return { success: false, cancelled: true, message: 'تم إلغاء التصدير.' };
      }

      // Fetch header data for all export types
      const headerData = await exportManager.getExportHeaderData();

      const fields = columns.map((c) => c.key);
      const data = await exportManager.fetchExportData({ type: exportType, fields, options });

      if (data.length === 0) {
        return { success: false, message: 'لا توجد بيانات مطابقة للتصدير.' };
      }

      const sheetNameMap = {
        students: 'الطلاب',
        teachers: 'المعلمون',
        admins: 'المستخدمون',
        users: 'المستخدمون',
        classes: 'الفصول',
        attendance: 'الحضور',
        'student-fees': 'رسوم الطلاب',
        expenses: 'المصاريف',
        income: 'المداخيل',
        inventory: 'المخزون',
      };
      const sheetName = sheetNameMap[exportType] || 'البيانات';
      if (format === 'pdf') {
        await exportManager.generatePdf(reportTitle, columns, data, filePath, headerData);
      } else if (format === 'xlsx') {
        await exportManager.generateXlsx(columns, data, filePath, sheetName, reportTitle);
      } else if (format === 'docx') {
        await exportManager.generateDocx(reportTitle, columns, data, filePath, headerData);
      } else {
        throw new Error('صيغة التصدير غير معروفة.');
      }

      return { success: true, message: `تم حفظ الملف في: ${filePath}` };
    } catch (error) {
      logError(`Error during export (${exportType}, ${format}):`, error);
      // The export screen shows this message.
      return { success: false, message: arabicReason(error) };
    }
  });

  ipcMain.handle('dialog:openDirectory', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      properties: ['openDirectory'],
    });
    if (canceled) {
      return { success: false };
    } else {
      return { success: true, path: filePaths[0] };
    }
  });

  ipcMain.handle('backup:run', async (_event, settingsOrOptions, backupPassword) => {
    try {
      let settings = settingsOrOptions || {};
      let pass = backupPassword;

      if (settingsOrOptions && settingsOrOptions.settings) {
        settings = settingsOrOptions.settings;
        pass = settingsOrOptions.backupPassword || backupPassword;
      }

      if (!settingsOrOptions) {
        return { success: false, message: 'مسار النسخ الاحتياطي مطلوب.' };
      }

      let backupFilePath = null;

      if (settings.backup_path) {
        const validation = backupManager.validateBackupPath(settings.backup_path);
        if (!validation.valid) {
          return { success: false, message: validation.message };
        }
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        backupFilePath = path.join(validation.path, `manual-backup-${timestamp}.qdb`);
      } else {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const { canceled, filePath } = await dialog.showSaveDialog({
          title: 'حفظ نسخة احتياطية',
          defaultPath: `backup-${timestamp}.qdb`,
          filters: [
            { name: 'نسخ احتياطية (*.qdb)', extensions: ['qdb', 'QDB'] },
            { name: 'كل الملفات (*.*)', extensions: ['*'] },
          ],
        });

        if (canceled || !filePath) {
          return { success: false, cancelled: true, message: 'تم إلغاء النسخ الاحتياطي.' };
        }
        backupFilePath = filePath;
      }

      // The window never holds the transfer key: back up with the one saved in the database.
      const backupSettings = { ...settings, association_transfer_key: await getSavedTransferKey() };
      log(`Starting manual backup to: ${backupFilePath}`);
      return await backupManager.runBackup(backupSettings, backupFilePath, pass);
    } catch (error) {
      logError('Error in backup:run IPC wrapper:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  ipcMain.handle('backup:getStatus', () => {
    try {
      const store = new Store();
      const lastBackupStatus = store.get('last_backup_status');
      return { success: true, status: lastBackupStatus };
    } catch (error) {
      logError('Error in backup:getStatus IPC wrapper:', error);
      return { success: false, message: 'تعذر تحميل حالة النسخ الاحتياطي.' };
    }
  });

  ipcMain.handle(
    'db:import',
    async (event, { password, filePath, backupPassword, allowUnsigned }) => {
      // Re-authenticate the logged-in user, never a user id sent by the window.
      const confirmingUserId = getUserIdForEvent(event);
      if (!password || !confirmingUserId) {
        return { success: false, message: 'بيانات المصادقة غير كاملة.' };
      }
      try {
        const currentUser = await db.getQuery('SELECT password FROM users WHERE id = ?', [
          confirmingUserId,
        ]);
        if (!currentUser) {
          return { success: false, message: 'المستخدم الحالي غير موجود.' };
        }
        const isMatch = await bcrypt.compare(password, currentUser.password);
        if (!isMatch) {
          return { success: false, message: 'كلمة المرور الحالية التي أدخلتها غير صحيحة.' };
        }

        let importedDbPath = filePath;
        if (!importedDbPath) {
          const { canceled, filePaths } = await dialog.showOpenDialog({
            title: 'اختيار نسخة احتياطية للاسترجاع',
            properties: ['openFile'],
            filters: [
              { name: 'كل الملفات (*.*)', extensions: ['*'] },
              { name: 'نسخ احتياطية (*.qdb)', extensions: ['qdb', 'QDB'] },
            ],
          });
          if (canceled || !filePaths || !filePaths[0]) {
            return { success: false, message: 'لم يتم تحديد أي ملف.' };
          }
          importedDbPath = filePaths[0];
        }

        // Read while the database is still open: restoring closes it before decrypting the file.
        // The backup folder (for the safety copy) and the transfer key come from these settings.
        const { settings: currentSettings } = await internalGetSettingsHandler();
        const savedTransferKey = currentSettings?.association_transfer_key || '';
        const validationResult = await importManager.validateDatabaseFile(
          importedDbPath,
          backupPassword,
          savedTransferKey,
        );
        if (!validationResult.isValid) {
          return { success: false, message: validationResult.message };
        }
        // A backup from before version 1.3.0 is a plain ZIP: nothing proves who made it. It is
        // restored only once the user has confirmed, after this warning.
        if (validationResult.unsigned && allowUnsigned !== true) {
          return {
            success: false,
            needsUnsignedConfirmation: true,
            message:
              'هذه نسخة احتياطية قديمة غير مشفّرة وغير موقّعة (قبل الإصدار 1.3.0): لا شيء يثبت مصدرها. لا تسترجعها إلا إذا كنت متأكداً أنها من نسخ جمعيتكم.',
          };
        }
        return await importManager.replaceDatabase(
          importedDbPath,
          password,
          backupPassword,
          currentSettings,
          validationResult.backup,
        );
      } catch (error) {
        logError('Error during database import process:', error);
        return {
          success: false,
          message: `حدث خطأ فادح أثناء الاستيراد: ${arabicReason(error)}`,
        };
      }
    },
  );

  // The association transfer key never goes to the window with the settings. A Superadmin sees
  // it, or changes it, only after typing their password again, so a session left open does not
  // expose it.
  ipcMain.handle(
    'backup:reveal-transfer-key',
    requireRoles(['Superadmin'])(async (event, { password } = {}) => {
      try {
        if (!(await isCurrentUserPassword(event, password))) {
          return { success: false, message: WRONG_PASSWORD_MESSAGE };
        }
        const key = await getSavedTransferKey();
        if (!key) {
          return { success: false, message: 'لم يتم تعيين رمز حماية النسخ الاحتياطية بعد.' };
        }
        log('The backup transfer key was revealed to the Superadmin.');
        return { success: true, key };
      } catch (error) {
        logError('Revealing the backup transfer key failed:', error);
        return { success: false, message: 'تعذر عرض رمز حماية النسخ الاحتياطية.' };
      }
    }),
  );

  ipcMain.handle(
    'backup:set-transfer-key',
    requireRoles(['Superadmin'])(async (event, { password, key, confirmKey } = {}) => {
      try {
        if (!(await isCurrentUserPassword(event, password))) {
          return { success: false, message: WRONG_PASSWORD_MESSAGE };
        }
        const keyError = checkTransferKey(key, { confirmKey: confirmKey ?? '', password });
        if (keyError) {
          return { success: false, message: keyError };
        }
        await internalSetTransferKey(key);
        await refreshSettings();
        // Scheduled backups hold the settings they were started with: restart them on the new key.
        const { settings } = await internalGetSettingsHandler();
        backupManager.startScheduler(settings);
        log('The backup transfer key was changed.');
        return { success: true, message: 'تم حفظ رمز حماية النسخ الاحتياطية.' };
      } catch (error) {
        logError('Saving the backup transfer key failed:', error);
        return { success: false, message: 'تعذر حفظ رمز حماية النسخ الاحتياطية.' };
      }
    }),
  );

  ipcMain.handle('backup:get-reminder-status', handleGetBackupReminderStatus);

  // Log management handlers for testing
  ipcMain.handle('logs:get-recent', async (_event, { lines = 100 } = {}) => {
    try {
      const logFilePath = getLogFilePath();
      if (!logFilePath || !fs.existsSync(logFilePath)) {
        return { success: true, logs: [], message: 'ملف السجل غير موجود.' };
      }

      const content = fs.readFileSync(logFilePath, 'utf-8');
      const allLines = content.split('\n').filter((l) => l.trim());
      const recentLines = allLines.slice(-lines);

      return { success: true, logs: recentLines };
    } catch (error) {
      logError('Error reading logs:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  ipcMain.handle('logs:get-filtered', async (_event, { keyword, lines = 100 } = {}) => {
    try {
      const logFilePath = getLogFilePath();
      if (!logFilePath || !fs.existsSync(logFilePath)) {
        return { success: true, logs: [], message: 'ملف السجل غير موجود.' };
      }

      const content = fs.readFileSync(logFilePath, 'utf-8');
      const allLines = content.split('\n').filter((l) => l.trim());
      const filtered = allLines.filter((l) => l.includes(keyword)).slice(-lines);

      return { success: true, logs: filtered };
    } catch (error) {
      logError('Error filtering logs:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  ipcMain.handle('logs:clear', async () => {
    try {
      clearLogFile();
      return { success: true, message: 'تم مسح السجل.' };
    } catch (error) {
      logError('Error clearing logs:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  ipcMain.handle('logs:get-file-path', async () => {
    try {
      const logFilePath = getLogFilePath();
      return { success: true, path: logFilePath };
    } catch (error) {
      logError('Error getting log file path:', error);
      return { success: false, message: arabicReason(error) };
    }
  });

  ipcMain.handle('app:relaunch', () => {
    app.relaunch();
    app.exit(0);
  });
}

module.exports = { registerSystemHandlers, handleGetBackupReminderStatus };
