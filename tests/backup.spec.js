const { runBackup, isBackupDue } = require('../src/main/backupManager');
const db = require('../src/db/db');
const fs = require('fs').promises;
const Store = require('electron-store');
const PizZip = require('pizzip');
const keyManager = require('../src/main/keyManager');

jest.mock('pizzip', () => {
  const mockFile = jest.fn();
  const mockGenerate = jest.fn().mockReturnValue(Buffer.from('mock-zip-bytes'));
  const MockPizZip = jest.fn(() => ({
    file: mockFile,
    generate: mockGenerate,
  }));
  MockPizZip.mockInstance = { file: mockFile, generate: mockGenerate };
  return MockPizZip;
});
jest.mock('fs', () => ({
  promises: {
    writeFile: jest.fn().mockResolvedValue(),
    rename: jest.fn().mockResolvedValue(),
    rm: jest.fn().mockResolvedValue(),
    stat: jest.fn().mockResolvedValue({ size: 100 }),
  },
  existsSync: jest.fn().mockReturnValue(false),
}));
jest.mock('../src/main/keyManager');

const mockStore = new Store();

describe('Backup Manager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    PizZip.mockClear();
    keyManager.getDbKey.mockReturnValue('mock-db-key');
    // Provide a default mock implementation for all tests
    db.allQuery.mockResolvedValue([]);
  });

  describe('runBackup (New SQL-based Logic)', () => {
    const mockSettings = {
      backup_enabled: true,
    };
    const backupFilePath = '/mock/backup-path/backup-test.qdb';
    const mockSalt = 'mock-salt-12345';

    it('should generate a SQL backup successfully', async () => {
      keyManager.getDbSalt.mockReturnValue(mockSalt);
      db.allQuery.mockImplementation(async (sql) => {
        if (sql.startsWith('SELECT name FROM migrations')) return [{ name: '001-init.sql' }];
        if (sql.includes('FROM sqlite_master')) return [{ name: 'students' }];
        return [{ id: 1, name: "Alice's" }];
      });

      const result = await runBackup(mockSettings, backupFilePath);

      expect(keyManager.getDbSalt).toHaveBeenCalledTimes(1);
      expect(db.allQuery).toHaveBeenCalledWith(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'migrations'",
      );
      expect(db.allQuery).toHaveBeenCalledWith('SELECT * FROM "students"');
      const generatedSql = PizZip.mockInstance.file.mock.calls[0][1];
      // The first line lists the migrations of the database.
      expect(generatedSql.split('\n')[0]).toBe('-- qdb-migrations: ["001-init.sql"]');
      expect(generatedSql).toContain(
        'REPLACE INTO "students" ("id", "name") VALUES (1, \'Alice\'\'s\');',
      );
      expect(PizZip).toHaveBeenCalledTimes(1);
      expect(PizZip.mockInstance.file).toHaveBeenCalledWith('backup.sql', expect.any(String));

      // Verify the salt config is now created in memory and added to the zip
      const saltConfigCall = PizZip.mockInstance.file.mock.calls.find(
        (call) => call[0] === 'salt.json',
      );
      expect(saltConfigCall).toBeDefined();
      const saltConfigContent = JSON.parse(saltConfigCall[1].toString());
      expect(saltConfigContent).toEqual({ 'db-salt': mockSalt });

      expect(PizZip.mockInstance.generate).toHaveBeenCalledWith({
        type: 'nodebuffer',
        compression: 'DEFLATE',
      });
      // Written beside the target first, so a failed backup never damages an earlier file.
      expect(fs.writeFile).toHaveBeenCalledWith(`${backupFilePath}.partial`, expect.any(Buffer), {
        flush: true,
      });
      expect(fs.rename).toHaveBeenCalledWith(`${backupFilePath}.partial`, backupFilePath);
      expect(mockStore.set).toHaveBeenCalledWith(
        'last_backup_status',
        expect.objectContaining({ success: true }),
      );
      expect(result.success).toBe(true);
    });

    it('leaves out the old names of renumbered migrations, and keeps those it does not know', async () => {
      keyManager.getDbSalt.mockReturnValue(mockSalt);
      const names = [
        '011-create-inventory-tables.sql', // 1.0.1-beta to 1.1.0
        '012-create-inventory-tables.sql',
        '999-from-a-newer-version.sql',
      ];
      db.allQuery.mockImplementation(async (sql) =>
        sql.startsWith('SELECT name FROM migrations') ? names.map((name) => ({ name })) : [],
      );

      await runBackup(mockSettings, backupFilePath);

      const [firstLine] = PizZip.mockInstance.file.mock.calls[0][1].split('\n');
      // An older app must be able to tell that the backup comes from a newer one.
      expect(firstLine).toBe(
        '-- qdb-migrations: ["012-create-inventory-tables.sql","999-from-a-newer-version.sql"]',
      );
    });

    it('tries again when Windows says that the file is in use', async () => {
      keyManager.getDbSalt.mockReturnValue(mockSalt);
      fs.rename.mockRejectedValueOnce(Object.assign(new Error('in use'), { code: 'EPERM' }));

      const result = await runBackup(mockSettings, backupFilePath);

      expect(result.success).toBe(true);
      expect(fs.rename).toHaveBeenCalledTimes(2);
    });

    it('should call getDbSalt to ensure salt exists', async () => {
      keyManager.getDbSalt.mockReturnValue(mockSalt);
      await runBackup(mockSettings, backupFilePath);
      expect(keyManager.getDbSalt).toHaveBeenCalledTimes(1);
    });

    it('should handle database query errors gracefully', async () => {
      keyManager.getDbSalt.mockReturnValue(mockSalt);
      const dbError = new Error('Database connection failed');
      db.allQuery.mockRejectedValue(dbError);

      const result = await runBackup(mockSettings, backupFilePath);

      expect(fs.writeFile).not.toHaveBeenCalled();
      expect(mockStore.set).toHaveBeenCalledWith(
        'last_backup_status',
        expect.objectContaining({
          success: false,
          message: `فشل النسخة الاحتياطية: حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.`,
        }),
      );
      expect(result.success).toBe(false);
    });
  });

  describe('isBackupDue', () => {
    it('should be due if no previous backup exists', () => {
      mockStore.get.mockReturnValue(null);
      expect(isBackupDue({})).toBe(true);
    });

    it('should be due for daily backup after 24 hours', () => {
      const oneDayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
      mockStore.get.mockReturnValue({ timestamp: oneDayAgo });
      expect(isBackupDue({ backup_frequency: 'daily' })).toBe(true);
    });

    it('should not be due for daily backup within 24 hours', () => {
      const fewHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
      mockStore.get.mockReturnValue({ timestamp: fewHoursAgo });
      expect(isBackupDue({ backup_frequency: 'daily' })).toBe(false);
    });

    it('should be due for weekly backup after 7 days', () => {
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      mockStore.get.mockReturnValue({ timestamp: eightDaysAgo });
      expect(isBackupDue({ backup_frequency: 'weekly' })).toBe(true);
    });

    describe('with a backup time already passed today', () => {
      const pastTime = () => {
        const d = new Date(Date.now() - 60 * 60 * 1000); // an hour ago, today when possible
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      };
      const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

      beforeEach(() => {
        // Keep "an hour ago" on today's date.
        jest.useFakeTimers({ now: new Date(2026, 8, 29, 14, 0, 0) });
      });
      afterEach(() => jest.useRealTimers());

      it('runs a daily backup that has not run today', () => {
        mockStore.get.mockReturnValue({ timestamp: daysAgo(1) });
        expect(isBackupDue({ backup_frequency: 'daily', backup_time: pastTime() })).toBe(true);
      });

      it('does not run a weekly backup two days after the last one', () => {
        mockStore.get.mockReturnValue({ timestamp: daysAgo(2) });
        expect(isBackupDue({ backup_frequency: 'weekly', backup_time: pastTime() })).toBe(false);
      });

      it('runs a weekly backup on its seventh day', () => {
        mockStore.get.mockReturnValue({ timestamp: daysAgo(7) });
        expect(isBackupDue({ backup_frequency: 'weekly', backup_time: pastTime() })).toBe(true);
      });

      it('does not run a monthly backup ten days after the last one', () => {
        mockStore.get.mockReturnValue({ timestamp: daysAgo(10) });
        expect(isBackupDue({ backup_frequency: 'monthly', backup_time: pastTime() })).toBe(false);
      });
    });

    describe('at a fixed time: 29 September 2026, 14:00', () => {
      const NOW = new Date(2026, 8, 29, 14, 0, 0);
      const hoursAgo = (n) => new Date(NOW.getTime() - n * 60 * 60 * 1000).toISOString();
      const due = (backup_frequency, backup_time, lastHoursAgo) => {
        mockStore.get.mockReturnValue({ timestamp: hoursAgo(lastHoursAgo) });
        return isBackupDue({ backup_frequency, backup_time });
      };

      beforeEach(() => jest.useFakeTimers({ now: NOW }));
      afterEach(() => jest.useRealTimers());

      describe("before today's backup time (18:00), a missed backup is caught up", () => {
        it.each([
          ['daily', 25, true],
          ['daily', 20, false],
          ['weekly', 24 * 7 + 1, true],
          ['weekly', 24 * 6, false],
          ['monthly', 24 * 30 + 1, true],
          ['monthly', 24 * 29, false],
          ['an unknown frequency', 24 * 365, false],
        ])('%s, last backup %i hours ago: due %s', (frequency, lastHoursAgo, expected) => {
          expect(due(frequency, '18:00', lastHoursAgo)).toBe(expected);
        });
      });

      describe("after today's backup time (09:00), once a backup has run today", () => {
        it.each([
          ['daily', false],
          ['weekly', false],
          ['monthly', false],
        ])('%s is not due again', (frequency, expected) => {
          // The last backup ran at 10:00 today.
          expect(due(frequency, '09:00', 4)).toBe(expected);
        });
      });

      it('without a backup time, an unknown frequency is never due', () => {
        expect(due('hourly', undefined, 24 * 365)).toBe(false);
      });
    });
  });
});
