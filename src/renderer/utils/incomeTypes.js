/**
 * «نوع المدخول» in the form of a money income. Keep it in step with
 * src/main/services/finance/incomeTypes.js (tests/renderer/utils/incomeTypes.spec.js compares them).
 */
export const CASH_INCOME_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];

const STUDENT_FEES = 'رسوم الطلاب';
const CASH_DONATION_CATEGORY = 'التبرعات النقدية';
const OTHER_INCOME_CATEGORY = 'مداخيل أخرى'; // from the Excel files of 1.4.3 and older

/**
 * «نوع المدخول» of a money income, by the rule of the list (INCOME_TYPE_SQL in the main process).
 * For a receipt: it is also printed right after the form or the student fees tab saves, when there
 * is no row of the list to read it from.
 */
export function incomeTypeOf({ category, receipt_type: receiptType }) {
  if (category === STUDENT_FEES || receiptType === 'fee_payment') return STUDENT_FEES;
  return receiptType || (category === CASH_DONATION_CATEGORY ? 'تبرع' : category);
}

/** Whether the form asks for the type: money, but for the student fees, which have their own tab. */
export function hasTypeToChoose({ category }) {
  return category === CASH_DONATION_CATEGORY || category === OTHER_INCOME_CATEGORY;
}
