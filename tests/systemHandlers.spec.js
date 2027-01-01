const {
  registerSystemHandlers,
  handleGetBackupReminderStatus,
} = require('../src/main/handlers/systemHandlers');

// Mock dependencies
jest.mock('electron', () => ({
  ipcMain: {
    handle: jest.fn(),
    on: jest.fn(),
  },
  app: {
    getVersion: jest.fn(),
  },
  dialog: {
    showSaveDialog: jest.fn(),
    showOpenDialog: jest.fn(),
  },
}));
jest.mock('../src/main/logger', () => ({
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  getLogFilePath: jest.fn(),
  clearLogFile: jest.fn(),
}));
jest.mock('../src/main/exportManager');
jest.mock('../src/main/importManager');
jest.mock('../src/main/backupManager');
jest.mock('../src/main/handlers/settingsHandlers');
jest.mock('electron-store');
jest.mock('bcryptjs');

const { ipcMain, app, dialog } = require('electron');
const db = require('../../db/db');
const { error: logError } = require('../src/main/logger');
const exportManager = require('../src/main/exportManager');
const importManager = require('../src/main/importManager');
const backupManager = require('../src/main/backupManager');
const { internalGetSettingsHandler } = require('../src/main/handlers/settingsHandlers');
const Store = require('electron-store');
const bcrypt = require('bcryptjs');

describe('systemHandlers', () => {
  let handlers = {};
  let mockStore;

  beforeEach(() => {
    jest.clearAllMocks();

    // Capture registered handlers
    ipcMain.handle.mockImplementation((channel, handler) => {
      handlers[channel] = handler;
    });

    mockStore = {
      get: jest.fn(),
    };
    Store.mockImplementation(() => mockStore);
    internalGetSettingsHandler.mockResolvedValue({
      success: true,
      settings: { association_transfer_key: 'saved-transfer-key' },
    });

    registerSystemHandlers();
  });

  describe('get-app-version', () => {
    it('should return app version', async () => {
      app.getVersion.mockReturnValue('1.0.0');

      const result = await handlers['get-app-version']();

      expect(app.getVersion).toHaveBeenCalled();
      expect(result).toBe('1.0.0');
    });
  });

  describe('export:generate', () => {
    it('should generate PDF export successfully', async () => {
      const exportParams = {
        exportType: 'students',
        format: 'pdf',
        columns: [{ key: 'name', header: 'Name' }],
        options: {},
      };
      const mockHeaderData = { nationalAssociationName: 'Test Org' };
      const mockData = [{ name: 'John Doe' }];

      dialog.showSaveDialog.mockResolvedValue({ filePath: '/path/to/export.pdf' });
      exportManager.getExportHeaderData.mockResolvedValue(mockHeaderData);
      exportManager.fetchExportData.mockResolvedValue(mockData);
      exportManager.generatePdf.mockResolvedValue();

      const result = await handlers['export:generate'](null, exportParams);

      expect(dialog.showSaveDialog).toHaveBeenCalledWith({
        title: 'حفظ تقرير الطلاب',
        defaultPath: expect.stringContaining('تقرير الطلاب-'),
        filters: [{ name: 'ملفات PDF', extensions: ['pdf'] }],
      });
      expect(exportManager.fetchExportData).toHaveBeenCalledWith({
        type: 'students',
        fields: ['name'],
        options: {},
      });
      expect(exportManager.generatePdf).toHaveBeenCalledWith(
        'تقرير الطلاب',
        exportParams.columns,
        mockData,
        '/path/to/export.pdf',
        mockHeaderData,
      );
      expect(result).toEqual({
        success: true,
        message: 'تم حفظ الملف في: /path/to/export.pdf',
      });
    });

    it('should generate XLSX export successfully', async () => {
      const exportParams = {
        exportType: 'teachers',
        format: 'xlsx',
        columns: [{ key: 'name', header: 'Name' }],
        options: {},
      };
      const mockData = [{ name: 'Jane Smith' }];

      dialog.showSaveDialog.mockResolvedValue({ filePath: '/path/to/export.xlsx' });
      exportManager.getExportHeaderData.mockResolvedValue({});
      exportManager.fetchExportData.mockResolvedValue(mockData);
      exportManager.generateXlsx.mockResolvedValue();

      const result = await handlers['export:generate'](null, exportParams);

      expect(dialog.showSaveDialog).toHaveBeenCalledWith({
        title: 'حفظ تقرير المعلمين',
        defaultPath: expect.stringContaining('تقرير المعلمين-'),
        filters: [{ name: 'ملفات Excel', extensions: ['xlsx'] }],
      });
      expect(exportManager.generateXlsx).toHaveBeenCalled();
      expect(result.success).toBe(true);
    });

    it('should generate DOCX export successfully', async () => {
      const exportParams = {
        exportType: 'admins',
        format: 'docx',
        columns: [{ key: 'username', header: 'Username' }],
        options: {},
      };
      const mockData = [{ username: 'admin' }];

      dialog.showSaveDialog.mockResolvedValue({ filePath: '/path/to/export.docx' });
      exportManager.getExportHeaderData.mockResolvedValue({});
      exportManager.fetchExportData.mockResolvedValue(mockData);
      exportManager.generateDocx.mockResolvedValue();

      const result = await handlers['export:generate'](null, exportParams);

      expect(dialog.showSaveDialog).toHaveBeenCalledWith({
        title: 'حفظ تقرير المستخدمين',
        defaultPath: expect.stringContaining('تقرير المستخدمين-'),
        filters: [{ name: 'ملفات Word', extensions: ['docx'] }],
      });
      expect(exportManager.generateDocx).toHaveBeenCalled();
      expect(result.success).toBe(true);
    });

    it('has no separate financial-report path: the export whitelist refuses that type', async () => {
      dialog.showSaveDialog.mockResolvedValue({ filePath: '/path/to/financial.xlsx' });
      exportManager.getExportHeaderData.mockResolvedValue({});
      exportManager.fetchExportData.mockRejectedValue(
        new Error('Invalid export type: financial-report'),
      );

      const result = await handlers['export:generate'](null, {
        exportType: 'financial-report',
        format: 'xlsx',
        columns: [{ key: 'name', header: 'x' }],
        options: { period: { startDate: '2024-01-01', endDate: '2024-12-31' } },
      });

      expect(exportManager.fetchExportData).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'financial-report' }),
      );
      expect(result.success).toBe(false);
    });

    it('should handle user cancellation', async () => {
      const exportParams = {
        exportType: 'students',
        format: 'pdf',
        columns: [{ key: 'name', header: 'Name' }],
        options: {},
      };

      dialog.showSaveDialog.mockResolvedValue({ filePath: undefined });

      const result = await handlers['export:generate'](null, exportParams);

      expect(result).toEqual({
        success: false,
        cancelled: true,
        message: 'تم إلغاء التصدير.',
      });
    });

    it('should handle no data available', async () => {
      const exportParams = {
        exportType: 'students',
        format: 'pdf',
        columns: [{ key: 'name', header: 'Name' }],
        options: {},
      };

      dialog.showSaveDialog.mockResolvedValue({ filePath: '/path/to/export.pdf' });
      exportManager.getExportHeaderData.mockResolvedValue({});
      exportManager.fetchExportData.mockResolvedValue([]);

      const result = await handlers['export:generate'](null, exportParams);

      expect(result).toEqual({
        success: false,
        message: 'لا توجد بيانات مطابقة للتصدير.',
      });
    });

    it('should handle unsupported format', async () => {
      const exportParams = {
        exportType: 'students',
        format: 'unsupported',
        columns: [{ key: 'name', header: 'Name' }],
        options: {},
      };
      const mockData = [{ name: 'John' }];

      dialog.showSaveDialog.mockResolvedValue({ filePath: '/path/to/export.unsupported' });
      exportManager.getExportHeaderData.mockResolvedValue({});
      exportManager.fetchExportData.mockResolvedValue(mockData);

      const result = await handlers['export:generate'](null, exportParams);

      expect(result.success).toBe(false);
      expect(result.message).toContain('صيغة التصدير غير معروفة.');
    });

    it('should handle export errors', async () => {
      const exportParams = {
        exportType: 'students',
        format: 'pdf',
        columns: [{ key: 'name', header: 'Name' }],
        options: {},
      };
      const error = new Error('Export failed');

      dialog.showSaveDialog.mockResolvedValue({ filePath: '/path/to/export.pdf' });
      exportManager.getExportHeaderData.mockRejectedValue(error);

      const result = await handlers['export:generate'](null, exportParams);

      expect(logError).toHaveBeenCalledWith('Error during export (students, pdf):', error);
      expect(result).toEqual({
        success: false,
        message: 'حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.',
      });
    });
  });

  describe('dialog:openDirectory', () => {
    it('should open directory dialog successfully', async () => {
      dialog.showOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['/path/to/directory'],
      });

      const result = await handlers['dialog:openDirectory']();

      expect(dialog.showOpenDialog).toHaveBeenCalledWith({
        properties: ['openDirectory'],
      });
      expect(result).toEqual({
        success: true,
        path: '/path/to/directory',
      });
    });

    it('should handle user cancellation', async () => {
      dialog.showOpenDialog.mockResolvedValue({ canceled: true });

      const result = await handlers['dialog:openDirectory']();

      expect(result).toEqual({ success: false });
    });
  });

  describe('backup:run', () => {
    it('should run backup successfully', async () => {
      const settings = {};
      const mockResult = { success: true, message: 'Backup completed' };

      dialog.showSaveDialog.mockResolvedValue({
        canceled: false,
        filePath: '/path/to/backup.qdb',
      });
      backupManager.runBackup.mockResolvedValue(mockResult);

      const result = await handlers['backup:run'](null, settings);

      expect(dialog.showSaveDialog).toHaveBeenCalledWith({
        title: 'حفظ نسخة احتياطية',
        defaultPath: expect.stringContaining('backup-'),
        filters: [
          { name: 'نسخ احتياطية (*.qdb)', extensions: ['qdb', 'QDB'] },
          { name: 'كل الملفات (*.*)', extensions: ['*'] },
        ],
      });
      expect(backupManager.runBackup).toHaveBeenCalledWith(
        { association_transfer_key: 'saved-transfer-key' },
        '/path/to/backup.qdb',
        undefined,
      );
      expect(result).toBe(mockResult);
    });

    it('should back up with the saved transfer key, not one sent by the window', async () => {
      dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/path/to/b.qdb' });
      backupManager.runBackup.mockResolvedValue({ success: true });

      await handlers['backup:run'](null, { association_transfer_key: 'from-the-window' });

      expect(backupManager.runBackup).toHaveBeenCalledWith(
        { association_transfer_key: 'saved-transfer-key' },
        '/path/to/b.qdb',
        undefined,
      );
    });

    it('should handle user cancellation', async () => {
      const settings = {};
      dialog.showSaveDialog.mockResolvedValue({ canceled: true });

      const result = await handlers['backup:run'](null, settings);

      expect(result).toEqual({
        success: false,
        cancelled: true,
        message: 'تم إلغاء النسخ الاحتياطي.',
      });
    });

    it('should handle missing settings', async () => {
      const result = await handlers['backup:run'](null, null);

      expect(result.success).toBe(false);
      expect(result.message).toContain('مسار النسخ الاحتياطي مطلوب.');
    });

    it('should handle backup errors', async () => {
      const settings = {};
      const error = new Error('Backup failed');

      dialog.showSaveDialog.mockResolvedValue({
        canceled: false,
        filePath: '/path/to/backup.qdb',
      });
      backupManager.runBackup.mockRejectedValue(error);

      const result = await handlers['backup:run'](null, settings);

      expect(logError).toHaveBeenCalledWith('Error in backup:run IPC wrapper:', error);
      expect(result).toEqual({
        success: false,
        message: 'حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.',
      });
    });

    it('should return validation error when backup_path is configured but invalid', async () => {
      const settings = { backup_path: 'relative/path' };
      backupManager.validateBackupPath.mockReturnValue({
        valid: false,
        message: 'مسار النسخ الاحتياطي يجب أن يكون مساراً كاملاً.',
      });

      const result = await handlers['backup:run'](null, settings);

      expect(backupManager.validateBackupPath).toHaveBeenCalledWith('relative/path');
      expect(result).toEqual({
        success: false,
        message: 'مسار النسخ الاحتياطي يجب أن يكون مساراً كاملاً.',
      });
      expect(dialog.showSaveDialog).not.toHaveBeenCalled();
      expect(backupManager.runBackup).not.toHaveBeenCalled();
    });
  });

  describe('backup:getStatus', () => {
    it('should get backup status successfully', async () => {
      const mockStatus = {
        success: true,
        timestamp: '2024-01-01T00:00:00.000Z',
        message: 'Backup completed',
      };
      mockStore.get.mockReturnValue(mockStatus);

      const result = await handlers['backup:getStatus']();

      expect(mockStore.get).toHaveBeenCalledWith('last_backup_status');
      expect(result).toEqual({
        success: true,
        status: mockStatus,
      });
    });

    it('should handle errors when getting backup status', async () => {
      const error = new Error('Store error');
      mockStore.get.mockImplementation(() => {
        throw error;
      });

      const result = await handlers['backup:getStatus']();

      expect(logError).toHaveBeenCalledWith('Error in backup:getStatus IPC wrapper:', error);
      expect(result).toEqual({
        success: false,
        message: 'تعذر تحميل حالة النسخ الاحتياطي.',
      });
    });
  });

  describe('db:import', () => {
    const sessionManager = require('../src/main/sessionManager');
    // The window of the logged-in user (id 1) who confirms the restore with their password.
    const importEvent = { sender: { id: 30 } };
    beforeEach(() =>
      sessionManager.createSession(importEvent.sender, { id: 1, username: 'admin' }, null),
    );
    afterEach(() => sessionManager.revokeAllSessions());

    it('should import database successfully', async () => {
      const password = 'correct-password';
      const userId = 1;
      const mockUser = { password: 'hashed-password' };
      const mockValidationResult = { isValid: true, backup: { sqlScript: 'read once' } };
      const mockImportResult = { success: true, message: 'Import completed' };

      db.getQuery.mockResolvedValue(mockUser);
      bcrypt.compare.mockResolvedValue(true);
      dialog.showOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['/path/to/backup.qdb'],
      });
      importManager.validateDatabaseFile.mockResolvedValue(mockValidationResult);
      importManager.replaceDatabase.mockResolvedValue(mockImportResult);

      const result = await handlers['db:import'](importEvent, { password });

      expect(db.getQuery).toHaveBeenCalledWith('SELECT password FROM users WHERE id = ?', [userId]);
      expect(bcrypt.compare).toHaveBeenCalledWith(password, 'hashed-password');
      // The saved key is read before the restore closes the database.
      expect(importManager.validateDatabaseFile).toHaveBeenCalledWith(
        '/path/to/backup.qdb',
        undefined,
        'saved-transfer-key',
      );
      // The restore uses the package the check read: the file is decrypted once.
      expect(importManager.replaceDatabase).toHaveBeenCalledWith(
        '/path/to/backup.qdb',
        password,
        undefined,
        { association_transfer_key: 'saved-transfer-key' },
        mockValidationResult.backup,
      );
      expect(result).toBe(mockImportResult);
    });

    it('should handle missing authentication data', async () => {
      const result = await handlers['db:import'](importEvent, { password: null });

      expect(result).toEqual({
        success: false,
        message: 'بيانات المصادقة غير كاملة.',
      });
    });

    it('should handle user not found', async () => {
      db.getQuery.mockResolvedValue(null);

      const result = await handlers['db:import'](importEvent, { password: 'password' });

      expect(result).toEqual({
        success: false,
        message: 'المستخدم الحالي غير موجود.',
      });
    });

    it('should handle incorrect password', async () => {
      const mockUser = { password: 'hashed-password' };
      db.getQuery.mockResolvedValue(mockUser);
      bcrypt.compare.mockResolvedValue(false);

      const result = await handlers['db:import'](importEvent, { password: 'wrong-password' });

      expect(result).toEqual({
        success: false,
        message: 'كلمة المرور الحالية التي أدخلتها غير صحيحة.',
      });
    });

    it('should handle user cancellation', async () => {
      const mockUser = { password: 'hashed-password' };
      db.getQuery.mockResolvedValue(mockUser);
      bcrypt.compare.mockResolvedValue(true);
      dialog.showOpenDialog.mockResolvedValue({ canceled: true });

      const result = await handlers['db:import'](importEvent, { password: 'password' });

      expect(result).toEqual({
        success: false,
        message: 'لم يتم تحديد أي ملف.',
      });
    });

    it('should handle invalid database file', async () => {
      const mockUser = { password: 'hashed-password' };
      const mockValidationResult = { isValid: false, message: 'Invalid file' };

      db.getQuery.mockResolvedValue(mockUser);
      bcrypt.compare.mockResolvedValue(true);
      dialog.showOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['/path/to/invalid.qdb'],
      });
      importManager.validateDatabaseFile.mockResolvedValue(mockValidationResult);

      const result = await handlers['db:import'](importEvent, { password: 'password' });

      expect(result).toEqual({
        success: false,
        message: 'Invalid file',
      });
    });

    it('should handle import errors', async () => {
      const mockUser = { password: 'hashed-password' };
      const error = new Error('Import failed');

      db.getQuery.mockResolvedValue(mockUser);
      bcrypt.compare.mockResolvedValue(true);
      dialog.showOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: ['/path/to/backup.qdb'],
      });
      importManager.validateDatabaseFile.mockRejectedValue(error);

      const result = await handlers['db:import'](importEvent, { password: 'password' });

      expect(logError).toHaveBeenCalledWith('Error during database import process:', error);
      expect(result.success).toBe(false);
      expect(result.message).toContain('حدث خطأ فادح أثناء الاستيراد');
    });

    it('should check the password of the logged-in user, not the id the renderer sends', async () => {
      const sessionManager = require('../src/main/sessionManager');
      sessionManager.createSession({ id: 31 }, { id: 4, username: 'admin' }, null);
      db.getQuery.mockResolvedValue(undefined);

      await handlers['db:import']({ sender: { id: 31 } }, { password: 'password' });

      expect(db.getQuery).toHaveBeenCalledWith('SELECT password FROM users WHERE id = ?', [4]);
      sessionManager.revokeAllSessions();
    });

    it('never takes the user to re-authenticate from the window', async () => {
      sessionManager.revokeAllSessions();

      const result = await handlers['db:import'](importEvent, { password: 'password', userId: 1 });

      expect(result).toEqual({ success: false, message: 'بيانات المصادقة غير كاملة.' });
      expect(db.getQuery).not.toHaveBeenCalled();
    });

    describe('an unsigned backup from before 1.3.0', () => {
      beforeEach(() => {
        db.getQuery.mockResolvedValue({ password: 'hashed-password' });
        bcrypt.compare.mockResolvedValue(true);
        importManager.validateDatabaseFile.mockResolvedValue({ isValid: true, unsigned: true });
        importManager.replaceDatabase.mockResolvedValue({ success: true });
      });

      it('is not restored before the user accepts the warning', async () => {
        const result = await handlers['db:import'](importEvent, {
          password: 'password',
          filePath: '/old.qdb',
        });

        expect(result).toEqual({
          success: false,
          needsUnsignedConfirmation: true,
          message: expect.stringContaining('غير موقّعة'),
        });
        expect(importManager.replaceDatabase).not.toHaveBeenCalled();
      });

      it('is restored once the user accepted it', async () => {
        const result = await handlers['db:import'](importEvent, {
          password: 'password',
          filePath: '/old.qdb',
          allowUnsigned: true,
        });

        expect(result).toEqual({ success: true });
        expect(importManager.replaceDatabase).toHaveBeenCalledWith(
          '/old.qdb',
          'password',
          undefined,
          expect.any(Object),
          undefined,
        );
      });
    });
  });
  describe('backup transfer key', () => {
    const sessionManager = require('../src/main/sessionManager');
    const superadminEvent = { sender: { id: 51 } };
    const adminEvent = { sender: { id: 52 } };

    beforeEach(() => {
      sessionManager.createSession(superadminEvent.sender, {
        id: 4,
        username: 'super',
        roles: ['Superadmin'],
      });
      sessionManager.createSession(adminEvent.sender, {
        id: 5,
        username: 'admin',
        roles: ['Administrator'],
      });
      db.getQuery.mockResolvedValue({ password: 'hashed-password' });
    });

    afterEach(() => sessionManager.revokeAllSessions());

    describe('backup:reveal-transfer-key', () => {
      it('returns the saved key after checking the Superadmin password', async () => {
        bcrypt.compare.mockResolvedValue(true);

        const result = await handlers['backup:reveal-transfer-key'](superadminEvent, {
          password: 'my-password',
        });

        expect(db.getQuery).toHaveBeenCalledWith('SELECT password FROM users WHERE id = ?', [4]);
        expect(bcrypt.compare).toHaveBeenCalledWith('my-password', 'hashed-password');
        expect(result).toEqual({ success: true, key: 'saved-transfer-key' });
      });

      it('refuses a wrong password without returning the key', async () => {
        bcrypt.compare.mockResolvedValue(false);

        const result = await handlers['backup:reveal-transfer-key'](superadminEvent, {
          password: 'wrong',
        });

        expect(result).toEqual({
          success: false,
          message: 'كلمة المرور الحالية التي أدخلتها غير صحيحة.',
        });
      });

      it('refuses when no password is given', async () => {
        const result = await handlers['backup:reveal-transfer-key'](superadminEvent, {});

        expect(result.success).toBe(false);
        expect(bcrypt.compare).not.toHaveBeenCalled();
      });

      it('is denied to an Administrator', async () => {
        bcrypt.compare.mockResolvedValue(true);

        await expect(
          handlers['backup:reveal-transfer-key'](adminEvent, { password: 'my-password' }),
        ).rejects.toThrow('غير مسموح به.');
      });

      it('says so when no key is set', async () => {
        bcrypt.compare.mockResolvedValue(true);
        internalGetSettingsHandler.mockResolvedValue({
          success: true,
          settings: { association_transfer_key: '' },
        });

        const result = await handlers['backup:reveal-transfer-key'](superadminEvent, {
          password: 'my-password',
        });

        expect(result.success).toBe(false);
        expect(result.key).toBeUndefined();
      });
    });

    describe('backup:set-transfer-key', () => {
      const { internalSetTransferKey } = require('../src/main/handlers/settingsHandlers');

      it('saves a valid key and restarts scheduled backups on it', async () => {
        bcrypt.compare.mockResolvedValue(true);

        const result = await handlers['backup:set-transfer-key'](superadminEvent, {
          password: 'my-password',
          key: 'new-branch-key',
          confirmKey: 'new-branch-key',
        });

        expect(result.success).toBe(true);
        expect(internalSetTransferKey).toHaveBeenCalledWith('new-branch-key');
        expect(backupManager.startScheduler).toHaveBeenCalled();
      });

      it('refuses a wrong password', async () => {
        bcrypt.compare.mockResolvedValue(false);

        const result = await handlers['backup:set-transfer-key'](superadminEvent, {
          password: 'wrong',
          key: 'new-branch-key',
          confirmKey: 'new-branch-key',
        });

        expect(result.success).toBe(false);
        expect(internalSetTransferKey).not.toHaveBeenCalled();
      });

      it.each([
        ['too short', 'short', 'short', 'أحرف على الأقل'],
        ['not confirmed', 'new-branch-key', 'other-branch-key', 'غير متطابقين'],
        ['the same as the password', 'my-password', 'my-password', 'يختلف'],
      ])('refuses a key that is %s', async (_label, key, confirmKey, message) => {
        bcrypt.compare.mockResolvedValue(true);

        const result = await handlers['backup:set-transfer-key'](superadminEvent, {
          password: 'my-password',
          key,
          confirmKey,
        });

        expect(result.success).toBe(false);
        expect(result.message).toContain(message);
        expect(internalSetTransferKey).not.toHaveBeenCalled();
      });

      it('is denied to an Administrator', async () => {
        await expect(
          handlers['backup:set-transfer-key'](adminEvent, {
            password: 'my-password',
            key: 'new-branch-key',
            confirmKey: 'new-branch-key',
          }),
        ).rejects.toThrow('غير مسموح به.');
      });
    });

    it('no longer offers database key rotation', () => {
      expect(handlers['db:rotate-key']).toBeUndefined();
    });
  });

  describe('handleGetBackupReminderStatus', () => {
    it('should return no reminder when disabled', async () => {
      const mockSettings = { backup_reminder_enabled: false };
      internalGetSettingsHandler.mockResolvedValue({ settings: mockSettings });

      const result = await handleGetBackupReminderStatus();

      expect(result).toEqual({ showReminder: false });
    });

    it('should return reminder when no backup exists', async () => {
      const mockSettings = { backup_reminder_enabled: true };
      internalGetSettingsHandler.mockResolvedValue({ settings: mockSettings });
      mockStore.get.mockReturnValue(null);

      const result = await handleGetBackupReminderStatus();

      expect(result).toEqual({
        showReminder: true,
        daysSinceLastBackup: Infinity,
      });
    });

    it('should return reminder when backup is overdue', async () => {
      const mockSettings = {
        backup_reminder_enabled: true,
        backup_reminder_frequency_days: 7,
      };
      const oldBackup = {
        timestamp: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(), // 10 days ago
      };

      internalGetSettingsHandler.mockResolvedValue({ settings: mockSettings });
      mockStore.get.mockReturnValue(oldBackup);

      const result = await handleGetBackupReminderStatus();

      expect(result.showReminder).toBe(true);
      expect(result.daysSinceLastBackup).toBe(10);
    });

    it('should return no reminder when backup is recent', async () => {
      const mockSettings = {
        backup_reminder_enabled: true,
        backup_reminder_frequency_days: 7,
      };
      const recentBackup = {
        timestamp: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(), // 3 days ago
      };

      internalGetSettingsHandler.mockResolvedValue({ settings: mockSettings });
      mockStore.get.mockReturnValue(recentBackup);

      const result = await handleGetBackupReminderStatus();

      expect(result).toEqual({ showReminder: false });
    });

    it('should handle errors gracefully', async () => {
      const error = new Error('Settings error');
      internalGetSettingsHandler.mockRejectedValue(error);

      const result = await handleGetBackupReminderStatus();

      expect(logError).toHaveBeenCalledWith('Error checking backup reminder status:', error);
      expect(result).toEqual({
        showReminder: false,
        error: 'تعذر التحقق من حالة النسخ الاحتياطي.',
      });
    });
  });
});
