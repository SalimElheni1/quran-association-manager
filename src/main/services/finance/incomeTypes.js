// What the income screen shows and filters under «الفئة» and «نوع المدخول». No database here: the
// renderer's tests compare its own list (utils/incomeTypes.js) with this one.

/** The receipt types of a cash income: what the income form offers and the Excel import accepts. */
const CASH_INCOME_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];

/** The program's income categories, each with the types its incomes have. */
const INCOME_KINDS = [
  { category: 'رسوم الطلاب', incomeTypes: ['رسوم الطلاب'] },
  { category: 'التبرعات النقدية', incomeTypes: CASH_INCOME_TYPES },
  { category: 'التبرعات العينية', incomeTypes: ['تبرع عيني'] },
  { category: 'مداخيل أخرى', incomeTypes: ['مداخيل أخرى'] },
];

/**
 * The type of an income (`t` is the transactions row), as SQL, so that the list shows and filters
 * by the same rule. It is the one the income was stored with, as on the dashboard and in the
 * reports, also when older versions offered it and this one doesn't: «معلوم شهري» in the form,
 * «زكاة» in the Excel import.
 */
const INCOME_TYPE_SQL = `CASE
  WHEN t.category = 'رسوم الطلاب' OR t.receipt_type IN ('fee_payment', 'رسوم الطلاب') THEN 'رسوم الطلاب'
  WHEN NULLIF(t.receipt_type, '') IS NOT NULL THEN t.receipt_type
  WHEN t.category = 'التبرعات النقدية' THEN 'تبرع'
  WHEN t.category = 'التبرعات العينية' THEN 'تبرع عيني'
  ELSE t.category
END`;

/**
 * The choices of the list's filters: the program's own, then those only the stored rows have.
 * @param {{category: string, incomeTypes: string[]}[]} kinds - the program's own
 * @param {{category: string, income_type: string|null}[]} stored - the pairs the rows have
 * @returns {{category: string, incomeTypes: string[]}[]}
 */
function withStoredKinds(kinds, stored) {
  const typesOf = new Map(kinds.map((kind) => [kind.category, new Set(kind.incomeTypes)]));
  for (const { category, income_type: incomeType } of stored) {
    if (!typesOf.has(category)) typesOf.set(category, new Set());
    if (incomeType) typesOf.get(category).add(incomeType);
  }
  return [...typesOf].map(([category, types]) => ({ category, incomeTypes: [...types] }));
}

module.exports = { CASH_INCOME_TYPES, INCOME_KINDS, INCOME_TYPE_SQL, withStoredKinds };
