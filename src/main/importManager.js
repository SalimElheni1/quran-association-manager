/**
 * @fileoverview Imports an Excel file sheet by sheet (excelImport/ holds one module per sheet)
 * and gives access to restoring a backup (backupRestore/).
 */

const { log, error: logError, warn: logWarn } = require('./logger');
const { CHANNEL_ROLES } = require('./ipcSecurity');
const { validateDatabaseFile } = require('./backupRestore/backupPackage');
const { replaceDatabase } = require('./backupRestore/replaceDatabase');
const { excel } = require('./utils/excelLibrary');
const { arabicReason } = require('./utils/arabicMessages');
const { processAttendanceRow } = require('./excelImport/attendanceRow');
const { getColumnIndex, findWorksheetTolerant } = require('./excelImport/cells');
const { processClassRow } = require('./excelImport/classRow');
const { processGroupRow } = require('./excelImport/groupRow');
const { processInventoryRow } = require('./excelImport/inventoryRow');
const { processStudentFeesRow } = require('./excelImport/studentFeesRow');
const { processStudentRow } = require('./excelImport/studentRow');
const { processTeacherRow } = require('./excelImport/teacherRow');
const { processTransactionRow } = require('./excelImport/transactionRow');
const { processUserRow } = require('./excelImport/userRow');

const REQUIRED_COLUMNS = {
  الطلاب: ['الاسم واللقب'],
  المعلمون: ['الاسم واللقب'],
  المستخدمون: ['اسم المستخدم', 'الاسم الأول', 'اللقب', 'الدور', 'نوع التوظيف'],
  الفصول: ['اسم الفصل', 'معرف المعلم'],
  'العمليات المالية': ['النوع', 'الفئة', 'المبلغ', 'التاريخ', 'طريقة الدفع'],
  'رسوم الطلاب': ['رقم التعريفي', 'المبلغ', 'تاريخ الدفع', 'طريقة الدفع'],
  الحضور: ['الرقم التعريفي للطالب', 'اسم الفصل', 'التاريخ', 'الحالة'],
  المجموعات: ['اسم المجموعة', 'الفئة'],
  المخزون: ['اسم العنصر', 'الفئة', 'الكمية', 'قيمة الوحدة'],
};

// The channel that writes what each sheet imports. Importing a sheet needs the roles of that
// channel (CHANNEL_ROLES), so the import is never a way around them: a FinanceManager may import
// fee payments but not users, students or classes.
const SHEET_WRITE_CHANNELS = {
  الطلاب: 'students:add',
  المعلمون: 'teachers:add',
  المعلمين: 'teachers:add',
  المستخدمون: 'users:add',
  المستخدمين: 'users:add',
  الفصول: 'classes:add',
  'العمليات المالية': 'transactions:add',
  'رسوم الطلاب': 'student-fees:recordPayment',
  الحضور: 'attendance:save',
  المجموعات: 'groups:add',
  المخزون: 'inventory:add',
};

/**
 * The sheets in `sheetNames` that a user holding `roles` may not import (unknown sheets
 * included).
 * @param {string[]} roles
 * @param {string[]} sheetNames
 * @returns {string[]}
 */
function refusedImportSheets(roles, sheetNames) {
  const userRoles = Array.isArray(roles) ? roles : [];
  return sheetNames.filter((sheet) => {
    const channel = Object.hasOwn(SHEET_WRITE_CHANNELS, sheet) ? SHEET_WRITE_CHANNELS[sheet] : null;
    const allowed = channel ? CHANNEL_ROLES[channel] : null;
    return !allowed || !allowed.some((role) => userRoles.includes(role));
  });
}

/**
 * Imports the selected sheets of an Excel file, row by row.
 * @param {string} filePath
 * @param {string[]} selectedSheets
 * @param {{userId?: number|null}} [context] - who imports: passed to each row processor
 */
async function importExcelData(filePath, selectedSheets, context = {}) {
  log(`Starting import with path: ${filePath} and sheets: ${JSON.stringify(selectedSheets)}`);
  const workbook = new (excel().Workbook)();
  await workbook.xlsx.readFile(filePath);
  const results = { successCount: 0, errorCount: 0, errors: [], newUsers: [] };

  const allSheetProcessors = {
    الطلاب: processStudentRow,
    المعلمون: processTeacherRow,
    المعلمين: processTeacherRow, // Added for pluralization
    المستخدمون: processUserRow,
    المستخدمين: processUserRow, // Added for pluralization
    الفصول: processClassRow,
    'العمليات المالية': processTransactionRow,
    'رسوم الطلاب': processStudentFeesRow,
    الحضور: processAttendanceRow,
    المجموعات: processGroupRow,
    المخزون: processInventoryRow,
  };

  if (!Array.isArray(selectedSheets) || selectedSheets.length === 0) {
    throw new Error('لم يتم تحديد أي ورقة للاستيراد.');
  }
  const sheetsToProcess = selectedSheets;
  log(`Sheets to process: ${JSON.stringify(sheetsToProcess)}`);

  for (const sheetName of sheetsToProcess) {
    const processor = allSheetProcessors[sheetName];
    if (!processor) {
      logWarn(`No processor found for sheet: ${sheetName}`);
      continue;
    }

    // Try tolerant lookup for worksheet name (accept small variations in Arabic naming)
    let worksheet = findWorksheetTolerant(workbook, sheetName);
    if (!worksheet) {
      if (selectedSheets && selectedSheets.includes(sheetName)) {
        const available = workbook.worksheets.map((w) => w.name).join(', ');
        results.errors.push(
          `ورقة "${sheetName}" المحددة للاستيراد غير موجودة في ملف Excel. الأوراق الموجودة: ${available}`,
        );
        results.errorCount++;
      }
      continue;
    }

    log(`Processing sheet: ${sheetName}`);
    const headerRow = worksheet.getRow(2);
    if (!headerRow.hasValues) {
      results.errors.push(`ورقة "${sheetName}" لا تحتوي على صف الرأس المطلوب.`);
      results.errorCount++;
      continue;
    }

    const required = REQUIRED_COLUMNS[sheetName] || REQUIRED_COLUMNS[sheetName.slice(0, -1)] || [];
    const missingColumns = required.filter((colName) => getColumnIndex(headerRow, colName) === -1);

    if (missingColumns.length > 0) {
      results.errors.push(
        `ورقة "${sheetName}" ينقصها الأعمدة المطلوبة: ${missingColumns.join(', ')}`,
      );
      results.errorCount += worksheet.rowCount - 2; // Approximate error count
      continue; // Skip processing this sheet
    }

    let processedRows = 0;
    log(`Found ${worksheet.rowCount - 2} rows to process in sheet: ${sheetName}`);
    for (let i = 3; i <= worksheet.rowCount; i++) {
      const row = worksheet.getRow(i);
      if (!row.hasValues) continue;
      processedRows++;
      try {
        const result = await processor(row, headerRow, context);
        if (result.success) {
          results.successCount++;
          if (result.newUser) results.newUsers.push(result.newUser);
        } else {
          results.errorCount++;
          results.errors.push(`[${sheetName}] السطر ${i}: ${result.message}`);
        }
      } catch (e) {
        results.errorCount++;
        results.errors.push(`[${sheetName}] السطر ${i}: ${arabicReason(e)}`);
        logError(`Error processing row ${i} in sheet ${sheetName}:`, e);
      }
    }

    if (processedRows === 0) {
      results.errors.push(
        `[${sheetName}]: لم يتم استيراد أي بيانات. يرجى التحقق من البيانات في الورقة.`,
      );
    }
  }

  log(`Import finished with results: ${JSON.stringify(results)}`);
  return results;
}

module.exports = {
  validateDatabaseFile,
  replaceDatabase,
  importExcelData,
  refusedImportSheets,
  SHEET_WRITE_CHANNELS,
};
