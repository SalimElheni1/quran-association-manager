// What the income screen shows and filters under «نوع المدخول». No database here: the renderer's
// tests compare its own lists (utils/incomeTypes.js) with these.

/** The receipt types of a cash income: what the income form offers and the Excel import accepts. */
const CASH_INCOME_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];

const INCOME_TYPE_LABELS = [
  'رسوم الطلاب',
  'تبرع نقدي',
  'انخراط',
  'ترسيم شهري',
  'نشاط',
  'تبرع عيني',
  'مداخيل أخرى',
];

/**
 * The label of an income (`t` is the transactions row), as SQL, so that the list shows and filters
 * by the same rule. Every income has exactly one: older categories come under «مداخيل أخرى».
 */
const INCOME_TYPE_SQL = `CASE
  WHEN t.category = 'رسوم الطلاب' OR t.receipt_type IN ('fee_payment', 'رسوم الطلاب') THEN 'رسوم الطلاب'
  WHEN t.category = 'التبرعات العينية' THEN 'تبرع عيني'
  WHEN t.receipt_type IN ('انخراط', 'ترسيم شهري', 'نشاط') THEN t.receipt_type
  WHEN t.category = 'التبرعات النقدية' OR t.receipt_type = 'تبرع' THEN 'تبرع نقدي'
  ELSE 'مداخيل أخرى'
END`;

module.exports = { CASH_INCOME_TYPES, INCOME_TYPE_LABELS, INCOME_TYPE_SQL };
