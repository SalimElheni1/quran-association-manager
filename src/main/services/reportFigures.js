// Figures the financial reports share, so that they agree with each other and with the dashboard
// (financial:get-summary). Voided transactions never count. Income totals keep in-kind donations
// (shown as such), but the cash (السيولة) leaves them out: they are goods, not money.

const db = require('../../db/db');
const { roundCurrency } = require('../utils');

const IN_KIND_CATEGORY = 'التبرعات العينية';
const CASH_DONATION_CATEGORY = 'التبرعات النقدية';
// What the fees tab writes in receipt_type: not a receipt type a person chose.
const FEE_RECEIPT_TYPES = ['fee_payment', 'رسوم الطلاب'];

/**
 * The cash at the start of a day: the main account's initial balance plus the income less the
 * expenses dated before that day, in-kind donations left out.
 * @param {string} day - 'YYYY-MM-DD'
 * @returns {Promise<number>}
 */
async function cashBefore(day) {
  const row = await db.getQuery(
    `SELECT COALESCE(SUM(CASE WHEN type = 'INCOME' THEN amount ELSE -amount END), 0) AS net
     FROM transactions
     WHERE transaction_date < ? AND voided_at IS NULL AND category IS NOT ?`,
    [day, IN_KIND_CATEGORY],
  );
  const account = await db.getQuery('SELECT initial_balance FROM accounts WHERE id = 1');
  return roundCurrency((Number(account?.initial_balance) || 0) + (Number(row?.net) || 0));
}

/**
 * The totals of a period and the cash at its start and end.
 * @param {string} startDate - 'YYYY-MM-DD'
 * @param {string} endDate - 'YYYY-MM-DD', included
 * @returns {Promise<{totalIncome: number, totalExpenses: number, inKindIncome: number,
 *   openingCash: number, closingCash: number}>} inKindIncome is the part of totalIncome that is
 *   in-kind donations, which the closing cash leaves out
 */
async function periodFigures(startDate, endDate) {
  const row = await db.getQuery(
    `SELECT
       COALESCE(SUM(CASE WHEN type = 'INCOME' THEN amount END), 0) AS income,
       COALESCE(SUM(CASE WHEN type = 'EXPENSE' THEN amount END), 0) AS expenses,
       COALESCE(SUM(CASE WHEN type = 'INCOME' AND category = ? THEN amount END), 0) AS in_kind
     FROM transactions
     WHERE transaction_date BETWEEN ? AND ? AND voided_at IS NULL`,
    [IN_KIND_CATEGORY, startDate, endDate],
  );
  const totalIncome = roundCurrency(row.income);
  const totalExpenses = roundCurrency(row.expenses);
  const inKindIncome = roundCurrency(row.in_kind);
  const openingCash = await cashBefore(startDate);
  return {
    totalIncome,
    totalExpenses,
    inKindIncome,
    openingCash,
    closingCash: roundCurrency(openingCash + totalIncome - inKindIncome - totalExpenses),
  };
}

/**
 * The line an income or expense is reported under, as on the dashboard: the type of a money income
 * («تبرع» for a cash donation without one), else its category (goods have no type).
 * @param {{category?: string, receipt_type?: string|null}} transaction
 * @returns {string}
 */
function reportLabel({ category, receipt_type: receiptType }) {
  if (category === IN_KIND_CATEGORY) return category;
  if (receiptType && !FEE_RECEIPT_TYPES.includes(receiptType)) return receiptType;
  if (category === CASH_DONATION_CATEGORY) return 'تبرع';
  return category || '-';
}

/**
 * The values of an inventory item or in-kind donation as numbers (the in-kind form stored its
 * quantity and unit value as text): its stored total, else quantity × unit value.
 * @param {{quantity?: *, unit_value?: *, total_value?: *}} item
 * @returns {{quantity: number, unitValue: number, totalValue: number}}
 */
function itemValues(item) {
  const quantity = Number(item?.quantity) || 0;
  const unitValue = Number(item?.unit_value) || 0;
  const hasTotal = ![null, undefined, ''].includes(item?.total_value);
  const stored = Number(item?.total_value);
  return {
    quantity,
    unitValue,
    totalValue: roundCurrency(hasTotal && Number.isFinite(stored) ? stored : quantity * unitValue),
  };
}

module.exports = {
  IN_KIND_CATEGORY,
  cashBefore,
  periodFigures,
  reportLabel,
  itemValues,
};
