// Keep both lists in step with src/main/services/finance/incomeTypes.js
// (tests/renderer/utils/incomeTypes.spec.js compares them).

/** «نوع المدخول» in the form of a cash income. */
export const CASH_INCOME_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];

/** What the income list shows and filters under «نوع المدخول». */
export const INCOME_TYPE_LABELS = [
  'رسوم الطلاب',
  'تبرع نقدي',
  'انخراط',
  'ترسيم شهري',
  'نشاط',
  'تبرع عيني',
  'مداخيل أخرى',
];

const CASH_DONATION_CATEGORY = 'التبرعات النقدية';

/**
 * What a printed receipt gives as the category: a cash income that is no donation (a membership,
 * a monthly registration, an activity) is stored under «التبرعات النقدية», and is named by its type.
 */
export function receiptCategory({ category, receipt_type: receiptType }) {
  const isOtherCashIncome =
    category === CASH_DONATION_CATEGORY &&
    receiptType !== 'تبرع' &&
    CASH_INCOME_TYPES.includes(receiptType);
  return isOtherCashIncome ? receiptType : category;
}
