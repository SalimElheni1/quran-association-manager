// transactions:get as the income and expense screens call it: pages of the list, with its total,
// and each filter on its own (account, category, search, voided).
const { useRealDb } = require('./helpers/realDb');
const { registerFinancialHandlers } = require('../../src/main/handlers/financialHandlers');

const ctx = useRealDb({ register: [registerFinancialHandlers] });

beforeEach(() => ctx.resetDatabase());

const CASH_ACCOUNT = 1; // 'الخزينة', seeded by migration 018

let voucher = 0;
const add = (overrides = {}) =>
  ctx.invoke('transactions:add', {
    type: 'INCOME',
    category: 'التبرعات النقدية',
    amount: 10,
    transaction_date: '2026-10-05',
    description: 'تبرع',
    payment_method: 'CASH',
    voucher_number: `V-${++voucher}`,
    account_id: CASH_ACCOUNT,
    ...overrides,
  });

const page = (filters) => ctx.invoke('transactions:get', { type: 'INCOME', ...filters });
const ids = (result) => result.transactions.map((t) => t.id);

describe('transactions:get, paged', () => {
  test('page 2 holds the rest, newest first, with the total of the whole list', async () => {
    const added = [];
    for (let day = 1; day <= 30; day += 1) {
      added.push(await add({ transaction_date: `2026-10-${String(day).padStart(2, '0')}` }));
    }
    const newestFirst = added.map((t) => t.id).reverse();

    const first = await page({ page: 1, limit: 25 });
    const second = await page({ page: 2, limit: 25 });

    expect(first).toMatchObject({ total: 30, page: 1, limit: 25, totalPages: 2 });
    expect(ids(first)).toEqual(newestFirst.slice(0, 25));
    expect(second).toMatchObject({ total: 30, page: 2, totalPages: 2 });
    expect(ids(second)).toEqual(newestFirst.slice(25));
  });

  test('the total counts only what the filters keep', async () => {
    await add({ category: 'التبرعات النقدية' });
    await add({ category: 'التبرعات النقدية' });
    await add({ category: 'معاليم أخرى' });

    const result = await page({ category: 'معاليم أخرى', page: 1, limit: 25 });

    expect(result.total).toBe(1);
    expect(result.transactions).toMatchObject([{ category: 'معاليم أخرى' }]);
  });
});

describe('transactions:get, filters', () => {
  test('by account', async () => {
    const bank = ctx.run(
      "INSERT INTO accounts (name, type, is_active) VALUES ('حساب بنكي', 'BANK', 1)",
    ).lastInsertRowid;
    const inCash = await add();
    const inBank = await add({ account_id: bank, payment_method: 'TRANSFER' });

    expect(ids(await page({ accountId: bank, page: 1 }))).toEqual([inBank.id]);
    expect(ids(await page({ accountId: CASH_ACCOUNT, page: 1 }))).toEqual([inCash.id]);
  });

  test('by search text: description, person or voucher number', async () => {
    const byDescription = await add({ description: 'تبرع لشراء المصاحف' });
    const byPerson = await add({ related_person_name: 'محمد الصالح' });
    const byVoucher = await add({ voucher_number: 'REC-777' });

    expect(ids(await page({ searchTerm: 'المصاحف', page: 1 }))).toEqual([byDescription.id]);
    expect(ids(await page({ searchTerm: 'الصالح', page: 1 }))).toEqual([byPerson.id]);
    expect(ids(await page({ searchTerm: '777', page: 1 }))).toEqual([byVoucher.id]);
  });

  test('a voided transaction leaves the list and is shown only among the voided', async () => {
    const kept = await add();
    const voided = await add();
    await ctx.invoke('transactions:delete', voided.id);

    expect(ids(await page({ page: 1 }))).toEqual([kept.id]);
    expect(ids(await page({ showVoided: true, page: 1 }))).toEqual([voided.id]);
  });
});

describe('transactions:get, income types', () => {
  const { INCOME_TYPE_LABELS } = require('../../src/main/services/finance/incomeTypes');

  test('every income has exactly one of the types the screen filters by', async () => {
    const cash = 'التبرعات النقدية';
    const stored = (category, receiptType) =>
      Number(
        ctx.run(
          `INSERT INTO transactions (type, category, receipt_type, amount, transaction_date, account_id)
           VALUES ('INCOME', ?, ?, 10, '2026-10-05', 1)`,
          [category, receiptType],
        ).lastInsertRowid,
      );
    const expected = {
      'رسوم الطلاب': [stored('رسوم الطلاب', 'fee_payment'), stored('رسوم الطلاب', null)],
      'تبرع نقدي': [stored(cash, 'تبرع'), stored(cash, null), stored(cash, '')],
      انخراط: [stored(cash, 'انخراط')],
      'ترسيم شهري': [stored(cash, 'ترسيم شهري')],
      نشاط: [stored(cash, 'نشاط')],
      'تبرع عيني': [stored('التبرعات العينية', null)],
      // «معلوم الترسيم» is a category of older versions.
      'مداخيل أخرى': [stored('مداخيل أخرى', null), stored('معلوم الترسيم', null)],
    };
    await add({ type: 'EXPENSE', category: 'نفقات متنوعة' });
    expect(Object.keys(expected).sort()).toEqual([...INCOME_TYPE_LABELS].sort());

    for (const [incomeType, rows] of Object.entries(expected)) {
      const result = await page({ incomeType, page: 1, limit: 25 });
      expect(ids(result).sort((a, b) => a - b)).toEqual(rows);
      expect(result.total).toBe(rows.length);
      expect(new Set(result.transactions.map((t) => t.income_type))).toEqual(new Set([incomeType]));
    }
  });

  test('a row keeps its type as a code, and an expense has no income type', async () => {
    await add();
    await add({ type: 'EXPENSE', category: 'نفقات متنوعة' });
    const [income] = (await page({ page: 1 })).transactions;
    const [expense] = (await page({ type: 'EXPENSE', page: 1 })).transactions;
    expect(income.type).toBe('INCOME');
    expect(expense).toMatchObject({ type: 'EXPENSE', income_type: null });
  });
});
