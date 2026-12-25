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

describe('transactions:get, categories and income types', () => {
  const { INCOME_KINDS } = require('../../src/main/services/finance/incomeTypes');

  const FEES = 'رسوم الطلاب';
  const CASH = 'التبرعات النقدية';
  const IN_KIND = 'التبرعات العينية';
  const OTHER = 'مداخيل أخرى';

  // What the published versions stored: category, receipt type, and the type the list shows.
  const STORED = [
    [FEES, 'fee_payment', FEES], // the student fees tab, since 1.2.9
    [FEES, FEES, FEES], // the student fees tab of 1.2
    [CASH, 'تبرع', 'تبرع'],
    [CASH, null, 'تبرع'],
    [CASH, '', 'تبرع'],
    [CASH, 'انخراط', 'انخراط'],
    [CASH, 'ترسيم شهري', 'ترسيم شهري'],
    [CASH, 'نشاط', 'نشاط'],
    [IN_KIND, null, 'تبرع عيني'],
    [OTHER, null, OTHER],
    // The income form, 1.1.0 to 1.1.3.
    [CASH, 'معلوم سنوي', 'معلوم سنوي'],
    [CASH, 'معلوم الترسيم', 'معلوم الترسيم'],
    [CASH, 'معلوم شهري', 'معلوم شهري'],
    // The Excel import, 1.1.0 to 1.4.2: with any category.
    [CASH, 'هبة', 'هبة'],
    [CASH, 'صدقة', 'صدقة'],
    [OTHER, 'زكاة', 'زكاة'],
    [IN_KIND, 'زكاة', 'زكاة'],
  ];

  let amount = 0;
  const store = ([category, receiptType, incomeType], type = 'INCOME') => {
    amount += 1; // every row its own, so that a wrong sum shows
    const id = ctx.run(
      `INSERT INTO transactions (type, category, receipt_type, amount, transaction_date, account_id)
       VALUES (?, ?, ?, ?, '2026-10-05', 1)`,
      [type, category, receiptType, amount],
    ).lastInsertRowid;
    return { id: Number(id), category, incomeType, amount };
  };
  const list = (filters) => page({ page: 1, limit: 100, ...filters });
  const sorted = (rows) => rows.map((row) => row.id).sort((x, y) => x - y);

  test('an income shows the type it was stored with, by whichever version', async () => {
    const rows = STORED.map((income) => store(income));
    const { transactions } = await list();
    const shown = new Map(transactions.map((t) => [t.id, t.income_type]));
    expect(rows.map((row) => shown.get(row.id))).toEqual(STORED.map(([, , type]) => type));
  });

  test('both selectors offer every income of the list, and each choice finds its own', async () => {
    const rows = STORED.map((income) => store(income));
    const { kinds, total } = await list();
    expect(total).toBe(STORED.length);

    const found = [];
    for (const { category, incomeTypes } of kinds) {
      const ofCategory = rows.filter((row) => row.category === category);
      expect(sorted((await list({ category })).transactions)).toEqual(sorted(ofCategory));

      for (const incomeType of incomeTypes) {
        const both = await list({ category, incomeType });
        const expected = ofCategory.filter((row) => row.incomeType === incomeType);
        expect(sorted(both.transactions)).toEqual(sorted(expected));
        found.push(...both.transactions);

        const ofType = rows.filter((row) => row.incomeType === incomeType);
        expect(sorted((await list({ incomeType })).transactions)).toEqual(sorted(ofType));
      }
    }
    expect(sorted(found)).toEqual(sorted(rows));
  });

  test("a type's incomes add up to its line on the dashboard", async () => {
    const rows = STORED.map((income) => store(income));
    const { incomeByCategory } = await ctx.invoke('financial:get-summary', {
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    });
    // The dashboard takes the fees from the payments, and names an in-kind donation by its category.
    const expected = {};
    for (const row of rows.filter((r) => r.incomeType !== FEES)) {
      const line = row.incomeType === 'تبرع عيني' ? IN_KIND : row.incomeType;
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
    // The fees tab has a category of its own; the others are the ones the database holds.
    const categories = ctx.all(
      "SELECT name FROM categories WHERE type = 'INCOME' AND is_active = 1",
    );
    expect(kinds.map((kind) => kind.category).sort()).toEqual(
      [FEES, ...categories.map((c) => c.name)].sort(),
    );
  });

  test('a voided income is offered among the voided ones only', async () => {
    const zakat = store([CASH, 'زكاة', 'زكاة']);
    ctx.run("UPDATE transactions SET voided_at = '2026-10-06' WHERE id = ?", [zakat.id]);
    const cashTypes = ({ kinds }) => kinds.find((kind) => kind.category === CASH).incomeTypes;
    expect(cashTypes(await list())).not.toContain('زكاة');
    expect(cashTypes(await list({ showVoided: true }))).toContain('زكاة');
  });

  test('the expenses are offered by category, the fee refunds and older ones included', async () => {
    store(['استرجاع رسوم', 'fee_payment'], 'EXPENSE');
    store(['الإيجار', null], 'EXPENSE');
    const { kinds, transactions } = await list({ type: 'EXPENSE' });
    const categories = ctx.all(
      "SELECT name FROM categories WHERE type = 'EXPENSE' AND is_active = 1",
    );
    expect(kinds.map((kind) => kind.category).sort()).toEqual(
      [...categories.map((c) => c.name), 'استرجاع رسوم', 'الإيجار'].sort(),
    );
    expect(kinds.every((kind) => kind.incomeTypes.length === 0)).toBe(true);
    expect(transactions).toHaveLength(2);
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
