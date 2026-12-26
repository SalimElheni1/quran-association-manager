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

describe('cancelling an in-kind donation takes what it brought out of the stock', () => {
  const stock = () =>
    ctx.all(
      `SELECT item_name, quantity, total_value FROM inventory_items
       WHERE deleted_at IS NULL ORDER BY id`,
    );
  const give = (itemName) =>
    ctx.invoke('inventory:add-in-kind', donation({ voucher: '', itemName }));
  const cancel = ({ transaction }) => ctx.invoke('transactions:delete', transaction.id);
  /** What the inventory form sends for the stored item, with `changes`. */
  const editItem = ({ item }, changes) => ctx.invoke('inventory:update', { ...item, ...changes });
  /** A donation as it was recorded before donations were linked to their item. */
  const unlink = ({ transaction }) =>
    ctx.run(
      'UPDATE transactions SET related_entity_type = NULL, related_entity_id = NULL WHERE id = ?',
      [transaction.id],
    );

  test('its item leaves the inventory with it, and stays with the deleted ones', async () => {
    const chairs = await give('كراسي');
    const tables = await give('طاولات');

    const result = await cancel(chairs);

    expect(result).toEqual({
      id: chairs.transaction.id,
      stock: { found: true, itemName: 'كراسي', taken: 10, left: 0 },
    });
    expect(stock()).toEqual([{ item_name: 'طاولات', quantity: 10, total_value: 300 }]);
    expect(cash()).toBe(300);
    const { items: deleted } = await ctx.invoke('inventory:get', {
      showDeleted: true,
      page: 1,
      limit: 25,
    });
    expect(deleted).toEqual([
      expect.objectContaining({ id: chairs.item.id, quantity: 10, deleted_by: ctx.user.id }),
    ]);
    expect(tables.item.item_name).toBe('طاولات');
  });

  test('only the donated quantity leaves an item that holds more', async () => {
    const chairs = await give('كراسي');
    // 15 more were bought since, and the item was renamed and revalued.
    await editItem(chairs, { item_name: 'كراسي بلاستيكية', quantity: 25, unit_value: 12.5 });

    const { stock: change } = await cancel(chairs);

    expect(change).toEqual({ found: true, itemName: 'كراسي بلاستيكية', taken: 10, left: 15 });
    expect(stock()).toEqual([{ item_name: 'كراسي بلاستيكية', quantity: 15, total_value: 187.5 }]);
  });

  test('what is left of a donation partly handed out leaves, never more than there is', async () => {
    const chairs = await give('كراسي');
    await editItem(chairs, { quantity: 4 });

    const { stock: change } = await cancel(chairs);

    expect(change).toEqual({ found: true, itemName: 'كراسي', taken: 4, left: 0 });
    expect(stock()).toEqual([]);
  });

  test('an item already deleted stays deleted', async () => {
    const chairs = await give('كراسي');
    await ctx.invoke('inventory:delete', chairs.item.id);
    const before = ctx.get('SELECT * FROM inventory_items WHERE id = ?', [chairs.item.id]);

    const { stock: change } = await cancel(chairs);

    expect(change).toEqual({ found: true, itemName: 'كراسي', taken: 0, left: 0 });
    expect(ctx.get('SELECT * FROM inventory_items WHERE id = ?', [chairs.item.id])).toEqual(before);
    expect(cash()).toBe(0);
  });

  test('the donation still finds its item after an edit of its date and donor', async () => {
    const chairs = await give('كراسي');
    const stored = ctx.get('SELECT * FROM transactions WHERE id = ?', [chairs.transaction.id]);
    await ctx.invoke('transactions:update', stored.id, {
      ...stored,
      transaction_date: '2026-10-09',
      related_person_name: 'فاعل خير',
      // An older window sends no link: it is kept.
      related_entity_type: null,
      related_entity_id: null,
    });
    await editItem(chairs, { item_name: 'مقاعد' });

    await cancel(chairs);

    expect(stock()).toEqual([]);
  });

  test('a donation recorded before the link is matched by its name and the moment it was saved', async () => {
    const older = await give('كراسي');
    const other = await give('كراسي');
    // Another branch member recorded the same goods an hour before.
    for (const table of ['transactions', 'inventory_items']) {
      const { id } = table === 'transactions' ? older.transaction : older.item;
      ctx.run(`UPDATE ${table} SET created_at = datetime(created_at, '-1 hour') WHERE id = ?`, [
        id,
      ]);
    }
    unlink(older);
    unlink(other);
    await editItem(other, { quantity: 30 });

    await cancel(older);
    expect(stock()).toEqual([{ item_name: 'كراسي', quantity: 30, total_value: 900 }]);

    await cancel(other);
    expect(stock()).toEqual([{ item_name: 'كراسي', quantity: 20, total_value: 600 }]);
  });

  test("another donation's item is never taken for an older one without a link", async () => {
    const older = await give('كراسي');
    unlink(older);
    ctx.run('DELETE FROM inventory_items WHERE id = ?', [older.item.id]);
    await give('كراسي');

    const { stock: change } = await cancel(older);

    expect(change).toEqual({ found: false, itemName: 'كراسي', taken: 0, left: 0 });
    expect(stock()).toEqual([{ item_name: 'كراسي', quantity: 10, total_value: 300 }]);
  });

  test('a donation without an item, from the Excel import, is cancelled alone', async () => {
    await give('كراسي');
    const imported = await ctx.invoke('transactions:add', {
      type: 'INCOME',
      category: 'التبرعات العينية',
      amount: 80,
      transaction_date: '2026-10-05',
      description: 'كراسي',
      account_id: CASH_ACCOUNT,
    });

    const { stock: change } = await cancel({ transaction: imported });

    expect(change).toEqual({ found: false, itemName: null, taken: 0, left: 0 });
    expect(stock()).toEqual([{ item_name: 'كراسي', quantity: 10, total_value: 300 }]);
    expect(cash()).toBe(300);
  });

  test('cancelling any other income says nothing about the stock', async () => {
    await give('كراسي');
    const income = await ctx.invoke('transactions:add', {
      type: 'INCOME',
      category: 'التبرعات النقدية',
      receipt_type: 'تبرع',
      amount: 50,
      transaction_date: '2026-10-05',
      payment_method: 'CASH',
      voucher_number: 'V-1',
      account_id: CASH_ACCOUNT,
    });

    expect(await cancel({ transaction: income })).toEqual({ id: income.id });
    expect(stock()).toHaveLength(1);
  });

  test('nothing is cancelled when the stock cannot be changed', async () => {
    ctx.expectErrorLogs();
    const chairs = await give('كراسي');
    ctx.run(
      `CREATE TRIGGER stock_locked BEFORE UPDATE ON inventory_items
       BEGIN SELECT RAISE(ABORT, 'locked'); END`,
    );

    await expect(cancel(chairs)).rejects.toThrow('فشل في إلغاء العملية المالية');
    ctx.run('DROP TRIGGER stock_locked');

    expect(incomes()).toEqual([{ amount: 300 }]);
    expect(stock()).toHaveLength(1);
    expect(cash()).toBe(300);
  });
});
