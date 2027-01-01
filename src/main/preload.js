/**
 * @fileoverview Preload script for secure IPC communication between main and renderer processes.
 * This script runs in a sandboxed environment and exposes a controlled API to the renderer process
 * using Electron's contextBridge for security.
 *
 * @author Salim Elhani
 * @version 1.0.2-beta
 */

const { contextBridge, ipcRenderer: electronIpc } = require('electron');

// What Electron puts, in English, before the message of a handler that failed. The window shows
// these messages, so only the handler's own (Arabic) text is passed on.
const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']*': (?:\w*Error: )?/;

const ipcRenderer = {
  invoke: (channel, ...args) =>
    electronIpc.invoke(channel, ...args).catch((error) => {
      throw new Error(String(error?.message ?? error).replace(IPC_ERROR_PREFIX, ''));
    }),
  send: (channel, ...args) => electronIpc.send(channel, ...args),
  on: (channel, listener) => electronIpc.on(channel, listener),
  removeListener: (channel, listener) => electronIpc.removeListener(channel, listener),
};

/**
 * Exposes a secure API to the renderer process through contextBridge.
 * This API provides controlled access to main process functionality without
 * exposing the entire Node.js environment to the renderer.
 *
 * All methods return Promises and use IPC channels for communication.
 * The API is organized by feature namespaces for better maintainability.
 */
contextBridge.exposeInMainWorld('electronAPI', {
  /**
   * True in a development run started with QBM_RELAXED_PASSWORDS=1, where the main process
   * accepts any non-empty password (src/main/passwordPolicy.js). Always false in the installed app.
   * @type {boolean}
   */
  relaxedPasswords: process.argv.includes('--qbm-relaxed-passwords'),

  // ========================================================================
  // GENERAL APPLICATION APIs
  // ========================================================================

  /**
   * Checks if the application is running in packaged mode (production).
   * @returns {Promise<boolean>} True if packaged, false if in development
   */
  isPackaged: () => ipcRenderer.invoke('get-is-packaged'),

  /**
   * Gets the current application version.
   * @returns {Promise<string>} The application version string
   */
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),

  /**
   * Checks the GitHub releases for a newer version (installed app only).
   * @returns {Promise<Object>} { success, available, currentVersion, version, downloaded } or { success: false, message }
   */
  checkForUpdate: () => ipcRenderer.invoke('update:check'),

  /**
   * Downloads the available update; progress arrives through onUpdateProgress.
   * @returns {Promise<Object>} { success } or { success: false, message }
   */
  downloadUpdate: () => ipcRenderer.invoke('update:download'),

  /**
   * Quits the app and runs the downloaded update's installer.
   * @returns {Promise<Object>} { success } or { success: false, message }
   */
  installUpdate: () => ipcRenderer.invoke('update:install'),

  /**
   * Whether this is the first launch of a new version, whose notes («ما الجديد») are due.
   * @returns {Promise<{show: boolean, version: string|null}>}
   */
  getWhatsNew: () => ipcRenderer.invoke('app:whats-new'),

  /**
   * The notes of the new version were shown: they are not shown again.
   * @returns {Promise<{success: boolean}>}
   */
  markWhatsNewSeen: () => ipcRenderer.invoke('app:whats-new-seen'),

  /**
   * Listens for the main process asking whether to close the app (✕, Alt+F4).
   * Returns an unsubscribe function.
   */
  onCloseRequested: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = () => callback();
    ipcRenderer.on('app:confirm-close', handler);
    return () => ipcRenderer.removeListener('app:confirm-close', handler);
  },

  /**
   * Answers the close question: 'shown' (it is on screen), 'confirm' or 'cancel'.
   * @returns {Promise<{success: boolean}>}
   */
  respondToClose: (answer) => ipcRenderer.invoke('app:close-response', answer),

  /**
   * Listens for download progress ({ percent }). Returns an unsubscribe function.
   */
  onUpdateProgress: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('update:progress', handler);
    return () => ipcRenderer.removeListener('update:progress', handler);
  },

  // ========================================================================
  // AUTHENTICATION APIs
  // ========================================================================

  /**
   * Authenticates a user with username and password.
   * @param {Object} credentials - The login credentials
   * @param {string} credentials.username - The username
   * @param {string} credentials.password - The password
   * @returns {Promise<Object>} Authentication result with token and user info
   */
  login: (credentials) => ipcRenderer.invoke('auth:login', credentials),

  /**
   * Logs out the current user (ends the main-process session; the database stays open).
   * This is a one-way message (send, not invoke).
   */
  logout: () => ipcRenderer.send('logout'),

  /**
   * Retrieves the current user's profile information.
   * @returns {Promise<Object>} User profile object or error response
   */
  getProfile: () =>
    ipcRenderer.invoke('auth:getProfile').then((res) => {
      // Return profile object or pass through error shape
      if (res && res.success) return res.profile;
      return res;
    }),

  /**
   * Updates the current user's profile information.
   * @param {Object} data - Profile update data
   * @returns {Promise<Object>} Update result
   */
  updateProfile: (data) => ipcRenderer.invoke('auth:updateProfile', data),

  /**
   * Updates the current user's password.
   * @param {Object} data - Password update data
   * @param {string} data.currentPassword - Current password for verification
   * @param {string} data.newPassword - New password
   * @returns {Promise<Object>} Update result
   */
  updatePassword: (data) => ipcRenderer.invoke('auth:updatePassword', data),

  // ========================================================================
  // STUDENT MANAGEMENT APIs
  // ========================================================================

  /**
   * Retrieves students with optional filtering.
   * @param {Object} [filters] - Optional filters for student search
   * @param {string} [filters.search] - Search term for name or matricule
   * @param {string} [filters.status] - Student status filter
   * @param {number} [filters.branchId] - Branch ID filter
   * @returns {Promise<Array>} Array of student objects
   */
  getStudents: (filters) => ipcRenderer.invoke('students:get', filters),

  /**
   * Retrieves a specific student by ID.
   * @param {number} id - The student ID
   * @returns {Promise<Object|null>} Student object or null if not found
   */
  getStudentById: (id) => ipcRenderer.invoke('students:getById', id),

  /**
   * Adds a new student to the database.
   * @param {Object} studentData - Student information
   * @param {string} studentData.name - Student's full name
   * @param {string} [studentData.email] - Student's email address
   * @param {string} [studentData.contact_info] - Contact information
   * @param {string} [studentData.parent_name] - Parent/guardian name
   * @param {string} [studentData.memorization_level] - Current memorization level
   * @returns {Promise<Object>} Creation result with new student ID
   */
  addStudent: (studentData) => ipcRenderer.invoke('students:add', studentData),

  /**
   * Updates an existing student's information.
   * @param {number} id - The student ID to update
   * @param {Object} studentData - Updated student information
   * @returns {Promise<Object>} Update result
   */
  updateStudent: (id, studentData) => ipcRenderer.invoke('students:update', id, studentData),

  /**
   * Deletes a student from the database.
   * @param {number} id - The student ID to delete
   * @returns {Promise<Object>} Deletion result
   */
  deleteStudent: (id) => ipcRenderer.invoke('students:delete', id),
  restoreStudent: (id) => ipcRenderer.invoke('students:restore', id),

  /**
   * Retrieves all surahs in the Quran.
   * @returns {Promise<Array>} Array of surah objects
   */
  getSurahs: () => ipcRenderer.invoke('surahs:get'),

  /**
   * Retrieves all hizbs in the Quran.
   * @returns {Promise<Array>} Array of hizb objects
   */
  getHizbs: () => ipcRenderer.invoke('hizbs:get'),

  /**
   * Gets students matching a specific age group (for class enrollment).
   * @param {number} ageGroupId - The age group ID
   * @returns {Promise<Object>} Object with ageGroup details and matching students
   */
  getStudentsByAgeGroup: (ageGroupId) => ipcRenderer.invoke('students:getByAgeGroup', ageGroupId),

  // Teachers API
  getTeachers: (filters) => ipcRenderer.invoke('teachers:get', filters),
  getTeacherById: (id) => ipcRenderer.invoke('teachers:getById', id),
  addTeacher: (teacherData) => ipcRenderer.invoke('teachers:add', teacherData),
  updateTeacher: (id, teacherData) => ipcRenderer.invoke('teachers:update', id, teacherData),
  deleteTeacher: (id) => ipcRenderer.invoke('teachers:delete', id),
  restoreTeacher: (id) => ipcRenderer.invoke('teachers:restore', id),

  // Classes API
  getClasses: (filters) => ipcRenderer.invoke('classes:get', filters),
  getClassesForStudent: (criteria) => ipcRenderer.invoke('classes:getForStudent', criteria),
  addClass: (classData) => ipcRenderer.invoke('classes:add', classData),
  updateClass: (id, classData) => ipcRenderer.invoke('classes:update', id, classData),
  deleteClass: (id) => ipcRenderer.invoke('classes:delete', id),
  restoreClass: (id) => ipcRenderer.invoke('classes:restore', id),
  getClassById: (id) => ipcRenderer.invoke('classes:getById', id),
  getEnrollmentData: (data) => ipcRenderer.invoke('classes:getEnrollmentData', data),
  updateEnrollments: (classId, studentIds) =>
    ipcRenderer.invoke('classes:updateEnrollments', { classId, studentIds }),

  // Groups API
  getGroups: (filters) => ipcRenderer.invoke('groups:get', filters),
  addGroup: (groupData) => ipcRenderer.invoke('groups:add', groupData),
  updateGroup: (id, groupData) => ipcRenderer.invoke('groups:update', id, groupData),
  deleteGroup: (id) => ipcRenderer.invoke('groups:delete', id),
  restoreGroup: (id) => ipcRenderer.invoke('groups:restore', id),
  getGroupStudents: (groupId) => ipcRenderer.invoke('groups:getGroupStudents', groupId),
  addStudentToGroup: (studentId, groupId) =>
    ipcRenderer.invoke('groups:addStudentToGroup', { studentId, groupId }),
  removeStudentFromGroup: (studentId, groupId) =>
    ipcRenderer.invoke('groups:removeStudentFromGroup', { studentId, groupId }),
  getStudentGroups: (studentId) => ipcRenderer.invoke('groups:getStudentGroups', studentId),
  getAssignmentData: (groupId) => ipcRenderer.invoke('groups:getAssignmentData', groupId),
  updateGroupStudents: (data) => ipcRenderer.invoke('groups:updateGroupStudents', data),
  getEligibleGroupsForClass: (classId) =>
    ipcRenderer.invoke('groups:getEligibleGroupsForClass', classId),
  getEligibleStudentsForGroup: (groupCategory) =>
    ipcRenderer.invoke('groups:getEligibleStudentsForGroup', groupCategory),

  // Settings API
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (settingsData) => ipcRenderer.invoke('settings:update', settingsData),
  uploadLogo: () => ipcRenderer.invoke('settings:uploadLogo'),
  getLogo: () => ipcRenderer.invoke('settings:getLogo'),
  runManualFeeChargeCheck: (force) => ipcRenderer.invoke('fee-charges:runManualCheck', force),

  // Age Groups API
  getAgeGroups: () => ipcRenderer.invoke('ageGroups:get'),
  createAgeGroup: (ageGroupData) => ipcRenderer.invoke('ageGroups:create', ageGroupData),
  updateAgeGroup: (id, ageGroupData) => ipcRenderer.invoke('ageGroups:update', id, ageGroupData),
  deleteAgeGroup: (id) => ipcRenderer.invoke('ageGroups:delete', id),
  matchStudentToAgeGroups: (studentAge, studentGender) =>
    ipcRenderer.invoke('ageGroups:matchStudent', studentAge, studentGender),
  validateStudentForClass: (studentAge, studentGender, classAgeGroupId) =>
    ipcRenderer.invoke(
      'ageGroups:validateStudentForClass',
      studentAge,
      studentGender,
      classAgeGroupId,
    ),

  // Dialog API
  openDirectoryDialog: () => ipcRenderer.invoke('dialog:openDirectory'),
  openFileDialog: (options) => ipcRenderer.invoke('dialog:openFile', options),

  // Backup API
  runBackup: (settings) => ipcRenderer.invoke('backup:run', settings),
  getBackupStatus: () => ipcRenderer.invoke('backup:getStatus'),
  getBackupReminderStatus: () => ipcRenderer.invoke('backup:get-reminder-status'),
  importDatabase: (data) => ipcRenderer.invoke('db:import', data),
  // The transfer key is not part of getSettings(): a Superadmin reveals or changes it with
  // their password ({ password } / { password, key, confirmKey }).
  revealTransferKey: (data) => ipcRenderer.invoke('backup:reveal-transfer-key', data),
  setTransferKey: (data) => ipcRenderer.invoke('backup:set-transfer-key', data),

  // User Management API (for Superadmin)
  getUsers: (filters) => ipcRenderer.invoke('users:get', filters),
  addUser: (userData) => ipcRenderer.invoke('users:add', userData),
  getUserById: (id) => ipcRenderer.invoke('users:getById', id),
  updateUser: (id, userData) => ipcRenderer.invoke('users:update', { id, userData }),
  deleteUser: (id) => ipcRenderer.invoke('users:delete', id),
  restoreUser: (id) => ipcRenderer.invoke('users:restore', id),
  // Onboarding helpers
  updateUserGuide: (id, guideData) =>
    // Use lightweight handler that only updates onboarding fields to avoid validation errors
    ipcRenderer.invoke('users:updateGuide', { id, guideData }),

  // Dashboard API
  getDashboardStats: () => ipcRenderer.invoke('get-dashboard-stats'),
  getTodaysClasses: () => ipcRenderer.invoke('get-todays-classes'),

  // Attendance API
  getClassesForDay: (date) => ipcRenderer.invoke('attendance:getClassesForDay', date),
  getStudentsForClass: (classId) => ipcRenderer.invoke('attendance:getStudentsForClass', classId),
  getAttendanceForDate: (classId, date) =>
    ipcRenderer.invoke('attendance:getForDate', { classId, date }),
  saveAttendance: (data) => ipcRenderer.invoke('attendance:save', data),
  getAttendanceSummaryForClass: (classId) =>
    ipcRenderer.invoke('db:get-attendance-summary-for-class', classId),

  // Inventory API
  getInventoryItems: (filters) => ipcRenderer.invoke('inventory:get', filters),
  checkInventoryItemUniqueness: (data) => ipcRenderer.invoke('inventory:check-uniqueness', data),
  addInventoryItem: (item) => ipcRenderer.invoke('inventory:add', item),
  addInKindDonation: (donation) => ipcRenderer.invoke('inventory:add-in-kind', donation),
  updateInventoryItem: (item) => ipcRenderer.invoke('inventory:update', item),
  deleteInventoryItem: (id) => ipcRenderer.invoke('inventory:delete', id),
  restoreInventoryItem: (id) => ipcRenderer.invoke('inventory:restore', id),

  // New Unified Financial API
  getTransactions: (filters) => ipcRenderer.invoke('transactions:get', filters),
  addTransaction: (transaction) => ipcRenderer.invoke('transactions:add', transaction),
  updateTransaction: (id, transaction) =>
    ipcRenderer.invoke('transactions:update', id, transaction),
  deleteTransaction: (id) => ipcRenderer.invoke('transactions:delete', id),
  getEarliestTransactionDate: () => ipcRenderer.invoke('transactions:get-earliest-date'),
  getFinancialSummary: (period) => ipcRenderer.invoke('financial:get-summary', period),
  exportFinancialReportPDF: (data) => ipcRenderer.invoke('financial:export-pdf', data),
  exportFinancialReportExcel: (data) => ipcRenderer.invoke('financial:export-excel', data),
  getAccounts: () => ipcRenderer.invoke('accounts:get'),
  addAccount: (account) => ipcRenderer.invoke('accounts:add', account),
  getCategories: (type) => ipcRenderer.invoke('categories:get', type),
  getInKindCategories: (filters) => ipcRenderer.invoke('in-kind-categories:get', filters),
  addInKindCategory: (name) => ipcRenderer.invoke('in-kind-categories:add', name),
  updateInKindCategory: (id, name) => ipcRenderer.invoke('in-kind-categories:update', id, name),
  deleteInKindCategory: (id) => ipcRenderer.invoke('in-kind-categories:delete', id),
  restoreInKindCategory: (id) => ipcRenderer.invoke('in-kind-categories:restore', id),

  // Student Fees API
  studentFeesGetStatus: (studentId, academicYear) =>
    ipcRenderer.invoke('student-fees:getStatus', studentId, academicYear),
  studentFeesGetAcademicYear: () => ipcRenderer.invoke('student-fees:getAcademicYear'),
  studentFeesGetBalanceSummary: (studentId, academicYear) =>
    ipcRenderer.invoke('student-fees:getBalanceSummary', studentId, academicYear),
  studentFeesGetFeeGroup: (studentId) => ipcRenderer.invoke('student-fees:getFeeGroup', studentId),
  studentFeesSetFeeGroup: (studentId, ageGroupId) =>
    ipcRenderer.invoke('student-fees:setFeeGroup', { studentId, ageGroupId }),
  studentFeesGetAll: (academicYear) => ipcRenderer.invoke('student-fees:getAll', academicYear),
  studentFeesRecordPayment: (paymentDetails) =>
    ipcRenderer.invoke('student-fees:recordPayment', paymentDetails),
  studentFeesDeletePayment: (paymentId) =>
    ipcRenderer.invoke('student-fees:deletePayment', { paymentId }),
  studentFeesRefundPayment: (paymentId) =>
    ipcRenderer.invoke('student-fees:refundPayment', { paymentId }),
  studentFeesGetPaymentHistory: (studentId, academicYear) =>
    ipcRenderer.invoke('student-fees:getPaymentHistory', { studentId, academicYear }),
  studentFeesGetClassesWithSpecialFees: (studentId) =>
    ipcRenderer.invoke('student-fees:getClassesWithSpecialFees', studentId),
  studentFeesGenerateAllCharges: (academicYear, force) =>
    ipcRenderer.invoke('student-fees:generateAllCharges', academicYear, force),
  studentFeesGenerateAnnualCharges: (academicYear) =>
    ipcRenderer.invoke('student-fees:generateAnnualCharges', academicYear),
  studentFeesGenerateMonthlyCharges: (data) =>
    ipcRenderer.invoke('student-fees:generateMonthlyCharges', data),
  studentFeesRefreshStudentCharges: (data) =>
    ipcRenderer.invoke('student-fees:refreshStudentCharges', data),
  studentFeesRefreshAllStudentCharges: (data) =>
    ipcRenderer.invoke('student-fees:refreshAllStudentCharges', data),
  studentFeesResetCharges: () => ipcRenderer.invoke('student-fees:resetCharges'),

  // Exports API
  generateExport: (options) => ipcRenderer.invoke('export:generate', options),

  // Financial Export API
  exportCashLedger: (period) => ipcRenderer.invoke('financial-export:cash-ledger', period),
  exportInventoryLedger: () => ipcRenderer.invoke('financial-export:inventory-ledger'),
  exportInventoryRegister: (period) =>
    ipcRenderer.invoke('financial-export:inventory-register', period),
  exportFinancialSummary: (period) =>
    ipcRenderer.invoke('financial-export:financial-summary', period),
  exportFinancialReportWord: (data) => ipcRenderer.invoke('financial-export:word-report', data),

  // Imports API
  generateImportTemplate: (options) => ipcRenderer.invoke('generate-import-template', options),
  generateDevTemplate: () => ipcRenderer.invoke('export:generate-dev-template'),

  // Single-step Excel Import API
  importExcel: (filePath, selectedSheets) =>
    ipcRenderer.invoke('import:excel', filePath, selectedSheets),
  getImportSheets: () => ipcRenderer.invoke('import:get-sheets'),
  getSheetInfo: (sheetName) => ipcRenderer.invoke('import:get-sheet-info', sheetName),

  // Receipt Books API
  getReceiptBooks: (filters) => ipcRenderer.invoke('receipt-books:get', filters),
  getActiveReceiptBook: (receiptType) =>
    ipcRenderer.invoke('receipt-books:get-active', receiptType),
  addReceiptBook: (book) => ipcRenderer.invoke('receipt-books:add', book),
  updateReceiptBook: (book) => ipcRenderer.invoke('receipt-books:update', book),
  deleteReceiptBook: (id) => ipcRenderer.invoke('receipt-books:delete', id),
  restoreReceiptBook: (id) => ipcRenderer.invoke('receipt-books:restore', id),
  getNextReceiptNumber: (receiptType) =>
    ipcRenderer.invoke('receipt-books:get-next-number', receiptType),

  // Listener for events from main process
  onForceLogout: (callback) => {
    const handler = (event, ...args) => callback(event, ...args);
    ipcRenderer.on('force-logout', handler);
    return () => {
      ipcRenderer.removeListener('force-logout', handler);
    };
  },
  /**
   * Register a listener for import completion events from the main process.
   * The callback will receive a single argument: the payload sent by main ({ sheets, results }).
   * Returns an unsubscribe function to remove the listener.
   *
   * Usage:
   * const unsubscribe = window.electronAPI.onImportCompleted((payload) => { ... });
   * unsubscribe();
   */
  onImportCompleted: (callback) => {
    if (!callback || typeof callback !== 'function') {
      return () => {};
    }
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('import:completed', handler);
    return () => ipcRenderer.removeListener('import:completed', handler);
  },
  getInitialCredentials: () => ipcRenderer.invoke('get-initial-credentials'),
  setupSuperadmin: (credentials) => ipcRenderer.invoke('auth:setup-superadmin', credentials),

  // ========================================================================
  // TESTING & DEBUGGING APIs
  // ========================================================================

  /**
   * Gets recent logs for debugging/testing purposes
   * @param {number} lines - Number of recent lines to retrieve (default: 100)
   * @returns {Promise<Object>} {success: boolean, logs: string[]}
   */
  getRecentLogs: (lines = 100) => ipcRenderer.invoke('logs:get-recent', { lines }),

  /**
   * Gets filtered logs containing a specific keyword
   * @param {string} keyword - Filter keyword (e.g., 'ChargeRegen', 'Enrollment', 'ERROR')
   * @param {number} lines - Number of recent lines to retrieve (default: 100)
   * @returns {Promise<Object>} {success: boolean, logs: string[]}
   */
  getFilteredLogs: (keyword, lines = 100) =>
    ipcRenderer.invoke('logs:get-filtered', { keyword, lines }),

  /**
   * Clears the application log file
   * @returns {Promise<Object>} {success: boolean, message: string}
   */
  clearLogs: () => ipcRenderer.invoke('logs:clear'),

  /**
   * Gets the path to the log file
   * @returns {Promise<Object>} {success: boolean, path: string}
   */
  getLogFilePath: () => ipcRenderer.invoke('logs:get-file-path'),

  /**
   * Relaunches the application
   */
  relaunchApp: () => ipcRenderer.invoke('app:relaunch'),
});
