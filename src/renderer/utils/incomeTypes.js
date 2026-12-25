/**
 * «نوع المدخول» in the form of a cash income. Keep it in step with
 * src/main/services/finance/incomeTypes.js (tests/renderer/utils/incomeTypes.spec.js compares them).
 */
export const CASH_INCOME_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];

const CASH_DONATION_CATEGORY = 'التبرعات النقدية';

/**
 * What a printed receipt gives as the category: a cash income that is more than «تبرع» (a
 * membership, a monthly registration, an activity) is stored under «التبرعات النقدية», and is named
 * by its type.
 */
export function receiptCategory({ category, receipt_type: receiptType }) {
  const hasOwnName =
    category === CASH_DONATION_CATEGORY && Boolean(receiptType) && receiptType !== 'تبرع';
  return hasOwnName ? receiptType : category;
}
