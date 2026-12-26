/**
 * @fileoverview Imports one row of the sheet «العمليات المالية».
 */

const { withTransaction, allQuery, getQuery } = require('../../db/db');
const { getColumnIndex, getCellValueByHeader, CASH_ACCOUNT_ID, isBlank } = require('./cells');
const { CASH_INCOME_TYPES, STORED_INCOME_CATEGORIES } = require('../services/finance/incomeTypes');

const IN_KIND_DONATIONS = 'التبرعات العينية';

// «نوع الوصل» is its name in the files made with the template of 1.4.3 and older.
const INCOME_TYPE_HEADERS = ['نوع المدخول', 'نوع الوصل'];

// What a corrected row leaves as it is when its cell is blank.
const EDITABLE_FIELDS = [
  'description',
  'check_number',
  'voucher_number',
  'related_person_name',
  'related_entity_type',
  'related_entity_id',
  'receipt_type',
  'donor_cin',
];

/**
 * A row of the «العمليات المالية» sheet, recorded the way the income and expense screens record
 * a transaction (financialHandlers.addTransaction): same validation, cash limit, account and
 * numbering, by the importing user. Dates and amounts are read the way people type them, and
 * the optional columns may be missing.
 * @param {object} row - ExcelJS row
 * @param {object} headerRow - ExcelJS header row
 * @param {{userId?: number|null}} [context] - who imports
 * @returns {Promise<{success: boolean, message?: string}>}
 */
async function processTransactionRow(row, headerRow, { userId = null } = {}) {
  const { cellValue, importDay, importAmount } = require('../utils/importValues');

  // Arabic translations for transaction types and payment methods
  const TRANSACTION_TYPE_MAP = {
    مدخول: 'INCOME',
    مصروف: 'EXPENSE',
    إيراد: 'INCOME',
    مصاريف: 'EXPENSE',
  };

  const PAYMENT_METHOD_MAP = {
    نقدي: 'CASH',
    نقدا: 'CASH',
    نقداً: 'CASH',
    شيك: 'CHECK',
    تحويل: 'TRANSFER',
    'تحويل بنكي': 'TRANSFER',
  };

  // Map old category names to new ones
  const CATEGORY_MAP = {
    'رواتب المعلمين': 'منح ومرتبات',
    'رواتب الإداريين': 'منح ومرتبات',
    الإيجار: 'كراء وفواتير',
    'الكهرباء والماء': 'كراء وفواتير',
    القرطاسية: 'لوازم مكتبية وصيانة',
    الصيانة: 'لوازم مكتبية وصيانة',
    'مصاريف أخرى': 'نفقات متنوعة',
  };

  const value = (header) => cellValue(getCellValueByHeader(headerRow, row, header));
  // A blank cell is left undefined, as the forms leave an empty field: the validation then
  // asks for a required one by name («رقم الشيك مطلوب») instead of refusing a null.
  const text = (header) => (isBlank(value(header)) ? undefined : String(value(header)).trim());

  const rawType = text('النوع');
  const rawCategory = text('الفئة');
  const rawPaymentMethod = text('طريقة الدفع');
  const rawAmount = value('المبلغ');
  const rawDate = value('التاريخ');
  const type = TRANSACTION_TYPE_MAP[rawType] || rawType;
  // An income is «نقدي» or «عيني», as on the income screen; older files name the stored category.
  const namedCategory = type === 'INCOME' ? STORED_INCOME_CATEGORIES[rawCategory] : undefined;
  const category = namedCategory || CATEGORY_MAP[rawCategory] || rawCategory;
  // An in-kind donation is goods: it has no payment method.
  const isInKind = category === IN_KIND_DONATIONS;

  if (
    !type ||
    !category ||
    isBlank(rawAmount) ||
    isBlank(rawDate) ||
    (!rawPaymentMethod && !isInKind)
  ) {
    return {
      success: false,
      message:
        'النوع، الفئة، المبلغ، التاريخ، وطريقة الدفع مطلوبة (إلا طريقة الدفع للتبرعات العينية).',
    };
  }

  if (!['INCOME', 'EXPENSE'].includes(type)) {
    return {
      success: false,
      message: 'النوع يجب أن يكون مدخول أو مصروف (أو إيراد أو مصاريف)',
    };
  }

  const amount = importAmount(rawAmount);
  if (amount === null) {
    return { success: false, message: `المبلغ «${rawAmount}» ليس رقماً.` };
  }
  const transactionDate = importDay(rawDate);
  if (!transactionDate) {
    return {
      success: false,
      message: `التاريخ «${rawDate}» غير صالح: اكتبه سنة-شهر-يوم (2026-10-05) أو يوم/شهر/سنة (05/10/2026).`,
    };
  }

  // Validate category exists in database
  const validCategories = await allQuery(
    'SELECT name FROM categories WHERE type = ? AND is_active = 1',
    [type],
  );
  const categoryNames = validCategories.map((cat) => cat.name);

  if (!categoryNames.includes(category)) {
    const offered = type === 'INCOME' ? Object.keys(STORED_INCOME_CATEGORIES) : categoryNames;
    return {
      success: false,
      message: `الفئة "${category}" غير موجودة في قاعدة البيانات. الفئات الصالحة: ${offered.join(', ')}`,
    };
  }

  // A money income needs its type when the sheet has the column, as the form asks. Goods have none.
  const typeHeader = INCOME_TYPE_HEADERS.find((name) => getColumnIndex(headerRow, name) !== -1);
  const receiptType = typeHeader && !isInKind ? text(typeHeader) : undefined;
  if (category === STORED_INCOME_CATEGORIES['نقدي'] && typeHeader && !receiptType) {
    return { success: false, message: 'نوع المدخول مطلوب عندما تكون الفئة «نقدي».' };
  }
  if (receiptType && !CASH_INCOME_TYPES.includes(receiptType)) {
    return {
      success: false,
      message: `نوع المدخول غير صالح. الأنواع الصالحة: ${CASH_INCOME_TYPES.join('، ')}`,
    };
  }

  const paymentMethod = isInKind ? null : PAYMENT_METHOD_MAP[rawPaymentMethod] || rawPaymentMethod;
  if (!isInKind && !['CASH', 'CHECK', 'TRANSFER'].includes(paymentMethod)) {
    return {
      success: false,
      message: 'طريقة الدفع يجب أن تكون نقدي، شيك، أو تحويل (بنكي)',
    };
  }

  const transaction = {
    type,
    category,
    amount,
    transaction_date: transactionDate,
    description: text('الوصف'),
    payment_method: paymentMethod,
    check_number: text('رقم الشيك'),
    voucher_number: text('رقم الوصل'),
    related_person_name: text('اسم الشخص'),
    receipt_type: receiptType,
    account_id: CASH_ACCOUNT_ID,
  };

  try {
    // A row with the number of its transaction corrects it, like the other sheets.
    const matricule = text('الرقم التسلسلي');
    if (matricule) {
      const existing = await getQuery('SELECT * FROM transactions WHERE matricule = ?', [
        matricule,
      ]);
      if (!existing) {
        return { success: false, message: `العملية ذات الرقم التسلسلي "${matricule}" غير موجودة.` };
      }
      const { updateTransaction } = require('../services/finance/transactions');
      const filled = Object.entries(transaction).filter(([, given]) => given !== undefined);
      await updateTransaction(existing.id, {
        ...Object.fromEntries(EDITABLE_FIELDS.map((field) => [field, existing[field]])),
        ...Object.fromEntries(filled),
        account_id: existing.account_id,
      });
      return { success: true };
    }

    await withTransaction(async () => {
      // Without a number of its own: the next receipt (R-) or payment (P-) number of its year.
      if (!transaction.voucher_number) {
        const { generateVoucherNumber } = require('../services/voucherService');
        transaction.voucher_number = await generateVoucherNumber(type, transactionDate.slice(0, 4));
      }
      const { addTransaction } = require('../services/finance/transactions');
      await addTransaction(transaction, userId);
    });
    return { success: true };
  } catch (error) {
    // A refusal (invalid data, cash limit, voucher number in use...) is this row's reason;
    // anything else is reported and logged as an unexpected error.
    if (error.userFacing) return { success: false, message: error.message };
    throw error;
  }
}

module.exports = {
  processTransactionRow,
};
