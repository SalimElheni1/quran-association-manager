/**
 * @fileoverview Unified financial transaction IPC handlers
 * @author Salim Elhani
 * @version 2.0.0
 */

const { ipcMain, BrowserWindow } = require('electron');
const db = require('../../db/db');
const { error: logError } = require('../logger');
const { requireRoles } = require('../authMiddleware');
const { getUserIdForEvent } = require('../sessionManager');
const { deletedFilter, softDeleteRow, restoreRow } = require('../softDelete');
const { searchCondition } = require('../utils/searchKey');
const { translateTransaction, translateArray } = require('../utils/translations');
const {
  INCOME_KINDS,
  INCOME_TYPE_SQL,
  withStoredKinds,
} = require('../services/finance/incomeTypes');
const {
  FEE_REFUND_CATEGORY,
  addTransaction,
  updateTransaction,
  voidTransaction,
} = require('../services/finance/transactions');

// ============================================
// HELPER FUNCTIONS
// ============================================

// ============================================
// TRANSACTION HANDLERS
// ============================================

/**
 * What the list can be filtered by: its categories, each with the income types it goes with.
 * Every row of the list has its own among them.
 */
async function getTransactionKinds({ type, showVoided }) {
  const stored = await db.allQuery(
    `SELECT DISTINCT t.category, CASE WHEN t.type = 'INCOME' THEN ${INCOME_TYPE_SQL} END as income_type
     FROM transactions t
     WHERE t.type = ? AND t.voided_at IS ${showVoided ? 'NOT NULL' : 'NULL'}
     ORDER BY t.category, income_type`,
    [type],
  );
  if (type === 'INCOME') return withStoredKinds(INCOME_KINDS, stored);

  const categories = await handleGetCategories(null, type);
  // The student fees tab writes the refunds under a category of its own.
  const names = [...categories.map(({ name }) => name), FEE_REFUND_CATEGORY];
  return withStoredKinds(
    names.map((category) => ({ category, incomeTypes: [] })),
    stored,
  );
}

async function handleGetTransactions(event, filters) {
  try {
    // Check if transactions table exists
    const tableCheck = await db.getQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'",
    );

    if (!tableCheck) {
      // Table doesn't exist yet, return empty array
      return [];
    }

    const { type, category, incomeType, startDate, endDate, accountId, searchTerm } = filters || {};

    let sql = `
      SELECT t.*, a.name as account_name, u.username as created_by,
             CASE WHEN t.type = 'INCOME' THEN ${INCOME_TYPE_SQL} END as income_type
      FROM transactions t
      LEFT JOIN accounts a ON t.account_id = a.id
      LEFT JOIN users u ON t.created_by_user_id = u.id
      WHERE ${filters && filters.showVoided ? 't.voided_at IS NOT NULL' : 't.voided_at IS NULL'}
    `;
    const params = [];

    if (type) {
      sql += ' AND t.type = ?';
      params.push(type);
    }
    if (category) {
      sql += ' AND t.category = ?';
      params.push(category);
    }
    if (incomeType) {
      sql += ` AND t.type = 'INCOME' AND ${INCOME_TYPE_SQL} = ?`;
      params.push(incomeType);
    }
    // Each bound applies on its own: «from» alone or «until» alone is a valid filter.
    if (startDate) {
      sql += ' AND t.transaction_date >= ?';
      params.push(startDate);
    }
    if (endDate) {
      sql += ' AND t.transaction_date <= ?';
      params.push(endDate);
    }
    if (accountId) {
      sql += ' AND t.account_id = ?';
      params.push(accountId);
    }
    if (searchTerm) {
      const search = searchCondition(
        ['t.description', 't.related_person_name', 't.voucher_number', 't.matricule'],
        searchTerm,
      );
      sql += ` AND ${search.sql}`;
      params.push(...search.params);
    }

    // Check if pagination is requested
    const hasPagination = filters?.page !== undefined || filters?.limit !== undefined;

    if (hasPagination) {
      // Get total count for pagination
      const countSql = `SELECT COUNT(*) as total FROM (${sql}) as filtered_transactions`;
      const countResult = await db.getQuery(countSql, params);
      const totalCount = countResult?.total || 0;

      sql += ' ORDER BY t.transaction_date DESC, t.id DESC';

      // Apply pagination
      const page = parseInt(filters?.page) || 1;
      const limit = parseInt(filters?.limit) || 25;
      const offset = (page - 1) * limit;

      sql += ' LIMIT ? OFFSET ?';
      params.push(limit, offset);

      const transactions = await db.allQuery(sql, params);

      return {
        transactions: translateArray(transactions, translateTransaction),
        total: totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit),
        kinds: type ? await getTransactionKinds({ type, showVoided: filters.showVoided }) : [],
      };
    } else {
      // Return direct array for backwards compatibility
      sql += ' ORDER BY t.transaction_date DESC, t.id DESC';
      const result = await db.allQuery(sql, params);
      return translateArray(result, translateTransaction);
    }
  } catch (error) {
    logError('Error in handleGetTransactions:', error);
    // An empty list would read as «no transactions»: let the screen show the failure.
    throw new Error('تعذر تحميل العمليات المالية.');
  }
}

async function handleGetEarliestTransactionDate() {
  try {
    const tableCheck = await db.getQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'",
    );
    if (!tableCheck) {
      return { date: null };
    }
    const result = await db.getQuery(
      'SELECT MIN(transaction_date) as date FROM transactions WHERE voided_at IS NULL',
    );
    return { date: result?.date || null };
  } catch (error) {
    logError('Error in handleGetEarliestTransactionDate:', error);
    return { date: null };
  }
}

async function handleAddTransaction(event, transaction) {
  try {
    const id = await addTransaction(transaction, getUserIdForEvent(event));
    const newTransaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [id]);

    // Notify all renderer processes about data change
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    return translateTransaction(newTransaction);
  } catch (error) {
    if (!error.userFacing) logError('Error in handleAddTransaction:', error);
    throw new Error(error.message || 'فشل في إضافة العملية المالية');
  }
}

async function handleUpdateTransaction(event, id, transaction) {
  try {
    await updateTransaction(id, transaction);

    const updatedTransaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [id]);

    // Notify all renderer processes about data change
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    return translateTransaction(updatedTransaction);
  } catch (error) {
    if (!error.userFacing) logError('Error in handleUpdateTransaction:', error);
    throw new Error(error.message || 'فشل في تحديث العملية المالية');
  }
}

async function handleDeleteTransaction(event, transactionId) {
  try {
    const userId = getUserIdForEvent(event);
    const { voidedFeePayment, stock } = await voidTransaction(transactionId, userId);
    // Voiding a fee payment has already told the windows.
    if (voidedFeePayment) return { id: transactionId };

    // Notify all renderer processes about data change
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    // The screen says what an in-kind donation took out of the inventory with it.
    return stock ? { id: transactionId, stock } : { id: transactionId };
  } catch (error) {
    logError('Error in handleDeleteTransaction:', error);
    if (error.userFacing) throw new Error(error.message);
    throw new Error('فشل في إلغاء العملية المالية');
  }
}

// ============================================
// REPORT HANDLERS
// ============================================

async function handleGetFinancialSummary(_event, period) {
  try {
    const tableCheck = await db.getQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'",
    );

    if (!tableCheck) {
      return {
        totalIncome: 0,
        totalExpenses: 0,
        balance: 0,
        transactionCount: 0,
        incomeByCategory: [],
        expensesByCategory: [],
        recentTransactions: [],
      };
    }

    const { startDate, endDate } = period;

    // Get income grouped by receipt_type only (regular transactions)
    // Exclude legacy categories and student fee related transactions.
    // An empty receipt type counts as none (as in the reports): a cash donation is then «تبرع».
    const incomeSql = `
      SELECT
        CASE
          WHEN NULLIF(receipt_type, '') IS NOT NULL AND receipt_type != 'رسوم الطلاب' AND receipt_type != 'fee_payment' THEN receipt_type
          WHEN category = 'التبرعات النقدية' THEN 'تبرع'
          ELSE category
        END as category,
        SUM(amount) as total,
        COUNT(*) as count
      FROM transactions
      WHERE transaction_date BETWEEN ? AND ?
        AND type = 'INCOME' AND voided_at IS NULL
        AND category NOT IN ('معلوم الترسيم', 'معلوم شهري', 'رسوم الطلاب')
        AND (receipt_type IS NULL OR (receipt_type != 'رسوم الطلاب' AND receipt_type != 'fee_payment'))
      GROUP BY
        CASE
          WHEN NULLIF(receipt_type, '') IS NOT NULL AND receipt_type != 'رسوم الطلاب' AND receipt_type != 'fee_payment' THEN receipt_type
          WHEN category = 'التبرعات النقدية' THEN 'تبرع'
          ELSE category
        END
    `;

    // Get student fees as separate income category
    const studentFeesSql = `
      SELECT
        'رسوم الطلاب' as category,
        SUM(sp.amount) as total,
        COUNT(*) as count
      FROM student_payments sp
      -- Compare dates, not date-times: '2026-10-31 14:00:00' is after '2026-10-31' as text,
      -- which dropped payments made on a period's last day.
      WHERE date(sp.payment_date) BETWEEN ? AND ?
        AND sp.amount > 0 AND sp.voided_at IS NULL
    `;

    // Get expenses grouped by category
    const expenseSql = `
      SELECT
        category,
        SUM(amount) as total,
        COUNT(*) as count
      FROM transactions
      WHERE transaction_date BETWEEN ? AND ? AND type = 'EXPENSE' AND voided_at IS NULL
      GROUP BY category
    `;

    const incomeCategories = await db.allQuery(incomeSql, [startDate, endDate]);
    const studentFeesCategory = await db.getQuery(studentFeesSql, [startDate, endDate]);
    const expenses = await db.allQuery(expenseSql, [startDate, endDate]);

    // Combine income categories
    const income = [...incomeCategories];
    if (studentFeesCategory && studentFeesCategory.total > 0) {
      income.push(studentFeesCategory);
    }

    const totalIncome = income.reduce((sum, r) => sum + r.total, 0);
    const totalExpenses = expenses.reduce((sum, r) => sum + r.total, 0);
    const transactionCount =
      income.reduce((sum, r) => sum + r.count, 0) + expenses.reduce((sum, r) => sum + r.count, 0);

    const recentTransactions = await db.allQuery(
      `SELECT * FROM transactions
       WHERE transaction_date BETWEEN ? AND ? AND voided_at IS NULL
       ORDER BY transaction_date DESC, id DESC
       LIMIT 10`,
      [startDate, endDate],
    );

    return {
      totalIncome,
      totalExpenses,
      balance: totalIncome - totalExpenses,
      transactionCount,
      incomeByCategory: income,
      expensesByCategory: expenses,
      recentTransactions: translateArray(recentTransactions, translateTransaction),
    };
  } catch (error) {
    logError('Error in handleGetFinancialSummary:', error);
    // Zero totals would read as a period without money: let the screen show the failure.
    throw new Error('تعذر تحميل الملخص المالي.');
  }
}

// ============================================
// ACCOUNT HANDLERS
// ============================================

async function handleGetAccounts() {
  try {
    const tableCheck = await db.getQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='accounts'",
    );
    if (!tableCheck) return [];
    return await db.allQuery('SELECT * FROM accounts WHERE is_active = 1 ORDER BY name');
  } catch (error) {
    logError('Error in handleGetAccounts:', error);
    return [];
  }
}

async function handleAddAccount(event, account) {
  try {
    const { name, type, account_number, initial_balance } = account;

    const sql = `
      INSERT INTO accounts (name, type, account_number, initial_balance, current_balance)
      VALUES (?, ?, ?, ?, ?)
    `;

    const result = await db.runQuery(sql, [
      name,
      type,
      account_number || null,
      initial_balance || 0,
      initial_balance || 0,
    ]);

    return await db.getQuery('SELECT * FROM accounts WHERE id = ?', [result.id]);
  } catch (error) {
    logError('Error in handleAddAccount:', error);
    throw new Error('فشل في إضافة الحساب');
  }
}

// ============================================
// CATEGORY HANDLERS
// ============================================

async function handleGetCategories(event, type) {
  try {
    let sql = 'SELECT * FROM categories WHERE is_active = 1';
    const params = [];

    if (type) {
      sql += ' AND type = ?';
      params.push(type);
    }

    sql += ' ORDER BY name';
    return await db.allQuery(sql, params);
  } catch (error) {
    logError('Error in handleGetCategories:', error);
    return [];
  }
}

async function handleGetInKindCategories(event, filters) {
  try {
    const tableCheck = await db.getQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='in_kind_categories'",
    );
    if (!tableCheck) return [];
    return await db.allQuery(
      `SELECT * FROM in_kind_categories WHERE is_active = 1 AND ${deletedFilter(filters)}
       ORDER BY is_system, name`,
    );
  } catch (error) {
    logError('Error in handleGetInKindCategories:', error);
    return [];
  }
}

async function handleAddInKindCategory(event, name) {
  try {
    const result = await db.runQuery(
      'INSERT INTO in_kind_categories (name, is_system, is_active) VALUES (?, 0, 1)',
      [name],
    );
    return await db.getQuery('SELECT * FROM in_kind_categories WHERE id = ?', [result.id]);
  } catch (error) {
    logError('Error in handleAddInKindCategory:', error);
    // Names stay taken by deleted categories; point to the restore instead.
    const deleted = await db
      .getQuery('SELECT id FROM in_kind_categories WHERE name = ? AND deleted_at IS NOT NULL', [
        name,
      ])
      .catch(() => null);
    if (deleted) {
      throw new Error('توجد فئة محذوفة بهذا الاسم. يمكنك استعادتها من قائمة المحذوفات.');
    }
    throw new Error('فشل في إضافة الفئة');
  }
}

async function handleUpdateInKindCategory(event, id, name) {
  try {
    const category = await db.getQuery('SELECT * FROM in_kind_categories WHERE id = ?', [id]);
    if (category.is_system) {
      throw new Error('لا يمكن تعديل الفئات الافتراضية');
    }
    await db.runQuery('UPDATE in_kind_categories SET name = ? WHERE id = ?', [name, id]);
    return await db.getQuery('SELECT * FROM in_kind_categories WHERE id = ?', [id]);
  } catch (error) {
    logError('Error in handleUpdateInKindCategory:', error);
    throw new Error(error.message || 'فشل في تحديث الفئة');
  }
}

async function handleDeleteInKindCategory(event, id) {
  try {
    const category = await db.getQuery('SELECT * FROM in_kind_categories WHERE id = ?', [id]);
    if (category.is_system) {
      throw new Error('لا يمكن حذف الفئات الافتراضية');
    }
    // Soft delete: donations recorded under it keep their category.
    await softDeleteRow('in_kind_categories', id, getUserIdForEvent(event));
    return { id };
  } catch (error) {
    logError('Error in handleDeleteInKindCategory:', error);
    throw new Error(error.message || 'فشل في حذف الفئة');
  }
}

async function handleRestoreInKindCategory(event, id) {
  try {
    await restoreRow('in_kind_categories', id);
    return { id };
  } catch (error) {
    logError('Error in handleRestoreInKindCategory:', error);
    throw new Error('فشل في استعادة الفئة');
  }
}

// ============================================
// EXPORT HANDLERS
// ============================================

const { dialog } = require('electron');
const fs = require('fs').promises;

async function handleExportFinancialReportPDF(event, data) {
  try {
    const { period, summary } = data;
    const { filePath } = await dialog.showSaveDialog({
      title: 'حفظ التقرير المالي',
      defaultPath: `financial-report-${period.startDate}-${period.endDate}.txt`,
      filters: [{ name: 'Text Files', extensions: ['txt'] }],
    });

    if (!filePath) return { cancelled: true };

    // Enhanced text report
    let content = '='.repeat(60) + '\n';
    content += 'التقرير المالي\n';
    content += '='.repeat(60) + '\n\n';
    content += `الفترة: ${period.startDate} إلى ${period.endDate}\n\n`;
    content += '-'.repeat(60) + '\n';
    content += 'الملخص المالي\n';
    content += '-'.repeat(60) + '\n';
    content += `إجمالي المداخيل: ${summary.totalIncome?.toFixed(2) || 0} د.ت\n`;
    content += `إجمالي المصاريف: ${summary.totalExpenses?.toFixed(2) || 0} د.ت\n`;
    content += `الرصيد الصافي: ${((summary.totalIncome || 0) - (summary.totalExpenses || 0)).toFixed(2)} د.ت\n\n`;

    if (summary.incomeByCategory?.length > 0) {
      content += '-'.repeat(60) + '\n';
      content += 'المداخيل حسب الفئة\n';
      content += '-'.repeat(60) + '\n';
      summary.incomeByCategory.forEach((item) => {
        content += `${item.category}: ${item.total.toFixed(2)} د.ت\n`;
      });
      content += '\n';
    }

    if (summary.expensesByCategory?.length > 0) {
      content += '-'.repeat(60) + '\n';
      content += 'المصاريف حسب الفئة\n';
      content += '-'.repeat(60) + '\n';
      summary.expensesByCategory.forEach((item) => {
        content += `${item.category}: ${item.total.toFixed(2)} د.ت\n`;
      });
    }

    await fs.writeFile(filePath, content, 'utf8');
    return { success: true, filePath };
  } catch (error) {
    logError('Error exporting PDF:', error);
    throw new Error('فشل في تصدير التقرير');
  }
}

async function handleExportFinancialReportExcel(event, data) {
  try {
    const ExcelJS = require('exceljs');
    const { period, summary } = data;

    const { filePath } = await dialog.showSaveDialog({
      title: 'حفظ التقرير المالي',
      defaultPath: `financial-report-${period.startDate}-${period.endDate}.xlsx`,
      filters: [{ name: 'Excel Files', extensions: ['xlsx'] }],
    });

    if (!filePath) return { cancelled: true };

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('التقرير المالي');

    // Header
    worksheet.addRow(['التقرير المالي']);
    worksheet.addRow([`الفترة: ${period.startDate} - ${period.endDate}`]);
    worksheet.addRow([]);

    // Summary
    worksheet.addRow(['الملخص المالي']);
    worksheet.addRow(['إجمالي المداخيل', summary.totalIncome?.toFixed(2) || 0]);
    worksheet.addRow(['إجمالي المصاريف', summary.totalExpenses?.toFixed(2) || 0]);
    worksheet.addRow([
      'الرصيد الصافي',
      ((summary.totalIncome || 0) - (summary.totalExpenses || 0)).toFixed(2),
    ]);
    worksheet.addRow([]);

    // Income by category
    if (summary.incomeByCategory?.length > 0) {
      worksheet.addRow(['المداخيل حسب الفئة']);
      worksheet.addRow(['الفئة', 'المبلغ']);
      summary.incomeByCategory.forEach((item) => {
        worksheet.addRow([item.category, item.total]);
      });
      worksheet.addRow([]);
    }

    // Expenses by category
    if (summary.expensesByCategory?.length > 0) {
      worksheet.addRow(['المصاريف حسب الفئة']);
      worksheet.addRow(['الفئة', 'المبلغ']);
      summary.expensesByCategory.forEach((item) => {
        worksheet.addRow([item.category, item.total]);
      });
    }

    await workbook.xlsx.writeFile(filePath);
    return { success: true, filePath };
  } catch (error) {
    logError('Error exporting Excel:', error);
    throw new Error('فشل في تصدير التقرير');
  }
}

// ============================================
// REGISTER HANDLERS
// ============================================

function registerFinancialHandlers() {
  // New unified transaction handlers
  ipcMain.handle(
    'transactions:get',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(handleGetTransactions),
  );
  ipcMain.handle(
    'transactions:add',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(handleAddTransaction),
  );
  ipcMain.handle(
    'transactions:update',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(handleUpdateTransaction),
  );
  ipcMain.handle(
    'transactions:delete',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(handleDeleteTransaction),
  );
  ipcMain.handle(
    'transactions:get-earliest-date',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      handleGetEarliestTransactionDate,
    ),
  );

  // Reports
  ipcMain.handle(
    'financial:get-summary',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(handleGetFinancialSummary),
  );
  ipcMain.handle(
    'financial:export-pdf',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(handleExportFinancialReportPDF),
  );
  ipcMain.handle(
    'financial:export-excel',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      handleExportFinancialReportExcel,
    ),
  );

  // Accounts
  ipcMain.handle(
    'accounts:get',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(handleGetAccounts),
  );
  ipcMain.handle('accounts:add', requireRoles(['Superadmin', 'Administrator'])(handleAddAccount));

  // Categories
  ipcMain.handle('categories:get', handleGetCategories);
  ipcMain.handle('in-kind-categories:get', handleGetInKindCategories);
  ipcMain.handle(
    'in-kind-categories:add',
    requireRoles(['Superadmin', 'Administrator'])(handleAddInKindCategory),
  );
  ipcMain.handle(
    'in-kind-categories:update',
    requireRoles(['Superadmin', 'Administrator'])(handleUpdateInKindCategory),
  );
  ipcMain.handle(
    'in-kind-categories:delete',
    requireRoles(['Superadmin', 'Administrator'])(handleDeleteInKindCategory),
  );
  ipcMain.handle(
    'in-kind-categories:restore',
    requireRoles(['Superadmin', 'Administrator'])(handleRestoreInKindCategory),
  );
}

module.exports = {
  registerFinancialHandlers,
  handleGetTransactions,
  handleGetEarliestTransactionDate,
  handleAddTransaction,
  handleUpdateTransaction,
  handleDeleteTransaction,
  handleGetFinancialSummary,
  handleGetAccounts,
  handleAddAccount,
  handleGetCategories,
  handleGetInKindCategories,
  handleAddInKindCategory,
  handleUpdateInKindCategory,
  handleDeleteInKindCategory,
  handleRestoreInKindCategory,
  handleExportFinancialReportPDF,
  handleExportFinancialReportExcel,
};
