// tests/index.spec.js
const path = require('path');

// The main process wires everything together; its collaborators are replaced so the tests can
// check the startup sequence itself.
jest.mock('../src/main/logger');
jest.mock('electron-reloader', () => jest.fn());
jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('electron-store', () => {
  const store = { get: jest.fn(), set: jest.fn(), delete: jest.fn(), has: jest.fn() };
  const Store = jest.fn(() => store);
  Store.store = store;
  return Store;
});
jest.mock('../src/main/ipcSecurity', () => ({
  installIpcGuard: jest.fn(),
  holdProtectedChannelsUntil: jest.fn(),
}));
jest.mock('../src/main/authMiddleware', () => ({
  requireRoles: jest.fn(() => (handler) => handler),
}));
jest.mock('../src/main/settingsManager', () => ({ refreshSettings: jest.fn() }));
jest.mock('../src/main/handlers/settingsHandlers', () => ({
  registerSettingsHandlers: jest.fn(),
  internalGetSettingsHandler: jest.fn(),
}));
jest.mock('../src/main/handlers/ageGroupHandlers', () => ({ registerAgeGroupHandlers: jest.fn() }));
jest.mock('../src/main/handlers/financialHandlers', () => ({
  registerFinancialHandlers: jest.fn(),
}));
jest.mock('../src/main/services/finance/accounts', () => ({
  recomputeAccountBalances: jest.fn(),
}));
jest.mock('../src/main/backupManager', () => ({
  startScheduler: jest.fn(),
  stopScheduler: jest.fn(),
}));
jest.mock('../src/main/feeChargeScheduler', () => ({
  startScheduler: jest.fn(),
  stopScheduler: jest.fn(),
  onAppStartup: jest.fn(),
}));
jest.mock('../src/main/exportManager', () => ({ generateDevExcelTemplate: jest.fn() }));
jest.mock('../src/main/services/financialWordExportService', () => ({
  registerFinancialWordExportHandlers: jest.fn(),
}));
jest.mock('../src/main/services/financialExportService', () => ({
  registerFinancialExportHandlers: jest.fn(),
}));
jest.mock('../src/main/services/cashLedgerExport', () => ({
  generateCashLedgerReport: jest.fn(),
}));
jest.mock('../src/main/services/inventoryLedgerExport', () => ({
  generateInventoryLedger: jest.fn(),
}));
jest.mock('../src/main/handlers/studentFeeHandlers', () => ({
  registerStudentFeeHandlers: jest.fn(),
}));
jest.mock('../src/main/handlers/studentHandlers', () => ({ registerStudentHandlers: jest.fn() }));
jest.mock('../src/main/handlers/teacherHandlers', () => ({ registerTeacherHandlers: jest.fn() }));
jest.mock('../src/main/handlers/classHandlers', () => ({ registerClassHandlers: jest.fn() }));
jest.mock('../src/main/handlers/groupHandlers', () => ({ registerGroupHandlers: jest.fn() }));
jest.mock('../src/main/handlers/userHandlers', () => ({ registerUserHandlers: jest.fn() }));
jest.mock('../src/main/handlers/attendanceHandlers', () => ({
  registerAttendanceHandlers: jest.fn(),
}));
jest.mock('../src/main/handlers/authHandlers', () => ({ registerAuthHandlers: jest.fn() }));
jest.mock('../src/main/handlers/dashboardHandlers', () => ({
  registerDashboardHandlers: jest.fn(),
}));
jest.mock('../src/main/handlers/systemHandlers', () => ({ registerSystemHandlers: jest.fn() }));
jest.mock('../src/main/handlers/importHandlers', () => ({ registerImportHandlers: jest.fn() }));
jest.mock('../src/main/handlers/receiptHandlers', () => ({ registerReceiptHandlers: jest.fn() }));
jest.mock('../src/main/handlers/inventoryHandlers', () => ({
  registerInventoryHandlers: jest.fn(),
}));

const mockApp = {
  isPackaged: false,
  getPath: jest.fn((name) => `/mock/path/${name}`),
  getAppPath: jest.fn(() => path.resolve('/mock/app/path')),
  getVersion: jest.fn(() => '1.4.3'),
  quit: jest.fn(),
  requestSingleInstanceLock: jest.fn(() => true),
  // Never resolves: the tests call initializeApp themselves.
  whenReady: jest.fn(() => new Promise(() => {})),
  on: jest.fn(),
};
const mockWindow = {
  maximize: jest.fn(),
  show: jest.fn(),
  loadURL: jest.fn(),
  loadFile: jest.fn(),
  on: jest.fn(),
  once: jest.fn(),
  webContents: {
    id: 11,
    openDevTools: jest.fn(),
    send: jest.fn(),
    on: jest.fn(),
    setWindowOpenHandler: jest.fn(),
    // The page's animation frames (index.js waits for the first screen to be drawn).
    executeJavaScript: jest.fn(() => Promise.resolve()),
  },
};
const mockBrowserWindow = jest.fn(() => mockWindow);
mockBrowserWindow.getAllWindows = jest.fn(() => []);

jest.mock('electron', () => ({
  app: mockApp,
  BrowserWindow: mockBrowserWindow,
  ipcMain: { handle: jest.fn(), on: jest.fn() },
  Menu: { setApplicationMenu: jest.fn() },
  protocol: { registerFileProtocol: jest.fn() },
  dialog: {
    showSaveDialog: jest.fn(),
    showOpenDialog: jest.fn(),
    showErrorBox: jest.fn(),
  },
}));

const { ipcMain, dialog } = require('electron');
const Store = require('electron-store');
const db = require('../src/db/db');
const logger = require('../src/main/logger');
const { installIpcGuard, holdProtectedChannelsUntil } = require('../src/main/ipcSecurity');
const { recomputeAccountBalances } = require('../src/main/services/finance/accounts');
const { internalGetSettingsHandler } = require('../src/main/handlers/settingsHandlers');
const backupManager = require('../src/main/backupManager');
const feeChargeScheduler = require('../src/main/feeChargeScheduler');
const sessionManager = require('../src/main/sessionManager');

describe('Main Process (index.js)', () => {
  let initializeApp;
  // Registered once, when the module loads.
  let installGuardOrder;
  let installGuardTarget;
  let firstListenerOrder;
  let logoutListener;
  let willQuitListener;
  let secondInstanceListener;

  beforeAll(() => {
    ({ initializeApp } = require('../src/main/index'));
    installGuardOrder = installIpcGuard.mock.invocationCallOrder[0];
    [installGuardTarget] = installIpcGuard.mock.calls[0];
    firstListenerOrder = ipcMain.on.mock.invocationCallOrder[0];
    logoutListener = ipcMain.on.mock.calls.find(([channel]) => channel === 'logout');
    willQuitListener = mockApp.on.mock.calls.find(([event]) => event === 'will-quit')[1];
    secondInstanceListener = mockApp.on.mock.calls.find(
      ([event]) => event === 'second-instance',
    )?.[1];
  });

  const handler = (channel) => ipcMain.handle.mock.calls.find(([name]) => name === channel)?.[1];
  // Lets every pending promise callback run.
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  // The window appears on screen and draws its first frame (the start-up maintenance starts).
  const emitShow = () =>
    mockWindow.once.mock.calls
      .filter(([event]) => event === 'show')
      .forEach(([, listener]) => listener());
  const showWindow = async () => {
    emitShow();
    await flush();
  };

  beforeEach(() => {
    // initializeApp arms timers for the start-up maintenance: fake ones are dropped after each
    // test instead of firing in a later one (setImmediate stays real for flush()).
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.clearAllMocks();
    db.resetMocks();
    db.initializeDatabase.mockResolvedValue();
    db.hasSuperadmin.mockResolvedValue(false);
    db.getQuery.mockResolvedValue({ count: 4 }); // age groups already exist
    mockApp.isPackaged = false;
    Store.store.get.mockReturnValue(undefined);
    Store.store.has.mockReturnValue(false);
    recomputeAccountBalances.mockResolvedValue({ accounts: [] });
    internalGetSettingsHandler.mockResolvedValue({ settings: null });
    feeChargeScheduler.onAppStartup.mockReset();
    mockWindow.webContents.executeJavaScript.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('when the module loads', () => {
    it('installs the IPC guard on ipcMain before registering any listener', () => {
      expect(installGuardTarget).toBe(ipcMain);
      expect(firstListenerOrder).toBeDefined();
      expect(installGuardOrder).toBeLessThan(firstListenerOrder);
    });

    it('revokes the sender session on logout and keeps the database open for the schedulers', async () => {
      sessionManager.createSession({ id: 5 }, { id: 3, username: 'admin', roles: [] }, null);

      await logoutListener[1]({ sender: { id: 5 } });

      expect(sessionManager.getSession(5)).toBeNull();
      expect(db.closeDatabase).not.toHaveBeenCalled();
    });

    it('stops the schedulers, revokes every session and closes the database on quit', async () => {
      sessionManager.createSession({ id: 6 }, { id: 3, username: 'admin', roles: [] }, null);

      await willQuitListener();

      expect(backupManager.stopScheduler).toHaveBeenCalled();
      expect(feeChargeScheduler.stopScheduler).toHaveBeenCalled();
      expect(sessionManager.getSession(6)).toBeNull();
      expect(db.closeDatabase).toHaveBeenCalled();
    });
  });

  describe('initializeApp', () => {
    it('opens the database, then a hardened window on the dev server', async () => {
      await initializeApp();

      expect(db.initializeDatabase).toHaveBeenCalledTimes(1);
      expect(recomputeAccountBalances).toHaveBeenCalledTimes(1);
      expect(mockBrowserWindow).toHaveBeenCalledWith(
        expect.objectContaining({
          show: false,
          webPreferences: expect.objectContaining({
            nodeIntegration: false,
            contextIsolation: true,
            webviewTag: false,
            devTools: true, // development only
          }),
        }),
      );
      expect(mockWindow.loadURL).toHaveBeenCalledWith('http://localhost:3000');
      expect(mockWindow.webContents.setWindowOpenHandler).toHaveBeenCalled();
      expect(mockWindow.webContents.on).toHaveBeenCalledWith('will-navigate', expect.any(Function));
      expect(handler('get-is-packaged')).toBeDefined();
      expect(mockApp.quit).not.toHaveBeenCalled();
    });

    it('signs no token: no secret is derived or stored', async () => {
      await initializeApp();

      expect(process.env.JWT_SECRET).toBeUndefined();
      expect(Store.store.set).not.toHaveBeenCalledWith('jwt_secret', expect.anything());
    });

    it('removes the secret an older version stored, and loads the built window when packaged', async () => {
      mockApp.isPackaged = true;
      Store.store.has.mockImplementation((key) => key === 'jwt_secret');
      Store.store.get.mockImplementation((key) =>
        key === 'jwt_secret' ? 'stored-secret' : undefined,
      );

      await initializeApp();

      expect(Store.store.delete).toHaveBeenCalledWith('jwt_secret');
      expect(Store.store.set).not.toHaveBeenCalledWith('jwt_secret', expect.anything());
      expect(mockWindow.loadFile).toHaveBeenCalledWith(
        expect.stringContaining(path.join('dist', 'renderer', 'index.html')),
      );
      // No DevTools in the installed app.
      expect(mockBrowserWindow).toHaveBeenCalledWith(
        expect.objectContaining({ webPreferences: expect.objectContaining({ devTools: false }) }),
      );
    });

    it('refuses to start when the database cannot be opened', async () => {
      db.initializeDatabase.mockRejectedValue(new Error('مفتاح قاعدة البيانات غير صالح.'));

      await initializeApp();

      expect(logger.error).toHaveBeenCalledWith(
        'Fatal error during application startup:',
        expect.objectContaining({
          message: expect.stringContaining('مفتاح قاعدة البيانات غير صالح'),
        }),
      );
      expect(dialog.showErrorBox).toHaveBeenCalledWith(
        'تعذّر تشغيل التطبيق',
        expect.stringContaining('مفتاح قاعدة البيانات غير صالح'),
      );
      expect(mockApp.quit).toHaveBeenCalled();
    });

    it('shows the error and quits when the database cannot be opened', async () => {
      const dbError = new Error('DB Init Failed');
      db.initializeDatabase.mockRejectedValue(dbError);

      await initializeApp();

      expect(logger.error).toHaveBeenCalledWith('Fatal error during application startup:', dbError);
      expect(dialog.showErrorBox).toHaveBeenCalledWith(
        'تعذّر تشغيل التطبيق',
        expect.stringContaining('حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.'),
      );
      expect(mockApp.quit).toHaveBeenCalled();
      expect(mockBrowserWindow).not.toHaveBeenCalled();
    });

    it('says where the log is: no window opens to show it', async () => {
      db.initializeDatabase.mockRejectedValue(new Error('DB Init Failed'));
      logger.getLogFilePath.mockReturnValueOnce('/data/app-logs.txt');

      await initializeApp();

      expect(dialog.showErrorBox).toHaveBeenCalledWith(
        'تعذّر تشغيل التطبيق',
        'حدث خطأ أثناء بدء التشغيل:\n\n' +
          'حدث خطأ غير متوقع. التفاصيل في سجل البرنامج.\n\n' +
          'سجل البرنامج:\n/data/app-logs.txt',
      );
    });

    it('shows the reason alone when there is no log file', async () => {
      db.initializeDatabase.mockRejectedValue(new Error('DB Init Failed'));
      logger.getLogFilePath.mockReturnValueOnce(null);

      await initializeApp();

      expect(dialog.showErrorBox).toHaveBeenCalledWith(
        'تعذّر تشغيل التطبيق',
        'حدث خطأ أثناء بدء التشغيل:\n\nحدث خطأ غير متوقع. التفاصيل في سجل البرنامج.',
      );
    });

    it('still starts when the balance reconciliation fails', async () => {
      recomputeAccountBalances.mockRejectedValue(new Error('reconcile failed'));

      await initializeApp();

      expect(mockBrowserWindow).toHaveBeenCalled();
      expect(mockApp.quit).not.toHaveBeenCalled();
    });

    it('starts both schedulers and bills missed charges with the saved settings', async () => {
      const settings = { backup_enabled: true, auto_charge_generation_enabled: true };
      internalGetSettingsHandler.mockResolvedValue({ settings });

      await initializeApp();
      await showWindow();

      expect(backupManager.startScheduler).toHaveBeenCalledWith(settings);
      expect(feeChargeScheduler.startScheduler).toHaveBeenCalledWith(settings);
      expect(feeChargeScheduler.onAppStartup).toHaveBeenCalledWith(settings);
    });

    it('opens the window first and bills missed charges once it has drawn its first screen', async () => {
      const settings = { auto_charge_generation_enabled: true };
      internalGetSettingsHandler.mockResolvedValue({ settings });
      let finishCatchUp;
      feeChargeScheduler.onAppStartup.mockReturnValueOnce(
        new Promise((resolve) => (finishCatchUp = resolve)),
      );
      let drawFirstFrame;
      mockWindow.webContents.executeJavaScript.mockReturnValueOnce(
        new Promise((resolve) => (drawFirstFrame = resolve)),
      );

      const starting = initializeApp();
      await flush();

      // The window and the IPC handlers are there before any start-up maintenance.
      expect(mockBrowserWindow).toHaveBeenCalled();
      expect(handler('get-is-packaged')).toBeDefined();
      expect(feeChargeScheduler.onAppStartup).not.toHaveBeenCalled();
      await starting;

      // On screen, first frame not drawn yet: still nothing.
      await showWindow();
      expect(mockWindow.webContents.executeJavaScript).toHaveBeenCalledWith(
        expect.stringContaining('requestAnimationFrame'),
      );
      expect(internalGetSettingsHandler).not.toHaveBeenCalled();

      drawFirstFrame();
      await flush();
      expect(feeChargeScheduler.startScheduler).toHaveBeenCalledWith(settings);
      expect(feeChargeScheduler.onAppStartup).toHaveBeenCalledWith(settings);

      // Protected channels wait for the catch-up to finish.
      expect(holdProtectedChannelsUntil).toHaveBeenCalledTimes(1);
      let released = false;
      holdProtectedChannelsUntil.mock.calls[0][0].then(() => (released = true));
      await flush();
      expect(released).toBe(false);
      finishCatchUp();
      await flush();
      expect(released).toBe(true);
    });

    it('starts them 2 s after the window is shown if it draws nothing (minimised)', async () => {
      const settings = { auto_charge_generation_enabled: true };
      internalGetSettingsHandler.mockResolvedValue({ settings });
      mockWindow.webContents.executeJavaScript.mockReturnValueOnce(new Promise(() => {}));
      await initializeApp();
      emitShow();

      await jest.advanceTimersByTimeAsync(1999);
      expect(feeChargeScheduler.onAppStartup).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(feeChargeScheduler.onAppStartup).toHaveBeenCalledWith(settings);

      // Once only, whatever else happens later.
      await jest.advanceTimersByTimeAsync(20000);
      expect(feeChargeScheduler.onAppStartup).toHaveBeenCalledTimes(1);
    });

    it('starts them 10 s after the window was created if it is never shown', async () => {
      const settings = { auto_charge_generation_enabled: true };
      internalGetSettingsHandler.mockResolvedValue({ settings });
      await initializeApp();
      const [maintenanceDone] = holdProtectedChannelsUntil.mock.calls[0];
      let released = false;
      maintenanceDone.then(() => (released = true));

      // 'ready-to-show' never comes (a GPU problem, a window started hidden): no 'show'.
      await jest.advanceTimersByTimeAsync(9999);
      expect(feeChargeScheduler.onAppStartup).not.toHaveBeenCalled();
      expect(released).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(feeChargeScheduler.onAppStartup).toHaveBeenCalledWith(settings);
      expect(released).toBe(true);
    });

    it('still opens the window when the schedulers fail to start', async () => {
      internalGetSettingsHandler.mockRejectedValue(new Error('settings unreadable'));

      await initializeApp();
      await showWindow();

      expect(backupManager.startScheduler).not.toHaveBeenCalled();
      expect(mockBrowserWindow).toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to start automated schedulers:',
        expect.objectContaining({ message: 'settings unreadable' }),
      );
      expect(mockApp.quit).not.toHaveBeenCalled();
    });

    it('asks the renderer to log out again after a database import', async () => {
      Store.store.get.mockImplementation((key) => key === 'force-relogin-after-restart');

      await initializeApp();

      const [event, onLoad] = mockWindow.webContents.on.mock.calls.find(
        ([name]) => name === 'did-finish-load',
      );
      expect(event).toBe('did-finish-load');
      onLoad();
      expect(mockWindow.webContents.send).toHaveBeenCalledWith('force-logout');
      expect(Store.store.delete).toHaveBeenCalledWith('force-relogin-after-restart');
    });
  });

  describe('one instance at a time', () => {
    it('a second launch quits without starting, leaving the database to the first', () => {
      mockApp.requestSingleInstanceLock.mockReturnValueOnce(false);

      jest.isolateModules(() => require('../src/main/index'));

      expect(mockApp.quit).toHaveBeenCalled();
      expect(mockApp.whenReady).not.toHaveBeenCalled();
    });

    it('the running app brings its window back when it is launched again', () => {
      const window = { isMinimized: jest.fn(() => true), restore: jest.fn(), focus: jest.fn() };
      mockBrowserWindow.getAllWindows.mockReturnValueOnce([window]);

      secondInstanceListener();

      expect(window.restore).toHaveBeenCalled();
      expect(window.focus).toHaveBeenCalled();
    });
  });

  describe('get-initial-credentials', () => {
    it('asks for the superadmin setup while no superadmin exists', async () => {
      await initializeApp();
      db.hasSuperadmin.mockResolvedValue(false);

      await expect(handler('get-initial-credentials')()).resolves.toEqual({ needsSetup: true });
    });

    it('returns nothing once a superadmin exists, checked on every call', async () => {
      await initializeApp();
      db.hasSuperadmin.mockResolvedValue(true);

      await expect(handler('get-initial-credentials')()).resolves.toBeNull();
    });

    it('returns nothing when the check fails', async () => {
      await initializeApp();
      db.hasSuperadmin.mockRejectedValue(new Error('db closed'));

      await expect(handler('get-initial-credentials')()).resolves.toBeNull();
    });
  });
});
