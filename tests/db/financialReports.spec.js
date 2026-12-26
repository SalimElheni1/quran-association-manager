// One period seen by every financial report: the dashboard (financial:get-summary), the
// financial summary export, the Word report, the cash ledger and the two inventory reports.
// They must give the same totals, and a cash (السيولة) that leaves out donated goods and
// carries over from one month to the next.
const { useFeeWorld } = require('./helpers/feeWorld');
const { registerInventoryHandlers } = require('../../src/main/handlers/inventoryHandlers');
const {
  getFinancialSummaryData,
  getInventoryRegisterData,
} = require('../../src/main/services/financialExportService');
const { getWordReportData } = require('../../src/main/services/financialWordExportService');
const { getCashLedgerData } = require('../../src/main/services/cashLedgerExport');
const { getInventoryLedgerRows } = require('../../src/main/services/inventoryLedgerExport');

const ctx = useFeeWorld();
registerInventoryHandlers();

const OCT = { startDate: '2026-10-01', endDate: '2026-10-31' };
const NOV = { startDate: '2026-11-01', endDate: '2026-11-30' };

const income = (overrides) => ({
  type: 'INCOME',
  category: 'التبرعات النقدية',
  receipt_type: 'تبرع',
  payment_method: 'CASH',
  account_id: 1,
  ...overrides,
});

/** What «إضافة تبرع عيني» in the inventory tab sends. */
const inKindFromInventoryTab = ({ date, name, quantity, unitValue }) => ({
  transaction: {
    type: 'INCOME',
    category: 'التبرعات العينية',
    amount: quantity * unitValue,
    transaction_date: date,
    description: JSON.stringify({
      item_name: name,
      category: 'أثاث',
      quantity,
      unit_value: unitValue,
      condition: 'New',
      total_value: quantity * unitValue,
    }),
    payment_method: 'CASH',
    voucher_number: '',
    account_id: 1,
  },
  item: {
    item_name: name,
    category: 'أثاث',
    quantity,
    unit_value: unitValue,
    acquisition_date: date,
    acquisition_source: 'تبرع',
    condition_status: 'New',
  },
});

/**
 * September: a cash donation of 500 and donated goods worth 200.
 * October: cash donations of 100 and 50 (the second without a receipt type), donated chairs
 * worth 300 from the inventory tab and books worth 50 from the income form (which stores the
 * quantity and unit value as text), an expense of 40 and a fee payment of 25 on the 31st.
 */
async function buildPeriod() {
  ctx.today(2026, 9, 10);
  await ctx.branchFees(0, 200);
  const { classId } = await ctx.groupWithClass();
  const student = await ctx.addStudent({ class_ids: [classId] });

  await ctx.invoke(
    'transactions:add',
    income({ amount: 500, transaction_date: '2026-09-10', voucher_number: 'S-1' }),
  );
  await ctx.invoke(
    'inventory:add-in-kind',
    inKindFromInventoryTab({ date: '2026-09-15', name: 'مصاحف', quantity: 10, unitValue: 20 }),
  );

  ctx.today(2026, 10, 5);
  await ctx.invoke(
    'transactions:add',
    income({ amount: 100, transaction_date: '2026-10-05', voucher_number: 'V-1' }),
  );
  await ctx.invoke(
    'transactions:add',
    income({ amount: 50, transaction_date: '2026-10-06', voucher_number: 'V-2', receipt_type: '' }),
  );
  await ctx.invoke(
    'inventory:add-in-kind',
    inKindFromInventoryTab({ date: '2026-10-07', name: 'كراسي', quantity: 10, unitValue: 30 }),
  );
  await ctx.invoke('transactions:add', {
    type: 'INCOME',
    category: 'التبرعات العينية',
    amount: 50,
    transaction_date: '2026-10-07',
    description: JSON.stringify({
      item_name: 'كتب تفسير',
      category: 'كتب',
      quantity: '4',
      unit_value: '12.5',
      condition: 'Good',
      total_value: 50,
    }),
    payment_method: 'CASH',
    voucher_number: 'K-1',
    account_id: 1,
    related_person_name: 'فاعل خير',
  });
  await ctx.invoke('transactions:add', {
    type: 'EXPENSE',
    category: 'كراء وفواتير',
    amount: 40,
    transaction_date: '2026-10-08',
    payment_method: 'CASH',
    voucher_number: 'E-1',
    account_id: 1,
  });
  await ctx.invoke('inventory:add', {
    item_name: 'سبورات',
    category: 'أثاث',
    quantity: 20,
    unit_value: 12.25,
    acquisition_date: '2026-10-09',
    acquisition_source: 'شراء',
    condition_status: 'Good',
  });

  ctx.today(2026, 10, 31);
  await ctx.pay(student, 25, { receipt_number: 'F-1' });
  jest.useRealTimers();
}

describe('financial reports of one period', () => {
  test('the dashboard and the reports give the same totals, and the same cash without goods', async () => {
    await buildPeriod();

    const dashboard = await ctx.invoke('financial:get-summary', OCT);
    expect(dashboard).toMatchObject({ totalIncome: 525, totalExpenses: 40 });

    // Cash: 500 before October, then 100 + 50 + 25 in and 40 out. Goods (350) are income
    // but not cash.
    const cash = { inKindIncome: 350, openingCash: 500, closingCash: 635 };

    const summary = await getFinancialSummaryData(OCT);
    expect(summary).toMatchObject({ totalIncome: 525, totalExpenses: 40, ...cash });
    // A cash donation without a receipt type is a «تبرع», as on the dashboard.
    expect(summary.income).toEqual(
      expect.arrayContaining([
        { label: 'تبرع', total: 150 },
        { label: 'التبرعات العينية', total: 350 },
        { label: 'رسوم الطلاب', total: 25 },
      ]),
    );
    expect(summary.income).toHaveLength(3);
    expect(summary.expenses).toEqual([{ label: 'كراء وفواتير', total: 40 }]);

    const word = await getWordReportData(OCT);
    expect(word).toMatchObject({ totalIncome: 525, totalExpenses: 40, ...cash });
    // The fee paid on the period's last day counts.
    expect(word.incomeSources).toContain('رسوم الطلاب');

    const october = await getCashLedgerData(OCT);
    expect(october.openingCash).toBe(500);
    expect(october.rows).toEqual([
      {
        date: '2026-10-05',
        label: 'تبرع',
        type: 'INCOME',
        amount: 100,
        balance: 600,
        vouchers: ['V-1'],
      },
      {
        date: '2026-10-06',
        label: 'تبرع',
        type: 'INCOME',
        amount: 50,
        balance: 650,
        vouchers: ['V-2'],
      },
      {
        date: '2026-10-08',
        label: 'كراء وفواتير',
        type: 'EXPENSE',
        amount: 40,
        balance: 610,
        vouchers: ['E-1'],
      },
      {
        date: '2026-10-31',
        label: 'رسوم الطلاب',
        type: 'INCOME',
        amount: 25,
        balance: 635,
        vouchers: ['F-1'],
      },
    ]);
    expect(october.closingCash).toBe(635);
    // November opens with what October closed with.
    const november = await getCashLedgerData(NOV);
    expect(november).toMatchObject({ openingCash: 635, rows: [], closingCash: 635 });
  });

  test('every report names money by its type, and goods as goods, whatever type they were imported with', async () => {
    const store = (category, receiptType, amount) =>
      ctx.run(
        `INSERT INTO transactions (type, category, receipt_type, amount, transaction_date, account_id)
         VALUES ('INCOME', ?, ?, ?, '2026-10-05', 1)`,
        [category, receiptType, amount],
      );
    store('التبرعات النقدية', 'انخراط', 50);
    store('التبرعات النقدية', 'نشاط', 70);
    store('التبرعات العينية', 'زكاة', 300); // the Excel import of 1.1.0 to 1.4.2 took any type
    const lines = { انخراط: 50, نشاط: 70, 'التبرعات العينية': 300 };

    const dashboard = await ctx.invoke('financial:get-summary', OCT);
    expect(
      Object.fromEntries(dashboard.incomeByCategory.map((line) => [line.category, line.total])),
    ).toEqual(lines);
    const summary = await getFinancialSummaryData(OCT);
    expect(Object.fromEntries(summary.income.map((line) => [line.label, line.total]))).toEqual(
      lines,
    );
    // No money was donated: the Word report does not say so.
    const word = await getWordReportData(OCT);
    expect(word.incomeSources.sort()).toEqual(Object.keys(lines).sort());
    const ledger = await getCashLedgerData(OCT);
    expect(ledger.rows.map((row) => row.label)).toEqual(['انخراط', 'نشاط']);
  });

  test('the inventory reports keep unit values to the millime and list the donations entered on the income form', async () => {
    await buildPeriod();

    const ledger = await getInventoryLedgerRows();
    expect(ledger.find((row) => row.name === 'سبورات')).toMatchObject({
      unitValue: 12.25,
      quantity: 20,
      value: 245,
    });

    const register = await getInventoryRegisterData(OCT);
    expect(register.items.find((row) => row.name === 'سبورات')).toMatchObject({
      unitValue: 12.25,
      totalValue: 245,
    });
    // Both October donations, the one from the income form (quantity and unit value stored as
    // text) included.
    expect(register.donations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'كراسي', quantity: 10, unitValue: 30, totalValue: 300 }),
        expect.objectContaining({
          name: 'كتب تفسير',
          quantity: 4,
          unitValue: 12.5,
          totalValue: 50,
          donor: 'فاعل خير',
        }),
      ]),
    );
    expect(register.donations).toHaveLength(2);
  });
});
