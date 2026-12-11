// Inventory handlers against a real database.
const { useRealDb } = require('./helpers/realDb');
const { registerFinancialHandlers } = require('../../src/main/handlers/financialHandlers');
const { registerInventoryHandlers } = require('../../src/main/handlers/inventoryHandlers');

const ctx = useRealDb({ register: [registerFinancialHandlers, registerInventoryHandlers] });

beforeEach(() => ctx.resetDatabase());

const CASH_ACCOUNT = 1; // 'الخزينة', seeded by migration 018

/** What «إضافة تبرع عيني» sends: the income and the item that came in. */
const donation = ({ voucher, itemName }) => ({
  transaction: {
    category: 'التبرعات العينية',
    amount: 300,
    transaction_date: '2026-10-05',
    description: JSON.stringify({ item_name: itemName, quantity: 10, unit_value: 30 }),
    payment_method: 'CASH',
    voucher_number: voucher,
    account_id: CASH_ACCOUNT,
  },
  item: {
    item_name: itemName,
    category: 'أثاث',
    quantity: 10,
    unit_value: 30,
    acquisition_date: '2026-10-05',
    acquisition_source: 'تبرع',
    condition_status: 'جديد',
    location: '',
    notes: '',
  },
});

const incomes = () =>
  ctx.all("SELECT amount FROM transactions WHERE type = 'INCOME' AND voided_at IS NULL");
const items = () => ctx.all('SELECT item_name, quantity FROM inventory_items ORDER BY id');
const cash = () =>
  ctx.get('SELECT current_balance FROM accounts WHERE id = ?', [CASH_ACCOUNT]).current_balance;

describe('inventory:add-in-kind', () => {
  test('records the income and the item together', async () => {
    const result = await ctx.invoke(
      'inventory:add-in-kind',
      donation({ voucher: 'V-1', itemName: 'كراسي' }),
    );

    expect(result.item).toEqual(expect.objectContaining({ item_name: 'كراسي', quantity: 10 }));
    expect(incomes()).toEqual([{ amount: 300 }]);
    expect(items()).toEqual([{ item_name: 'كراسي', quantity: 10 }]);
    expect(cash()).toBe(300);
  });

  test('records neither when the item cannot be added', async () => {
    await ctx.invoke('inventory:add-in-kind', donation({ voucher: 'V-1', itemName: 'كراسي' }));
    ctx.expectErrorLogs(); // the handlers log the failure
    const withoutCategory = donation({ voucher: 'V-2', itemName: 'طاولات' });
    withoutCategory.item.category = null;

    const message = await ctx.rejectionMessage(
      ctx.invoke('inventory:add-in-kind', withoutCategory),
    );

    expect(message).toMatch(/NOT NULL constraint failed: inventory_items\.category/);
    // The second income was rolled back with the item.
    expect(incomes()).toEqual([{ amount: 300 }]);
    expect(items()).toEqual([{ item_name: 'كراسي', quantity: 10 }]);
    expect(cash()).toBe(300);
  });
});

describe('in-kind donations are goods, not cash', () => {
  /** What «إضافة تبرع عيني» sends for quantity × unit value of one item. */
  const goods = ({ quantity, unitValue, ...transaction }) => {
    const sent = donation({ voucher: '', itemName: 'مصاحف' });
    const details = {
      item_name: 'مصاحف',
      category: 'كتب',
      quantity,
      unit_value: unitValue,
      condition: 'New',
      total_value: quantity * unitValue,
    };
    Object.assign(sent.transaction, {
      amount: details.total_value,
      description: JSON.stringify(details),
      ...transaction,
    });
    Object.assign(sent.item, { category: 'كتب', quantity, unit_value: unitValue });
    return sent;
  };
  const storedIncome = () =>
    ctx.get("SELECT * FROM transactions WHERE category = 'التبرعات العينية'");
  const storedItem = () =>
    ctx.get('SELECT item_name, category, quantity, unit_value, total_value FROM inventory_items');
  /** What the income list's edit form sends back for the stored donation, with `changes`. */
  const edited = (changes) => ({ ...storedIncome(), type: 'INCOME', ...changes });

  test('a donation worth more than 500 TND is recorded, without a payment method', async () => {
    // The in-kind form used to keep its hidden default method, CASH.
    await ctx.invoke(
      'inventory:add-in-kind',
      goods({ quantity: 20, unitValue: 30, payment_method: 'CASH' }),
    );

    expect(storedIncome()).toMatchObject({
      amount: 600,
      payment_method: null,
      check_number: null,
      requires_dual_signature: 0,
    });
    expect(storedItem()).toEqual({
      item_name: 'مصاحف',
      category: 'كتب',
      quantity: 20,
      unit_value: 30,
      total_value: 600,
    });
    expect(cash()).toBe(600);
  });

  test('a donation sent without any payment method is recorded', async () => {
    await ctx.invoke(
      'inventory:add-in-kind',
      goods({ quantity: 2, unitValue: 15, payment_method: null }),
    );

    expect(storedIncome()).toMatchObject({ amount: 30, payment_method: null });
  });

  test('editing its date and donor from the income list keeps the amount and the item', async () => {
    await ctx.invoke('inventory:add-in-kind', goods({ quantity: 20, unitValue: 30 }));
    const before = storedIncome();

    await ctx.invoke(
      'transactions:update',
      before.id,
      edited({ transaction_date: '2026-10-06', related_person_name: 'فاعل خير' }),
    );

    expect(storedIncome()).toMatchObject({
      amount: 600,
      description: before.description,
      transaction_date: '2026-10-06',
      related_person_name: 'فاعل خير',
      payment_method: null,
      requires_dual_signature: 0,
    });
    expect(storedItem()).toMatchObject({ quantity: 20, unit_value: 30, total_value: 600 });
    expect(cash()).toBe(600);
  });

  test('its amount, item details or category cannot be changed from the income list', async () => {
    ctx.expectErrorLogs();
    await ctx.invoke('inventory:add-in-kind', goods({ quantity: 10, unitValue: 30 }));
    const before = storedIncome();
    const details = JSON.parse(before.description);
    const LOCKED = 'التبرع العيني مرتبط بصنف في الجرد';

    const attempts = [
      edited({ amount: 30 }),
      edited({ description: JSON.stringify({ ...details, quantity: 12, total_value: 360 }) }),
      edited({ description: 'كتب' }),
      edited({ category: 'التبرعات النقدية', payment_method: 'CASH', voucher_number: 'V-9' }),
    ];
    for (const attempt of attempts) {
      expect(
        await ctx.rejectionMessage(ctx.invoke('transactions:update', before.id, attempt)),
      ).toContain(LOCKED);
    }

    expect(storedIncome()).toEqual(before);
    expect(cash()).toBe(300);
  });

  test('a cash income cannot be turned into an in-kind donation by an edit', async () => {
    ctx.expectErrorLogs();
    const added = await ctx.invoke('transactions:add', {
      type: 'INCOME',
      category: 'التبرعات النقدية',
      amount: 50,
      transaction_date: '2026-10-05',
      payment_method: 'CASH',
      voucher_number: 'V-1',
      account_id: CASH_ACCOUNT,
    });

    const message = await ctx.rejectionMessage(
      ctx.invoke('transactions:update', added.id, {
        type: 'INCOME',
        category: 'التبرعات العينية',
        amount: 50,
        transaction_date: '2026-10-05',
        description: JSON.stringify({ item_name: 'كتب', quantity: 1, unit_value: 50 }),
        payment_method: 'CASH',
        account_id: CASH_ACCOUNT,
      }),
    );

    expect(message).toContain('التبرع العيني مرتبط بصنف في الجرد');
    expect(ctx.get('SELECT category FROM transactions WHERE id = ?', [added.id]).category).toBe(
      'التبرعات النقدية',
    );
  });
});
