/**
 * @fileoverview Main Electron process entry point for Quran Branch Manager.
 * Handles application lifecycle, window management, database initialization,
 * and IPC handler registration.
 *
 * This file serves as the central coordinator for the desktop application, managing:
 * - Application startup and shutdown
 * - Main window creation and management
 * - Database initialization and encryption
 * - IPC handler registration
 * - Security protocols and crash handling
 *
 * @author Salim Elhani
 * @version 1.0.2-beta
 * @requires electron - Desktop application framework
 * @requires electron-store - Persistent settings storage
 */

const { app, BrowserWindow, ipcMain, Menu, protocol, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');

// =================================================================================
// E2E TEST MODE (QBM_E2E=1)
// =================================================================================
// Isolates all app data (DB, key store, settings, logs) in a throwaway directory.
// Must run before any module that resolves userData at require time
// (logger, keyManager, electron-store).
// Never in a packaged build: the test clock and data directory are for the unpacked app only.
const isE2E = process.env.QBM_E2E === '1' && !app.isPackaged;

// The installed app never runs with a debugger attached (see startupGuard.js).
if (app.isPackaged) {
  const debugSwitches = require('./startupGuard').debugSwitchesIn(app.commandLine, process.argv);
  if (debugSwitches.length > 0) {
    console.error(`Refusing to start with debugging switches: ${debugSwitches.join(', ')}`);
    app.exit(1);
  }
}
if (isE2E) {
  if (!process.env.QBM_E2E_USER_DATA) {
    throw new Error('QBM_E2E=1 requires QBM_E2E_USER_DATA so tests never touch real app data.');
  }
  app.setPath('userData', process.env.QBM_E2E_USER_DATA);

  // Test clock: lets e2e tests simulate months of use. QBM_E2E_NOW sets "now" at launch,
  // and global.__qbmE2ESetNow(iso) moves it while the app runs; time keeps ticking from there.
  const RealDate = Date;
  let offsetMs = process.env.QBM_E2E_NOW
    ? new RealDate(process.env.QBM_E2E_NOW).getTime() - RealDate.now()
    : 0;
  global.Date = class E2EDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offsetMs);
      else super(...args);
    }

    static now() {
      return RealDate.now() + offsetMs;
    }
  };
  global.__qbmE2ESetNow = (iso) => {
    offsetMs = new RealDate(iso).getTime() - RealDate.now();
  };
}

// Unreadable settings file (config.json): moved aside before any module opens it.
// It only holds what the app rebuilds (cached logo path, last backup status, login lockouts,
// the re-login flag), so starting from an empty file is safe, while a SyntaxError from
// electron-store would stop every launch. The damaged file is kept as
// config.corrupt-<date>.json. The key store is not handled here: see keyManager.js.
// After the E2E block, which may change userData.
let quarantinedSettingsFile = null;
let settingsFileGuardError = null;
try {
  quarantinedSettingsFile = require('./storeFileGuard').quarantineIfCorrupt(
    path.join(app.getPath('userData'), 'config.json'),
  );
} catch (error) {
  settingsFileGuardError = error;
}

// One app per data directory: a second launch would open the same database alongside this one
// (migrations, fee catch-up and schedulers twice). It brings this window back and quits instead.
// After the E2E block, so each test run, with its own userData, has its own lock.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
}

// =================================================================================
// PRODUCTION CRASH LOGGER
// =================================================================================
if (app.isPackaged) {
  process.on('uncaughtException', (error) => {
    const logMessage = `[${new Date().toISOString()}] Uncaught Exception:\n${error.stack || error}\n`;
    // Place the log in the directory next to the executable
    const logPath = path.join(path.dirname(app.getPath('exe')), 'error-log.txt');
    try {
      fs.writeFileSync(logPath, logMessage, { encoding: 'utf-8' });
    } catch (e) {
      console.error('Failed to write crash log:', e);
    }
    // Ensure the app exits
    process.exit(1);
  });
}
// =================================================================================
const Store = require('electron-store');
const {
  log,
  warn: logWarn,
  error: logError,
  initializeLogFile,
  getLogFilePath,
} = require('./logger');
const { installNavigationGuard } = require('./navigationGuard');
const { isPolicyEnforced, RELAXED_PASSWORDS_ARGUMENT } = require('./passwordPolicy');
const db = require('../db/db');
const { refreshSettings } = require('./settingsManager');
const { requireRoles } = require('./authMiddleware');
const { arabicReason } = require('./utils/arabicMessages');
const sessionManager = require('./sessionManager');
const { installIpcGuard, holdProtectedChannelsUntil } = require('./ipcSecurity');
const { IMAGE_EXTENSIONS, isSafeRelativePath, findImageFile } = require('./imagePaths');
const { registerFinancialHandlers } = require('./handlers/financialHandlers');
const { recomputeAccountBalances } = require('./services/finance/accounts');
const { registerStudentFeeHandlers } = require('./handlers/studentFeeHandlers');
const { registerFinancialWordExportHandlers } = require('./services/financialWordExportService');
const { registerFinancialExportHandlers } = require('./services/financialExportService');
const { generateCashLedgerReport } = require('./services/cashLedgerExport');
const { generateInventoryLedger } = require('./services/inventoryLedgerExport');
const { registerStudentHandlers } = require('./handlers/studentHandlers');
const { registerTeacherHandlers } = require('./handlers/teacherHandlers');
const { registerClassHandlers } = require('./handlers/classHandlers');
const { registerGroupHandlers } = require('./handlers/groupHandlers');
const { registerUserHandlers } = require('./handlers/userHandlers');
const { registerAttendanceHandlers } = require('./handlers/attendanceHandlers');
const { registerAuthHandlers } = require('./handlers/authHandlers');
const { registerSettingsHandlers } = require('./handlers/settingsHandlers');
const { registerAgeGroupHandlers } = require('./handlers/ageGroupHandlers');
const { registerDashboardHandlers } = require('./handlers/dashboardHandlers');
const { registerSystemHandlers } = require('./handlers/systemHandlers');
const { registerUpdateHandlers } = require('./handlers/updateHandlers');
const { registerImportHandlers } = require('./handlers/importHandlers');
const { registerReceiptHandlers } = require('./handlers/receiptHandlers');
const { registerInventoryHandlers } = require('./handlers/inventoryHandlers');
const { generateDevExcelTemplate } = require('./exportManager');
const backupManager = require('./backupManager');
const { installCloseConfirmation, registerCloseHandlers } = require('./closeGuard');
const { initWhatsNew, registerWhatsNewHandlers } = require('./whatsNew');
const {
  startScheduler: startFeeChargeScheduler,
  stopScheduler: stopFeeChargeScheduler,
  onAppStartup: onFeeChargeStartup,
} = require('./feeChargeScheduler');

const store = new Store();

// In development, load environment variables and enable auto-reloading
if (!app.isPackaged) {
  require('dotenv').config();
  if (!isE2E) require('electron-reloader')(module);
  if (!isPolicyEnforced()) {
    logWarn('Development run with QBM_RELAXED_PASSWORDS=1: the password policy is not enforced.');
  }
}

// =================================================================================
// SECURITY: Install the centralized IPC authorization guard BEFORE any handler
// registration (including module-level ipcMain.on registrations below). Every
// channel is then authenticated from the main-process session registry only.
// =================================================================================
installIpcGuard(ipcMain);

// =================================================================================

/**
 * Creates and configures the main application window.
 * Implements security best practices including context isolation and disabled node integration.
 *
 * Security features:
 * - nodeIntegration: false - Prevents renderer from accessing Node.js APIs
 * - contextIsolation: true - Isolates preload scripts from renderer context
 * - Preload script for secure IPC communication
 *
 * @returns {BrowserWindow} The configured main window instance
 */
const createWindow = () => {
  const mainWindow = new BrowserWindow({
    width: 1200, // Default window width
    height: 800, // Default window height
    minWidth: 800, // Minimum usable width
    minHeight: 600, // Minimum usable height
    show: false, // Hide until ready to prevent flash
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), // Secure IPC bridge
      nodeIntegration: false, // CRITICAL: Security - no Node.js in renderer
      contextIsolation: true, // CRITICAL: Security - isolate contexts
      webviewTag: false, // CRITICAL: Security - disable webview tag
      devTools: !app.isPackaged, // No DevTools in the installed app (no menu opens them anyway)
      // A relaxed development run accepts any password; the window's check must agree (preload.js).
      additionalArguments: isPolicyEnforced() ? [] : [RELAXED_PASSWORDS_ARGUMENT],
    },
    icon: path.join(app.getAppPath(), app.isPackaged ? '../g247.png' : 'public/g247.png'),
  });

  // Asks before closing, so a click on ✕ by accident does not end the work. Not in E2E runs,
  // which close the app themselves.
  if (!isE2E) installCloseConfirmation(mainWindow, { dialog, logError });

  // A closed window must never leave a live session behind.
  const windowWebContentsId = mainWindow.webContents.id;
  mainWindow.on('closed', () => {
    sessionManager.revokeSession(windowWebContentsId);
  });

  installNavigationGuard(mainWindow.webContents, {
    shell,
    isPackaged: app.isPackaged,
    isE2E,
    log,
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show(); // Show the window after maximizing
  });
  // E2E runs load the built renderer (no Vite server, no DevTools window).
  if (!app.isPackaged && !isE2E) {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/renderer/index.html'));
  }
  return mainWindow;
};

// Settles in the page once its first frame has been drawn: the second animation frame only runs
// after the first one was.
const AFTER_FIRST_FRAME =
  'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))';

/**
 * Resolves once the window is on screen and has drawn its first frame. A fixed delay would be
 * too short on a slow PC and wasted on a fast one. Also resolves 2 s after the window was shown
 * without drawing (a window minimised at once gets no animation frames), and 10 s after it was
 * created if it is never shown ('ready-to-show' never came: a GPU problem, a window started
 * hidden): the start-up maintenance must always run, the protected channels wait for it.
 * @param {BrowserWindow} window
 * @returns {Promise<void>}
 */
const firstScreenDrawn = (window) =>
  new Promise((resolve) => {
    let timer;
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(done, 10000);
    window.once('show', () => {
      clearTimeout(timer);
      timer = setTimeout(done, 2000);
      window.webContents.executeJavaScript(AFTER_FIRST_FRAME).then(done, done);
    });
  });

/**
 * Starts the backup and fee charge schedulers with the saved settings and bills the charges
 * missed while the app was closed. Never rejects: a failure here must not stop the app.
 */
const runStartupMaintenance = async () => {
  try {
    log('Loading settings and starting automated schedulers...');
    const { internalGetSettingsHandler } = require('./handlers/settingsHandlers');
    const { settings } = await internalGetSettingsHandler();

    if (settings) {
      // Start backup scheduler
      backupManager.startScheduler(settings);

      // Start fee charge scheduler
      startFeeChargeScheduler(settings);
      // Run startup check for missing charges (handles offline app scenario)
      await onFeeChargeStartup(settings);
      log('Automated schedulers started successfully.');
    } else {
      log('No settings found, schedulers will start when settings are configured.');
    }
  } catch (error) {
    logError('Failed to start automated schedulers:', error);
    // Don't fail app startup for scheduler issues
  }
};

/**
 * Main application initialization logic.
 * This function is exported for testing purposes.
 */
const initializeApp = async () => {
  try {
    // Initialize log file as soon as app is ready
    initializeLogFile();
    log('═══════════════════════════════════════════════════════════════════════════');
    log('APPLICATION STARTED');
    log(`Time: ${new Date().toISOString()}`);
    log('═══════════════════════════════════════════════════════════════════════════');

    if (quarantinedSettingsFile) {
      logWarn(
        `The settings file config.json was damaged and was moved to ${quarantinedSettingsFile}; starting with empty settings.`,
      );
    }
    if (settingsFileGuardError) {
      logError('Could not check the settings file config.json:', settingsFileGuardError);
    }

    // Older versions signed a token at login with a secret kept in electron-store. Sessions
    // live in the main process (sessionManager); the old secret is removed.
    if (store.has('jwt_secret')) {
      store.delete('jwt_secret');
      log('Removed the stored JWT secret left by an older version.');
    }

    // =============================================================================
    // INITIALIZE DATABASE
    // =============================================================================
    // This is the new standard: initialize the DB as soon as the app is ready.
    // The key is managed internally, so no password is needed here.
    log('App is ready, initializing database...');
    const databaseExisted = fs.existsSync(db.getDatabasePath());
    await db.initializeDatabase();
    log('Database initialized successfully.');
    const whatsNewVersion = initWhatsNew({
      store,
      currentVersion: app.getVersion(),
      databaseExisted,
    });
    if (whatsNewVersion)
      log(`First launch of version ${whatsNewVersion}: its notes will be shown.`);
    // =============================================================================

    // =============================================================================
    // RECONCILE ACCOUNT BALANCES ON STARTUP
    // =============================================================================
    // Recompute every account's current_balance from its transactions once after
    // migrations. Idempotent and non-fatal: drift self-heals, startup never fails.
    try {
      const reconciliation = await recomputeAccountBalances();
      const corrected = reconciliation.accounts.filter(
        (a) => a.previous_balance !== a.new_balance,
      ).length;
      if (corrected > 0) {
        log(`Account balance reconciliation corrected ${corrected} account(s).`);
      }
    } catch (error) {
      logError('Error reconciling account balances on startup:', error);
    }
    // =============================================================================

    // =============================================================================
    // INITIALIZE DEFAULT AGE GROUPS
    // =============================================================================
    try {
      const existing = await db.getQuery('SELECT COUNT(*) as count FROM age_groups');
      if (existing && existing.count === 0) {
        log('Initializing default age groups...');
        // Same defaults as migration 048, without the teens group retired by migration 060.
        await db.runQuery(
          `INSERT OR IGNORE INTO age_groups (uuid, name, description, min_age, max_age, gender, gender_policy, is_active) VALUES
           ('children-6-11', 'الأطفال (6-11 سنة)', 'فئة الأطفال من 6 إلى 11 سنة', 6, 11, 'any', 'mixed', 1),
           ('men-18-plus', 'الرجال (18+ سنة)', 'فئة الرجال البالغين من 18 سنة فما فوق', 18, NULL, 'male_only', 'single_gender', 1),
           ('women-18-plus', 'النساء (18+ سنة)', 'فئة النساء البالغات من 18 سنة فما فوق', 18, NULL, 'female_only', 'single_gender', 1)`,
        );
        log('Default age groups initialized successfully.');
      }
    } catch (error) {
      logError('Error initializing default age groups:', error);
    }
    // =============================================================================

    Menu.setApplicationMenu(null);

    const mainWindow = createWindow();

    // The schedulers and the fee catch-up start once the window has drawn its first screen: the
    // catch-up keeps the main process busy (it bills every student), and the window is not
    // drawn while it is. Until it has finished, protected IPC channels wait for it, so no screen
    // reads charges half-way through; the login screen does not wait.
    holdProtectedChannelsUntil(firstScreenDrawn(mainWindow).then(runStartupMaintenance));

    // Register a custom protocol to safely serve images from the app's data directory.
    // This prevents exposing the entire filesystem to the renderer process.
    protocol.registerFileProtocol('safe-image', (request, callback) => {
      try {
        const rawUrl = request.url.replace('safe-image://', '');
        const decodedUrl = decodeURIComponent(rawUrl).replace(/\\/g, '/');

        // Reject traversal sequences, null bytes, and absolute paths (the
        // protocol may only serve relative files under userData or the bundled images).
        if (!isSafeRelativePath(decodedUrl)) {
          logError(`[safe-image] Traversal attempt blocked: ${decodedUrl}`);
          return callback({ error: -6 });
        }

        const ext = path.extname(decodedUrl).toLowerCase();
        if (!IMAGE_EXTENSIONS.includes(ext)) {
          logError(`[safe-image] Non-image file type rejected: ${ext}`);
          return callback({ error: -6 });
        }

        // userData first, then the images bundled with the app (public/ in development,
        // dist/renderer inside the packaged app).
        const found = findImageFile(decodedUrl);
        if (found) {
          return callback({ path: found });
        }

        logError(`[safe-image] File not found (checked userData, public): ${decodedUrl}`);
        return callback({ error: -6 }); // net::ERR_FILE_NOT_FOUND
      } catch (error) {
        logError('[safe-image] protocol handler error:', error);
        callback({ error: -2 }); // net::FAILED
      }
    });

    // Check if a re-login is required after an import/restore operation
    const forceRelogin = store.get('force-relogin-after-restart');
    if (forceRelogin) {
      log('Force re-login flag is set. Sending force-logout signal to renderer.');
      // Wait for the window to be ready to receive events before sending
      mainWindow.webContents.on('did-finish-load', () => {
        mainWindow.webContents.send('force-logout');
        store.delete('force-relogin-after-restart');
        log('Force re-login flag cleared.');
      });
    }

    // Register all IPC handlers
    ipcMain.handle('get-is-packaged', () => app.isPackaged);
    // SEC-04: computed at call time so the state is correct even after a DB
    // import (imported databases bring their own superadmin).
    ipcMain.handle('get-initial-credentials', async () => {
      try {
        const needsSetup = !(await db.hasSuperadmin());
        return needsSetup ? { needsSetup: true } : null;
      } catch (error) {
        logError('Failed to check superadmin setup state:', error);
        return null;
      }
    });
    ipcMain.handle('export:generate-dev-template', async () => {
      const { filePath } = await dialog.showSaveDialog({
        title: 'حفظ قالب Excel للتطوير',
        defaultPath: `quran-assoc-dev-template-${Date.now()}.xlsx`,
        filters: [{ name: 'ملفات Excel', extensions: ['xlsx'] }],
      });

      if (filePath) {
        try {
          await generateDevExcelTemplate(filePath);
          return { success: true, path: filePath };
        } catch (error) {
          logError('Failed to generate dev excel template:', error);
          return { success: false, message: error.message };
        }
      }
      return { success: false, cancelled: true, message: 'تم إلغاء الحفظ.' };
    });

    ipcMain.handle('dialog:openFile', async (_event, options) => {
      return await dialog.showOpenDialog(options);
    });

    registerFinancialHandlers();
    registerStudentFeeHandlers();
    registerFinancialWordExportHandlers();
    registerFinancialExportHandlers();

    // Cash ledger export
    ipcMain.handle(
      'financial-export:cash-ledger',
      requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(generateCashLedgerReport),
    );

    // Inventory ledger export
    ipcMain.handle(
      'financial-export:inventory-ledger',
      requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(generateInventoryLedger),
    );
    registerStudentHandlers();
    registerTeacherHandlers();
    registerClassHandlers();
    registerGroupHandlers();
    registerUserHandlers();
    registerAttendanceHandlers();
    registerAuthHandlers();
    registerSettingsHandlers(refreshSettings);
    registerAgeGroupHandlers();
    registerDashboardHandlers();
    registerSystemHandlers();
    registerUpdateHandlers();
    registerWhatsNewHandlers(ipcMain, store);
    registerCloseHandlers(ipcMain);
    registerImportHandlers();
    registerReceiptHandlers();
    registerInventoryHandlers();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  } catch (error) {
    logError('Fatal error during application startup:', error);
    // Without a window the app would otherwise just vanish; tell the user why.
    try {
      // With the place of the log: the reason may point to it, and support asks for it.
      const logFile = getLogFilePath();
      dialog.showErrorBox(
        'تعذّر تشغيل التطبيق',
        `حدث خطأ أثناء بدء التشغيل:\n\n${arabicReason(error)}` +
          (logFile ? `\n\nسجل البرنامج:\n${logFile}` : ''),
      );
    } catch (dialogError) {
      logError('Could not show the startup error dialog:', dialogError);
    }
    app.quit();
  }
};

// This is the main entry point for the application
if (isFirstInstance) {
  app.whenReady().then(initializeApp);
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Handle user logout: revoke the sender's session. The database stays open: the scheduled
// backups and fee charges keep running while the login screen shows (the key never depended on
// a user's password).
ipcMain.on('logout', (event) => {
  if (event && event.sender && typeof event.sender.id === 'number') {
    sessionManager.revokeSession(event.sender.id);
  }
  log('User logged out.');
});

// Gracefully close the database and stop schedulers when the app is about to quit
app.on('will-quit', async () => {
  if (!isFirstInstance) return; // a second launch opened nothing (and shares the log file)
  log('App is quitting, stopping schedulers and closing database.');
  try {
    // Stop automated schedulers
    backupManager.stopScheduler();
    stopFeeChargeScheduler();
    log('Schedulers stopped successfully.');
  } catch (error) {
    logError('Error stopping schedulers:', error);
  }

  sessionManager.revokeAllSessions();
  await db.closeDatabase();
});

// --- Attendance IPC Handlers ---

// --- Backup IPC Handlers ---

module.exports = {
  initializeApp,
  createWindow,
};
