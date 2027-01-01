/**
 * @fileoverview Fee rules that need no database: rounding, what counts as paid, the
 * academic year of a date, how often a student pays, totals and the order charges are paid in.
 */

const { toMillimes, roundCurrency } = require('../../utils');

/**
 * Rounds an amount to cents (millimes are not billed), so a discounted fee such as
 * 30 × 0.93 is stored as 27.9 and a payment of exactly that amount settles it.
 * @param {number} amount
 * @returns {number}
 */
function roundCents(amount) {
  return Math.round((Number(amount) || 0) * 100) / 100;
}

/**
 * A fee less the student's discount. Only a discounted fee is rounded to cents.
 * @param {number} fee
 * @param {number|null|undefined} discountPercentage 0 to 100
 * @returns {number}
 */
function applyDiscount(fee, discountPercentage) {
  const discount = Number(discountPercentage) || 0;
  return discount > 0 ? roundCents(fee * (1 - discount / 100)) : fee;
}

/**
 * Whether anything is paid on a charge, to the millime: a float residue such as 8.9e-16, left by
 * reversals before they were rounded, is nothing.
 * @param {number|null|undefined} amountPaid
 * @returns {boolean}
 */
function hasPayment(amountPaid) {
  return toMillimes(amountPaid) !== 0;
}

/**
 * The SQL condition that nothing is paid on a charge, to the millime (see hasPayment).
 * @param {string} [column='amount_paid'] The column, with its table alias if needed.
 * @returns {string}
 */
function nothingPaidSql(column = 'amount_paid') {
  return `ROUND(COALESCE(${column}, 0), 3) = 0`;
}

/**
 * Gets the current academic year based on the configured start month.
 * @param {number} startMonth The month the academic year starts (1-12, default: 9 for September)
 * @param {Date} referenceDate Optional reference date (default: now)
 * @returns {string} Academic year in format "YYYY-YYYY" (e.g., "2024-2025")
 */
function getCurrentAcademicYear(startMonth = 9, referenceDate = new Date()) {
  const currentMonth = referenceDate.getMonth() + 1;
  const currentYear = referenceDate.getFullYear();

  if (currentMonth >= startMonth) {
    return `${currentYear}-${currentYear + 1}`;
  }
  return `${currentYear - 1}-${currentYear}`;
}

const INVALID_MONTH_MESSAGE = 'الشهر غير صالح: يجب أن يكون عدداً صحيحاً من 1 إلى 12.';

/**
 * The month (1-12) a monthly charge is billed for; anything else is refused.
 * @param {number|string} month
 * @returns {number}
 */
function toBillingMonthNumber(month) {
  const number = typeof month === 'string' && month.trim() !== '' ? Number(month) : month;
  if (!Number.isInteger(number) || number < 1 || number > 12) {
    throw new Error(INVALID_MONTH_MESSAGE);
  }
  return number;
}

/**
 * Normalizes an academic-year value to the canonical "YYYY-YYYY" format.
 * A bare year like "2026" is treated as the academic year ending in that
 * calendar year (i.e. "2025-2026"), keeping every table consistent.
 * @param {string|null|undefined} value The academic year value to normalize.
 * @returns {string|null} The normalized academic year, or null when absent.
 */
function normalizeAcademicYear(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{4}$/.test(s)) return s;
  if (/^\d{4}$/.test(s)) {
    const year = Number.parseInt(s, 10);
    return `${year - 1}-${year}`;
  }
  return s;
}

/**
 * Resolves a student's payment frequency from their active classes' age groups.
 * The most restrictive frequency wins: if any standard class is ANNUAL, the student pays ANNUAL.
 * @param {Array<{fee_type: string, payment_frequency: string}>} enrolledClasses Active classes of the student.
 * @returns {'MONTHLY'|'ANNUAL'} The resolved payment frequency.
 */
function resolvePaymentFrequencyFromClasses(enrolledClasses) {
  return enrolledClasses.some((c) => c.fee_type === 'standard' && c.payment_frequency === 'ANNUAL')
    ? 'ANNUAL'
    : 'MONTHLY';
}

/**
 * Builds the Arabic description for a monthly charge.
 * ANNUAL-frequency charges are labelled "(دفع سنوي)".
 * @param {string} monthName Arabic month name.
 * @param {string} academicYear Academic year string.
 * @param {'MONTHLY'|'ANNUAL'} paymentFrequency Resolved payment frequency.
 * @returns {string} The charge description.
 */
function buildMonthlyChargeDescription(monthName, academicYear, paymentFrequency) {
  return paymentFrequency === 'ANNUAL'
    ? `رسوم شهرية ${monthName} (دفع سنوي) - ${academicYear}`
    : `رسوم شهرية ${monthName} - ${academicYear}`;
}

// The charges billed once per school year: the registration fee («معلوم الترسيم», the annual fee of
// the branch or of an age group) and what a class paid yearly costs for the year.
const YEARLY_CHARGE_NAMES = { ANNUAL: 'معلوم الترسيم', CLASS_YEAR: 'رسوم الفصل السنوية' };

/**
 * Builds the Arabic description for a charge billed once per school year.
 * @param {'ANNUAL'|'CLASS_YEAR'} feeType
 * @param {string} academicYear Academic year string.
 * @returns {string} The charge description.
 */
function buildYearlyChargeDescription(feeType, academicYear) {
  return `${YEARLY_CHARGE_NAMES[feeType]} - ${academicYear}`;
}

/**
 * Whether an amount billed as the registration fee was what the class costs for the year: nearer to
 * the yearly fee than to the registration fee. In doubt it was, so that nobody pays a year twice.
 * @param {number} billed
 * @param {{registrationFee: number, classYearFee: number}} fees As they are now.
 * @returns {boolean}
 */
function wasClassYear(billed, { registrationFee, classYearFee }) {
  return classYearFee > 0 && Math.abs(billed - classYearFee) <= Math.abs(billed - registrationFee);
}

/**
 * Sums charges into due / paid / credit / balance, rounded to the millime.
 * @param {Array<object>} charges student_fee_charges rows
 * @returns {{totalDue: number, totalPaid: number, totalCredit: number, balance: number}}
 */
function summarizeCharges(charges) {
  let totalDue = 0;
  let totalPaid = 0;
  let totalCredit = 0;
  for (const charge of charges) {
    if (charge.fee_type === 'CREDIT') {
      totalCredit += charge.amount_paid;
    } else {
      totalDue += charge.amount;
      totalPaid += charge.amount_paid;
    }
  }
  return {
    totalDue: roundCurrency(totalDue),
    totalPaid: roundCurrency(totalPaid),
    totalCredit: roundCurrency(totalCredit),
    balance: roundCurrency(totalDue - totalPaid - totalCredit),
  };
}

// The order a payment settles a year's charges in: the registration fee, the year of a class paid
// yearly, then the months in calendar order from the academic year's start month (billing_month
// 'YYYY-YYYY-MM' does not sort that way as text), then any other charge. Ties keep the query's
// order.
function billingOrder(charges, startMonth) {
  const rank = (charge) => {
    if (charge.fee_type === 'ANNUAL') return 0;
    if (charge.fee_type === 'CLASS_YEAR') return 1;
    const month = charge.fee_type === 'MONTHLY' && /-(\d{2})$/.exec(charge.billing_month || '');
    return month ? 2 + ((Number(month[1]) - startMonth + 12) % 12) : 14;
  };
  return [...charges].sort(
    (a, b) => String(a.academic_year).localeCompare(String(b.academic_year)) || rank(a) - rank(b),
  );
}

module.exports = {
  roundCents,
  applyDiscount,
  hasPayment,
  nothingPaidSql,
  getCurrentAcademicYear,
  toBillingMonthNumber,
  normalizeAcademicYear,
  resolvePaymentFrequencyFromClasses,
  buildMonthlyChargeDescription,
  buildYearlyChargeDescription,
  wasClassYear,
  summarizeCharges,
  billingOrder,
};
