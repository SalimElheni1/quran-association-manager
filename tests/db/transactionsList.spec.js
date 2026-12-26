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
    await add();
    await add();
    const goods = await add({ category: 'التبرعات العينية', payment_method: null });

    const result = await page({ category: 'عيني', page: 1, limit: 25 });

    expect(result.total).toBe(1);
    expect(ids(result)).toEqual([goods.id]);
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

describe('transactions:get, «الفئة» and «نوع المدخول»', () => {
  const {
    INCOME_KINDS,
    STORED_INCOME_CATEGORIES,
  } = require('../../src/main/services/finance/incomeTypes');
  const { STORED_INCOMES } = require('../helpers/storedIncomes');

  let amount = 0;
  const store = ([category, receiptType, listedCategory, incomeType], type = 'INCOME') => {
    amount += 1; // every row its own, so that a wrong sum shows
    const id = ctx.run(
      `INSERT INTO transactions (type, category, receipt_type, amount, transaction_date, account_id)
       VALUES (?, ?, ?, ?, '2026-10-05', 1)`,
      [type, category, receiptType, amount],
    ).lastInsertRowid;
    return { id: Number(id), category, listedCategory, incomeType, amount };
  };
  const list = (filters) => page({ page: 1, limit: 100, ...filters });
  const sorted = (rows) => rows.map((row) => row.id).sort((x, y) => x - y);

  test('an income is money or goods, and money has a type, whichever version stored it', async () => {
    const rows = STORED_INCOMES.map((income) => store(income));
    const { transactions } = await list();
    const shown = new Map(transactions.map((t) => [t.id, [t.listed_category, t.income_type]]));
    expect(rows.map((row) => shown.get(row.id))).toEqual(
      STORED_INCOMES.map(([, , listedCategory, incomeType]) => [listedCategory, incomeType]),
    );
    // The form, the receipt and the inventory go by the stored category.
    const stored = new Map(transactions.map((t) => [t.id, t.category]));
    expect(rows.map((row) => stored.get(row.id))).toEqual(rows.map((row) => row.category));
  });

  test('both selectors offer every income of the list, and each choice finds its own', async () => {
    const rows = STORED_INCOMES.map((income) => store(income));
    const { kinds, total } = await list();
    expect(total).toBe(STORED_INCOMES.length);
    expect(kinds.map((kind) => kind.category)).toEqual(['نقدي', 'عيني']);

    const [money, goods] = kinds;
    const isMoney = (row) => row.listedCategory === 'نقدي';
    expect(sorted((await list({ category: 'نقدي' })).transactions)).toEqual(
      sorted(rows.filter(isMoney)),
    );
    expect(sorted((await list({ category: 'عيني' })).transactions)).toEqual(
      sorted(rows.filter((row) => !isMoney(row))),
    );
    expect(goods.incomeTypes).toEqual([]);

    const found = [];
    for (const incomeType of money.incomeTypes) {
      const expected = sorted(rows.filter((row) => row.incomeType === incomeType));
      const alone = await list({ incomeType });
      const both = await list({ category: 'نقدي', incomeType });
      expect(sorted(alone.transactions)).toEqual(expected);
      expect(sorted(both.transactions)).toEqual(expected);
      found.push(...alone.transactions);
    }
    expect(sorted(found)).toEqual(sorted(rows.filter(isMoney)));
  });

  test("a type's incomes add up to its line on the dashboard", async () => {
    const rows = STORED_INCOMES.map((income) => store(income));
    const { incomeByCategory } = await ctx.invoke('financial:get-summary', {
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    });
    // The dashboard takes the fees from the payments, and has one line for the in-kind donations.
    const expected = {};
    for (const row of rows.filter((r) => r.incomeType !== 'رسوم الطلاب')) {
      const line = row.incomeType ?? 'التبرعات العينية';
      expected[line] = (expected[line] || 0) + row.amount;
    }
    expect(Object.fromEntries(incomeByCategory.map((l) => [l.category, l.total]))).toEqual(
      expected,
    );
  });

  test("without older incomes, the choices are the program's own", async () => {
    await add({ receipt_type: 'انخراط' });
    const { kinds } = await list();
    expect(kinds).toEqual(INCOME_KINDS);
    expect(kinds).toEqual([
      { category: 'نقدي', incomeTypes: ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط', 'رسوم الطلاب'] },
      { category: 'عيني', incomeTypes: [] },
    ]);
  });

  test('an income «مداخيل أخرى» that is given a type in the form is listed under it', async () => {
    const { id } = await add({ category: 'مداخيل أخرى' });
    const [row] = (await list()).transactions;
    expect(row.income_type).toBe('مداخيل أخرى');

    await ctx.invoke('transactions:update', id, { ...row, receipt_type: 'نشاط' });

    const { kinds, transactions } = await list();
    expect(transactions).toEqual([
      expect.objectContaining({ id, listed_category: 'نقدي', income_type: 'نشاط' }),
    ]);
    expect(kinds).toEqual(INCOME_KINDS);
  });

  test('an income is stored under a category the database holds', () => {
    const names = ctx
      .all("SELECT name FROM categories WHERE type = 'INCOME' AND is_active = 1")
      .map((category) => category.name);
    expect(names).toEqual(expect.arrayContaining(Object.values(STORED_INCOME_CATEGORIES)));
  });

  test('a voided income is offered among the voided ones only', async () => {
    const zakat = store(['التبرعات النقدية', 'زكاة']);
    ctx.run("UPDATE transactions SET voided_at = '2026-10-06' WHERE id = ?", [zakat.id]);
    const [money] = (await list()).kinds;
    const [voidedMoney] = (await list({ showVoided: true })).kinds;
    expect(money.incomeTypes).not.toContain('زكاة');
    expect(voidedMoney.incomeTypes).toContain('زكاة');
  });

  test('the expenses are offered by category, the fee refunds and older ones included', async () => {
    store(['استرجاع رسوم', 'fee_payment'], 'EXPENSE');
    const rent = store(['الإيجار', null], 'EXPENSE');
    const { kinds, transactions } = await list({ type: 'EXPENSE' });
    const categories = ctx.all(
      "SELECT name FROM categories WHERE type = 'EXPENSE' AND is_active = 1",
    );
    expect(kinds.map((kind) => kind.category).sort()).toEqual(
      [...categories.map((c) => c.name), 'استرجاع رسوم', 'الإيجار'].sort(),
    );
    expect(kinds.every((kind) => kind.incomeTypes.length === 0)).toBe(true);
    expect(transactions).toHaveLength(2);
    expect(ids(await list({ type: 'EXPENSE', category: 'الإيجار' }))).toEqual([rent.id]);
  });

  test('a row keeps its type as a code, and an expense its category, without an income type', async () => {
    await add();
    await add({ type: 'EXPENSE', category: 'نفقات متنوعة' });
    const [income] = (await page({ page: 1 })).transactions;
    const [expense] = (await page({ type: 'EXPENSE', page: 1 })).transactions;
    expect(income.type).toBe('INCOME');
    expect(expense).toMatchObject({
      type: 'EXPENSE',
      listed_category: 'نفقات متنوعة',
      income_type: null,
    });
  });
});
