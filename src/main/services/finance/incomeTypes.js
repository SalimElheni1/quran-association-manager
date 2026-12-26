// What the income screen shows and filters under «الفئة» and «نوع المدخول». No database here: the
// renderer's tests compare its own list (utils/incomeTypes.js) with this one.
//
// An income is money («نقدي»: in cash, by cheque or by transfer, the students' fees included) or
// goods («عيني»), and only money has a type. The category a row is stored under stays as it was.

const { IN_KIND_CATEGORY } = require('./inKindRules');

/** The types of a money income: what the income form offers and the Excel import accepts. */
const CASH_INCOME_TYPES = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];

/** What the incomes are filtered by. The student fees tab records the last type. */
const INCOME_KINDS = [
  { category: 'نقدي', incomeTypes: [...CASH_INCOME_TYPES, 'رسوم الطلاب'] },
  { category: 'عيني', incomeTypes: [] },
];

/** The category an income is stored under, by the name the screen gives it. */
const STORED_INCOME_CATEGORIES = { نقدي: 'التبرعات النقدية', عيني: IN_KIND_CATEGORY };

/**
 * «الفئة» of a row (`t` is the transactions row), as SQL, so that the list and its export show and
 * filter by the same rule. An expense has the category it is stored under.
 */
const LISTED_CATEGORY_SQL = `CASE
  WHEN t.type = 'EXPENSE' THEN t.category
  WHEN t.category = '${IN_KIND_CATEGORY}' THEN 'عيني'
  ELSE 'نقدي'
END`;

/**
 * «نوع المدخول» of a row, as SQL: null for an expense and for goods. It is the type the income was
 * stored with, as on the dashboard and in the reports, also when older versions offered it and this
 * one doesn't: «معلوم شهري» in the form, «زكاة» in the Excel import.
 */
const INCOME_TYPE_SQL = `CASE
  WHEN t.type = 'EXPENSE' OR t.category = '${IN_KIND_CATEGORY}' THEN NULL
  WHEN t.category = 'رسوم الطلاب' OR t.receipt_type IN ('fee_payment', 'رسوم الطلاب') THEN 'رسوم الطلاب'
  WHEN NULLIF(t.receipt_type, '') IS NOT NULL THEN t.receipt_type
  WHEN t.category = 'التبرعات النقدية' THEN 'تبرع'
  ELSE t.category
END`;

/**
 * The choices of the list's filters: the program's own, then those only the stored rows have.
 * @param {{category: string, incomeTypes: string[]}[]} kinds - the program's own
 * @param {{category: string, income_type: string|null}[]} stored - the pairs the rows show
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

module.exports = {
  CASH_INCOME_TYPES,
  INCOME_KINDS,
  STORED_INCOME_CATEGORIES,
  LISTED_CATEGORY_SQL,
  INCOME_TYPE_SQL,
  withStoredKinds,
};
