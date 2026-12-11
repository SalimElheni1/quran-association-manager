/**
 * @fileoverview Unified financial transaction IPC handlers
 * @author Salim Elhani
 * @version 2.0.0
 */

const { ipcMain, BrowserWindow } = require('electron');
const db = require('../../db/db');
const { transactionValidationSchema } = require('../validationSchemas');
const { error: logError } = require('../logger');
const { invalidDataError } = require('../utils/handlerData');
const { requireRoles } = require('../authMiddleware');
const { getUserIdForEvent } = require('../sessionManager');
const { deletedFilter, softDeleteRow, restoreRow } = require('../softDelete');
const { translateTransaction, translateArray } = require('../utils/translations');
const { roundCurrency } = require('../utils');
const { toLocalISODateTime } = require('../utils/dates');

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Generates matricule for transaction
 */
async function generateMatricule(type, transactionDate) {
  const year = new Date(transactionDate).getFullYear();
  const prefix = type === 'INCOME' ? 'I' : 'E';

  const lastTransaction = await db.getQuery(
    `SELECT matricule FROM transactions
     WHERE type = ? AND matricule LIKE ?
     ORDER BY id DESC LIMIT 1`,
    [type, `${prefix}-${year}-%`],
  );

  let sequence = 1;
  if (lastTransaction?.matricule) {
    const parts = lastTransaction.matricule.split('-');
    const lastSeq = parseInt(parts[parts.length - 1], 10);
    sequence = isNaN(lastSeq) ? 1 : lastSeq + 1;
  }

  return `${prefix}-${year}-${sequence.toString().padStart(3, '0')}`;
}

/**
 * Updates account balance after transaction
 */
async function updateAccountBalance(accountId, transactionType, amount) {
  const adjustment = transactionType === 'INCOME' ? amount : -amount;
  await db.runQuery('UPDATE accounts SET current_balance = current_balance + ? WHERE id = ?', [
    adjustment,
    accountId,
  ]);
}

/**
 * Recomputes every account's current_balance from its initial_balance and its
 * transactions (INCOME adds, EXPENSE subtracts). Idempotent: it overwrites the
 * stored balance rather than summing on top of it, so running it repeatedly
 * always converges to the same value. Use this to repair historical drift.
 * @returns {Promise<{reconciled: boolean, accounts: Array<{id: number, name: string, previous_balance: number, new_balance: number}>}>}
 */
async function recomputeAccountBalances() {
  return db.withTransaction(async () => {
    const accounts = await db.allQuery(
      'SELECT id, name, initial_balance, current_balance FROM accounts',
    );
    // Voided transactions no longer count toward any balance.
    const transactions = await db.allQuery(
      'SELECT account_id, type, amount FROM transactions WHERE voided_at IS NULL',
    );

    const totals = new Map();
    for (const txn of transactions) {
      const sign = txn.type === 'INCOME' ? 1 : -1;
      totals.set(txn.account_id, (totals.get(txn.account_id) || 0) + sign * txn.amount);
    }

    const results = [];
    for (const account of accounts) {
      const newBalance = roundCurrency(
        (account.initial_balance || 0) + (totals.get(account.id) || 0),
      );
      await db.runQuery('UPDATE accounts SET current_balance = ? WHERE id = ?', [
        newBalance,
        account.id,
      ]);
      results.push({
        id: account.id,
        name: account.name,
        previous_balance: account.current_balance,
        new_balance: newBalance,
      });
    }

    return { reconciled: true, accounts: results };
  });
}

/**
 * Validates 500 TND cash limit rule
 */
function validate500TndRule(amount, paymentMethod) {
  if (amount > 500 && paymentMethod === 'CASH') {
    throw new Error('المبالغ التي تتجاوز 500 دينار يجب أن تكون عبر شيك أو تحويل بنكي');
  }
}

const IN_KIND_CATEGORY = 'التبرعات العينية';

const isInKind = (transaction) => transaction?.category === IN_KIND_CATEGORY;

/**
 * An in-kind donation is goods, not money paid: it has no payment method, so neither the cash
 * limit nor the second signature applies to it (whatever method an older form still sends).
 * @param {object} transaction - transactions:add / transactions:update payload
 * @returns {object}
 */
function withoutPaymentIfInKind(transaction) {
  if (!isInKind(transaction)) return transaction;
  return { ...transaction, payment_method: null, check_number: null };
}

/** Amounts over 500 TND paid by cheque or transfer need a second signature. */
const requiresDualSignature = (transaction) =>
  !isInKind(transaction) && transaction.amount > 500 ? 1 : 0;

const IN_KIND_LOCKED_MESSAGE =
  'التبرع العيني مرتبط بصنف في الجرد: لا يمكن تعديل الصنف أو الكمية أو القيمة أو المبلغ أو الفئة من المداخيل. يُعدَّل الصنف من تبويب «الجرد».';

// The item an in-kind donation brought in, as its description stores it (JSON).
const IN_KIND_ITEM_FIELDS = [
  'item_name',
  'category',
  'quantity',
  'unit_value',
  'total_value',
  'condition',
];

/**
 * The item details stored as JSON in an in-kind donation's description, or null when the
 * description is plain text.
 * @param {string|null} description
 * @returns {object|null}
 */
function parseInKindDetails(description) {
  try {
    const details = JSON.parse(description);
    return details && typeof details === 'object' && !Array.isArray(details) ? details : null;
  } catch {
    return null;
  }
}

/**
 * Whether an edit changes what an in-kind donation shares with its inventory item (the item,
 * its quantity, value and the donation's amount) or makes a transaction in-kind or not. The
 * item is added with the donation and nothing links them afterwards, so the two would no
 * longer match.
 * @param {object} oldTransaction - the stored transactions row
 * @param {object} newTransaction - the validated edit
 * @returns {boolean}
 */
function changesInKindItem(oldTransaction, newTransaction) {
  if (!isInKind(oldTransaction) && !isInKind(newTransaction)) return false;
  if (!isInKind(oldTransaction) || !isInKind(newTransaction)) return true;
  if (
    newTransaction.type !== oldTransaction.type ||
    roundCurrency(newTransaction.amount) !== roundCurrency(oldTransaction.amount)
  ) {
    return true;
  }
  const before = parseInKindDetails(oldTransaction.description);
  if (!before) return false; // a plain-text description holds no item details
  const after = parseInKindDetails(newTransaction.description);
  if (!after) return true;
  const text = (value) => (value === null || value === undefined ? '' : String(value).trim());
  return IN_KIND_ITEM_FIELDS.some((field) => text(before[field]) !== text(after[field]));
}

// ============================================
// TRANSACTION HANDLERS
// ============================================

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

    const { type, category, startDate, endDate, accountId, searchTerm } = filters || {};

    let sql = `
      SELECT t.*, a.name as account_name, u.username as created_by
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
    if (startDate && endDate) {
      sql += ' AND t.transaction_date BETWEEN ? AND ?';
      params.push(startDate, endDate);
    }
    if (accountId) {
      sql += ' AND t.account_id = ?';
      params.push(accountId);
    }
    if (searchTerm) {
      sql +=
        ' AND (t.description LIKE ? OR t.related_person_name LIKE ? OR t.voucher_number LIKE ?)';
      params.push(`%${searchTerm}%`, `%${searchTerm}%`, `%${searchTerm}%`);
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
      };
    } else {
      // Return direct array for backwards compatibility
      sql += ' ORDER BY t.transaction_date DESC, t.id DESC';
      const result = await db.allQuery(sql, params);
      return translateArray(result, translateTransaction);
    }
  } catch (error) {
    logError('Error in handleGetTransactions:', error);
    return [];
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

const DUPLICATE_VOUCHER_MESSAGE = 'رقم الوصل موجود مسبقاً. الرجاء استخدام رقم آخر';

/**
 * better-sqlite3 reports extended result codes (SQLITE_CONSTRAINT_UNIQUE), so match the prefix.
 * @param {Error} error
 * @returns {boolean}
 */
function isDuplicateVoucherError(error) {
  return (
    typeof error.code === 'string' &&
    error.code.startsWith('SQLITE_CONSTRAINT') &&
    error.message.includes('voucher_number')
  );
}

async function handleAddTransaction(event, transaction) {
  try {
    const result = await db.withTransaction(async () => {
      const input = withoutPaymentIfInKind(transaction);
      // Validate 500 TND rule
      validate500TndRule(input.amount, input.payment_method);

      // Validate data
      const validatedData = await transactionValidationSchema.validateAsync(input, {
        abortEarly: false,
        stripUnknown: false,
      });

      // Generate matricule
      const matricule = await generateMatricule(validatedData.type, validatedData.transaction_date);

      // For in-kind donations, if voucher_number conflicts, make it unique by prefixing
      if (validatedData.category === 'التبرعات العينية' && validatedData.voucher_number) {
        const existing = await db.getQuery(
          'SELECT id FROM transactions WHERE voucher_number = ? AND voided_at IS NULL',
          [validatedData.voucher_number],
        );
        if (existing) {
          validatedData.voucher_number = `INK-${validatedData.voucher_number}-${Date.now()}`;
        }
      }

      // Insert transaction
      const sql = `
      INSERT INTO transactions (
        matricule, type, category, amount, transaction_date, description,
        payment_method, check_number, voucher_number, account_id,
        related_person_name, related_entity_type, related_entity_id,
        requires_dual_signature, created_by_user_id, receipt_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

      const insertResult = await db.runQuery(sql, [
        matricule,
        validatedData.type,
        validatedData.category,
        validatedData.amount,
        new Date(validatedData.transaction_date).toISOString().split('T')[0],
        validatedData.description,
        validatedData.payment_method || null,
        validatedData.check_number || null,
        validatedData.voucher_number || null,
        validatedData.account_id,
        validatedData.related_person_name || null,
        validatedData.related_entity_type || null,
        validatedData.related_entity_id || null,
        requiresDualSignature(validatedData),
        getUserIdForEvent(event),
        validatedData.receipt_type || null,
      ]);

      // Update account balance
      await updateAccountBalance(
        validatedData.account_id,
        validatedData.type,
        validatedData.amount,
      );

      return insertResult;
    });

    const newTransaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [
      result.id,
    ]);

    // Notify all renderer processes about data change
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    return translateTransaction(newTransaction);
  } catch (error) {
    if (error.isJoi) {
      throw invalidDataError(error);
    }
    if (isDuplicateVoucherError(error)) {
      throw new Error(DUPLICATE_VOUCHER_MESSAGE);
    }
    logError('Error in handleAddTransaction:', error);
    throw new Error(error.message || 'فشل في إضافة العملية المالية');
  }
}

async function handleUpdateTransaction(event, id, transaction) {
  try {
    await db.withTransaction(async () => {
      const input = withoutPaymentIfInKind(transaction);
      // Validate 500 TND rule
      validate500TndRule(input.amount, input.payment_method);

      // Get old transaction to reverse balance
      const oldTransaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [id]);
      if (!oldTransaction) {
        throw new Error('العملية المالية غير موجودة');
      }
      if (oldTransaction.voided_at) {
        throw new Error('لا يمكن تعديل عملية ملغاة.');
      }

      // Validate data
      const validatedData = await transactionValidationSchema.validateAsync(input, {
        abortEarly: false,
        stripUnknown: false,
      });

      // An in-kind donation keeps what it shares with the item added to the inventory with it.
      if (changesInKindItem(oldTransaction, validatedData)) {
        throw new Error(IN_KIND_LOCKED_MESSAGE);
      }

      // A fee payment (or its refund) keeps its money fields in step with the student's
      // charges; only its other details may be edited here.
      const { payment, isFeeRefund } = await findFeeLink(oldTransaction);
      if (payment || isFeeRefund) {
        const newDate = new Date(validatedData.transaction_date).toISOString().split('T')[0];
        const moneyChanged =
          validatedData.type !== oldTransaction.type ||
          validatedData.category !== oldTransaction.category ||
          roundCurrency(validatedData.amount) !== roundCurrency(oldTransaction.amount) ||
          Number(validatedData.account_id) !== Number(oldTransaction.account_id) ||
          newDate !== String(oldTransaction.transaction_date).slice(0, 10);
        if (moneyChanged) throw new Error(FEE_LINKED_MESSAGE);
      }

      // Reverse old balance
      await updateAccountBalance(
        oldTransaction.account_id,
        oldTransaction.type,
        -oldTransaction.amount,
      );

      // Update transaction
      const sql = `
      UPDATE transactions SET
        type = ?, category = ?, amount = ?, transaction_date = ?, description = ?,
        payment_method = ?, check_number = ?, voucher_number = ?, account_id = ?,
        related_person_name = ?, related_entity_type = ?, related_entity_id = ?,
        requires_dual_signature = ?, receipt_type = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `;

      await db.runQuery(sql, [
        validatedData.type,
        validatedData.category,
        validatedData.amount,
        new Date(validatedData.transaction_date).toISOString().split('T')[0],
        validatedData.description,
        validatedData.payment_method || null,
        validatedData.check_number || null,
        validatedData.voucher_number || null,
        validatedData.account_id,
        validatedData.related_person_name || null,
        validatedData.related_entity_type || null,
        validatedData.related_entity_id || null,
        requiresDualSignature(validatedData),
        validatedData.receipt_type || null,
        id,
      ]);

      // Apply new balance using the validated (new) type, so an INCOME→EXPENSE
      // (or account change) edit reverses and re-applies with the correct sign.
      await updateAccountBalance(
        validatedData.account_id,
        validatedData.type,
        validatedData.amount,
      );
    });

    const updatedTransaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [id]);

    // Notify all renderer processes about data change
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    return translateTransaction(updatedTransaction);
  } catch (error) {
    if (error.isJoi) {
      throw invalidDataError(error);
    }
    if (isDuplicateVoucherError(error)) {
      throw new Error(DUPLICATE_VOUCHER_MESSAGE);
    }
    logError('Error in handleUpdateTransaction:', error);
    throw new Error(error.message || 'فشل في تحديث العملية المالية');
  }
}

const FEE_LINKED_MESSAGE =
  'هذه العملية مرتبطة برسوم الطلاب. عدّل المبلغ أو احذف الدفعة من تبويب رسوم الطلاب.';

/**
 * Finds the student fee record a transaction belongs to: the student_payments row of a fee
 * payment, or the refund of one (an 'استرجاع رسوم' EXPENSE). Changing either transaction on
 * its own would leave the student's charges, and the fee totals built from student_payments,
 * out of step with the account balance.
 * @param {object} transaction - transactions row
 * @returns {Promise<{payment: object|null, isFeeRefund: boolean}>}
 */
async function findFeeLink(transaction) {
  const payment = await db.getQuery(
    'SELECT id FROM student_payments WHERE transaction_id = ? AND voided_at IS NULL',
    [transaction.id],
  );
  const isFeeRefund =
    transaction.type === 'EXPENSE' &&
    transaction.category === 'استرجاع رسوم' &&
    transaction.receipt_type === 'fee_payment';
  return { payment: payment || null, isFeeRefund };
}

const ALREADY_VOIDED_MESSAGE = 'هذه العملية ملغاة بالفعل.';

/**
 * Voids a transaction ("delete" in the UI): the row stays in history marked voided, its amount
 * is taken back out of the account balance and it no longer counts in totals or reports.
 */
async function handleDeleteTransaction(event, transactionId) {
  try {
    const userId = getUserIdForEvent(event);
    const existing = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [transactionId]);
    if (existing && existing.voided_at) {
      throw Object.assign(new Error(ALREADY_VOIDED_MESSAGE), { userFacing: true });
    }
    if (existing) {
      const { payment, isFeeRefund } = await findFeeLink(existing);
      if (isFeeRefund) {
        throw Object.assign(new Error(FEE_LINKED_MESSAGE), { userFacing: true });
      }
      if (payment) {
        // Void it the way the student fees tab does: charges, credit, balance and the
        // transaction are all reversed together.
        const { deleteStudentPayment } = require('./studentFeeHandlers');
        try {
          await deleteStudentPayment(payment.id, userId);
        } catch (feeError) {
          throw Object.assign(new Error(feeError.message), { userFacing: true });
        }
        return { id: transactionId };
      }
    }

    await db.withTransaction(async () => {
      const transaction = await db.getQuery('SELECT * FROM transactions WHERE id = ?', [
        transactionId,
      ]);
      if (!transaction) {
        throw new Error('العملية المالية غير موجودة');
      }

      // Reverse balance
      await updateAccountBalance(transaction.account_id, transaction.type, -transaction.amount);

      await db.runQuery('UPDATE transactions SET voided_at = ?, voided_by = ? WHERE id = ?', [
        toLocalISODateTime(),
        userId,
        transactionId,
      ]);
      return transaction;
    });

    // Notify all renderer processes about data change
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    return { id: transactionId };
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
    // Exclude legacy categories and student fee related transactions
    const incomeSql = `
      SELECT
        CASE
          WHEN receipt_type IS NOT NULL AND receipt_type != 'رسوم الطلاب' AND receipt_type != 'fee_payment' THEN receipt_type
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
          WHEN receipt_type IS NOT NULL AND receipt_type != 'رسوم الطلاب' AND receipt_type != 'fee_payment' THEN receipt_type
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
  recomputeAccountBalances,
  validate500TndRule,
};
