const fs = require('fs');
const { useRealDb } = require('./helpers/realDb');
const { addStudent } = require('./helpers/fixtures');
const { registerFinancialHandlers } = require('../../src/main/handlers/financialHandlers');
const { recomputeAccountBalances } = require('../../src/main/services/finance/accounts');
const { registerStudentHandlers } = require('../../src/main/handlers/studentHandlers');
const { registerStudentFeeHandlers } = require('../../src/main/handlers/studentFeeHandlers');

const ctx = useRealDb({
  register: [registerFinancialHandlers, registerStudentHandlers, registerStudentFeeHandlers],
});

beforeEach(() => ctx.resetDatabase());

const CASH_ACCOUNT = 1; // 'الخزينة', seeded by migration 018

const income = (overrides = {}) => ({
  type: 'INCOME',
  category: 'التبرعات النقدية',
  amount: 100,
  transaction_date: '2026-10-05',
  description: 'تبرع',
  payment_method: 'CASH',
  voucher_number: 'V-1',
  account_id: CASH_ACCOUNT,
  ...overrides,
});

const expense = (overrides = {}) =>
  income({ type: 'EXPENSE', category: 'كراء', description: 'كراء المقر', ...overrides });

const balance = () =>
  ctx.get('SELECT current_balance FROM accounts WHERE id = ?', [CASH_ACCOUNT]).current_balance;
const stored = (id) => ctx.get('SELECT * FROM transactions WHERE id = ?', [id]);
const transactionCount = () => ctx.get('SELECT COUNT(*) AS n FROM transactions').n;
const listedIds = async (filters) =>
  (await ctx.invoke('transactions:get', filters)).map((transaction) => transaction.id);

const OCTOBER = { startDate: '2026-10-01', endDate: '2026-10-31' };

describe('transactions: add', () => {
  test('an income is stored with its matricule and author, and adds to the account balance', async () => {
    const added = await ctx.invoke('transactions:add', income({ amount: 120.5 }));

    expect(stored(added.id)).toMatchObject({
      matricule: 'I-2026-001',
      type: 'INCOME',
      category: 'التبرعات النقدية',
      amount: 120.5,
      transaction_date: '2026-10-05',
      payment_method: 'CASH',
      voucher_number: 'V-1',
      account_id: CASH_ACCOUNT,
      created_by_user_id: ctx.user.id,
      requires_dual_signature: 0,
      voided_at: null,
    });
    expect(balance()).toBe(120.5);
  });

  test('incomes and expenses are numbered separately per year, and an expense lowers the balance', async () => {
    const first = await ctx.invoke('transactions:add', income({ voucher_number: 'V-1' }));
    const second = await ctx.invoke('transactions:add', income({ voucher_number: 'V-2' }));
    const spent = await ctx.invoke(
      'transactions:add',
      expense({ amount: 30, voucher_number: 'E-1' }),
    );

    expect([first, second, spent].map((t) => stored(t.id).matricule)).toEqual([
      'I-2026-001',
      'I-2026-002',
      'E-2026-001',
    ]);
    expect(balance()).toBe(170);
  });

  test('cash over 500 is refused and nothing is recorded', async () => {
    ctx.expectErrorLogs();

    await expect(ctx.invoke('transactions:add', income({ amount: 500.01 }))).rejects.toThrow(
      'المبالغ التي تتجاوز 500 دينار يجب أن تكون عبر شيك أو تحويل بنكي',
    );

    expect(transactionCount()).toBe(0);
    expect(balance()).toBe(0);
  });

  test('exactly 500 in cash is accepted', async () => {
    await ctx.invoke('transactions:add', income({ amount: 500 }));

    expect(balance()).toBe(500);
  });

  test('more than 500 by cheque is accepted and flagged for a second signature', async () => {
    const added = await ctx.invoke(
      'transactions:add',
      income({ amount: 800, payment_method: 'CHECK', check_number: 'CH-9' }),
    );

    expect(stored(added.id)).toMatchObject({ check_number: 'CH-9', requires_dual_signature: 1 });
    expect(balance()).toBe(800);
  });

  test('a transaction with invalid data is refused and nothing is recorded', async () => {
    await expect(ctx.invoke('transactions:add', income({ amount: -5 }))).rejects.toThrow(
      'بيانات غير صالحة',
    );
    await expect(ctx.invoke('transactions:add', income({ voucher_number: '' }))).rejects.toThrow(
      'بيانات غير صالحة',
    );

    expect(transactionCount()).toBe(0);
  });

  test('only a logged-in user with a finance role can record money', async () => {
    await expect(ctx.invokeWithoutSession('transactions:add', income())).rejects.toThrow(
      'مطلوب تسجيل الدخول.',
    );
    await expect(ctx.invokeAs(['SessionSupervisor'], 'transactions:add', income())).rejects.toThrow(
      'غير مسموح به.',
    );

    const added = await ctx.invokeAs(['FinanceManager'], 'transactions:add', income());
    expect(stored(added.id).amount).toBe(100);
    expect(transactionCount()).toBe(1);
  });
});

describe('transactions: numbers', () => {
  // A row as an older version, an import or a restore may have left it.
  const insertIncome = (matricule, voucher) =>
    ctx.run(
      `INSERT INTO transactions
         (matricule, type, category, amount, transaction_date, payment_method, voucher_number, account_id)
       VALUES (?, 'INCOME', 'التبرعات النقدية', 1, '2026-10-01', 'CASH', ?, 1)`,
      [matricule, voucher],
    );

  test('an income turned into an expense keeps its number, and the next income takes the following one', async () => {
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-1' }));
    const corrected = await ctx.invoke('transactions:add', income({ voucher_number: 'V-2' }));
    await ctx.invoke('transactions:update', corrected.id, expense({ voucher_number: 'V-2' }));

    const next = await ctx.invoke('transactions:add', income({ voucher_number: 'V-3' }));
    const nextExpense = await ctx.invoke('transactions:add', expense({ voucher_number: 'E-1' }));

    expect(stored(corrected.id)).toMatchObject({ type: 'EXPENSE', matricule: 'I-2026-002' });
    expect(stored(next.id).matricule).toBe('I-2026-003');
    expect(stored(nextExpense.id).matricule).toBe('E-2026-001');
  });

  test('the next number follows the highest number of the year, not the last row written', async () => {
    insertIncome('I-2026-999', 'OLD-1');
    insertIncome('I-2026-1000', 'OLD-2');
    insertIncome('I-2026-998', 'OLD-3'); // written last, numbered lower (a back-dated import)

    const next = await ctx.invoke('transactions:add', income({ voucher_number: 'V-1' }));

    expect(stored(next.id).matricule).toBe('I-2026-1001');
  });
});

describe('transactions: the account', () => {
  const UNKNOWN_ACCOUNT = 'الحساب المحدد غير موجود أو غير مفعّل.';
  const CLOSED_ACCOUNT = 5;
  beforeEach(() =>
    ctx.run("INSERT INTO accounts (id, name, type, is_active) VALUES (?, 'حساب مغلق', 'BANK', 0)", [
      CLOSED_ACCOUNT,
    ]),
  );

  test('money cannot be booked to an account that does not exist or is closed', async () => {
    ctx.expectErrorLogs();

    await expect(ctx.invoke('transactions:add', income({ account_id: 999 }))).rejects.toThrow(
      UNKNOWN_ACCOUNT,
    );
    await expect(
      ctx.invoke('transactions:add', income({ account_id: CLOSED_ACCOUNT })),
    ).rejects.toThrow(UNKNOWN_ACCOUNT);

    expect(transactionCount()).toBe(0);
  });

  test('a transaction cannot be moved to an account that does not exist, and stays where it was', async () => {
    ctx.expectErrorLogs();
    const added = await ctx.invoke('transactions:add', income({ amount: 80 }));

    await expect(
      ctx.invoke('transactions:update', added.id, income({ amount: 80, account_id: 4242 })),
    ).rejects.toThrow(UNKNOWN_ACCOUNT);
    await expect(
      ctx.invoke(
        'transactions:update',
        added.id,
        income({ amount: 80, account_id: CLOSED_ACCOUNT }),
      ),
    ).rejects.toThrow(UNKNOWN_ACCOUNT);

    expect(stored(added.id).account_id).toBe(CASH_ACCOUNT);
    expect(balance()).toBe(80);
  });

  test('a transaction already on an account closed since can still be corrected', async () => {
    const added = await ctx.invoke('transactions:add', income({ amount: 80 }));
    ctx.run('UPDATE accounts SET is_active = 0 WHERE id = ?', [CASH_ACCOUNT]);

    await ctx.invoke('transactions:update', added.id, income({ amount: 80, description: 'تصحيح' }));

    expect(stored(added.id).description).toBe('تصحيح');
  });
});

describe('transactions: voucher numbers', () => {
  const DUPLICATE = 'رقم الوصل موجود مسبقاً. الرجاء استخدام رقم آخر';

  test('a voucher number already used by another income is refused and the balance is unchanged', async () => {
    ctx.expectErrorLogs();
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-7' }));

    await expect(
      ctx.invoke('transactions:add', income({ voucher_number: 'V-7', amount: 40 })),
    ).rejects.toThrow(DUPLICATE);

    expect(transactionCount()).toBe(1);
    expect(balance()).toBe(100);
  });

  test('an income and an expense may carry the same voucher number', async () => {
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-8' }));

    await ctx.invoke('transactions:add', expense({ voucher_number: 'V-8', amount: 10 }));

    expect(ctx.get("SELECT COUNT(*) AS n FROM transactions WHERE voucher_number = 'V-8'").n).toBe(
      2,
    );
  });

  test('the voucher number of a voided transaction can be used again', async () => {
    const voided = await ctx.invoke('transactions:add', income({ voucher_number: 'V-9' }));
    await ctx.invoke('transactions:delete', voided.id);

    const corrected = await ctx.invoke(
      'transactions:add',
      income({ voucher_number: 'V-9', amount: 90 }),
    );

    expect(stored(corrected.id).voucher_number).toBe('V-9');
    expect(stored(voided.id).voucher_number).toBe('V-9');
  });

  test('editing a transaction onto a voucher number in use is refused and the edit is undone', async () => {
    ctx.expectErrorLogs();
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-10' }));
    const other = await ctx.invoke(
      'transactions:add',
      income({ voucher_number: 'V-11', amount: 50 }),
    );

    await expect(
      ctx.invoke('transactions:update', other.id, income({ voucher_number: 'V-10', amount: 70 })),
    ).rejects.toThrow(DUPLICATE);

    expect(stored(other.id)).toMatchObject({ voucher_number: 'V-11', amount: 50 });
    expect(balance()).toBe(150);
  });
});

describe('transactions: update', () => {
  test('changing the amount moves the account balance by the difference', async () => {
    const added = await ctx.invoke('transactions:add', income({ amount: 100 }));

    await ctx.invoke('transactions:update', added.id, income({ amount: 260, description: 'معدل' }));

    expect(stored(added.id)).toMatchObject({ amount: 260, description: 'معدل' });
    expect(balance()).toBe(260);
  });

  test('turning an income into an expense reverses it and applies the expense', async () => {
    const added = await ctx.invoke('transactions:add', income({ amount: 100 }));

    await ctx.invoke('transactions:update', added.id, expense({ amount: 100 }));

    expect(stored(added.id).type).toBe('EXPENSE');
    expect(balance()).toBe(-100);
  });

  test('an edit to more than 500 in cash is refused and the transaction is unchanged', async () => {
    ctx.expectErrorLogs();
    const added = await ctx.invoke('transactions:add', income({ amount: 100 }));

    await expect(
      ctx.invoke('transactions:update', added.id, income({ amount: 501 })),
    ).rejects.toThrow('المبالغ التي تتجاوز 500 دينار');

    expect(stored(added.id).amount).toBe(100);
    expect(balance()).toBe(100);
  });

  test('a cash transaction over 500 recorded earlier can be corrected while its amount and method stay', async () => {
    ctx.expectErrorLogs();
    // Recorded before the 500 rule, as older versions and the student fees tab allowed.
    ctx.run(
      `INSERT INTO transactions
         (matricule, type, category, amount, transaction_date, payment_method, voucher_number, account_id)
       VALUES ('I-2026-001', 'INCOME', 'التبرعات النقدية', 800, '2026-10-05', 'CASH', 'V-OLD', 1)`,
    );
    const { id } = ctx.get("SELECT id FROM transactions WHERE voucher_number = 'V-OLD'");

    await ctx.invoke(
      'transactions:update',
      id,
      income({ amount: 800, voucher_number: 'V-OLD', description: 'تصحيح' }),
    );
    expect(stored(id)).toMatchObject({ amount: 800, payment_method: 'CASH', description: 'تصحيح' });

    await expect(
      ctx.invoke('transactions:update', id, income({ amount: 900, voucher_number: 'V-OLD' })),
    ).rejects.toThrow('المبالغ التي تتجاوز 500 دينار');
    expect(stored(id).amount).toBe(800);
  });
});

describe('transactions: void', () => {
  test('a voided transaction is kept with who voided it and when, and its amount leaves the balance', async () => {
    const kept = await ctx.invoke(
      'transactions:add',
      income({ voucher_number: 'V-1', amount: 70 }),
    );
    const voided = await ctx.invoke(
      'transactions:add',
      income({ voucher_number: 'V-2', amount: 30 }),
    );

    expect(await ctx.invoke('transactions:delete', voided.id)).toEqual({ id: voided.id });

    const row = stored(voided.id);
    expect(row).toMatchObject({ amount: 30, voided_by: ctx.user.id });
    expect(row.voided_at).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(balance()).toBe(70);
    expect(await listedIds()).toEqual([kept.id]);
    expect(await listedIds({ showVoided: true })).toEqual([voided.id]);
  });

  test('a transaction cannot be voided twice or edited once voided', async () => {
    ctx.expectErrorLogs();
    const added = await ctx.invoke('transactions:add', income());
    await ctx.invoke('transactions:delete', added.id);

    await expect(ctx.invoke('transactions:delete', added.id)).rejects.toThrow(
      'هذه العملية ملغاة بالفعل.',
    );
    await expect(
      ctx.invoke('transactions:update', added.id, income({ amount: 5 })),
    ).rejects.toThrow('لا يمكن تعديل عملية ملغاة.');
    expect(balance()).toBe(0);
    expect(stored(added.id).amount).toBe(100);
  });

  test('two voids of the same transaction at once take its amount out of the balance once', async () => {
    ctx.expectErrorLogs();
    const added = await ctx.invoke('transactions:add', income({ amount: 70 }));

    const results = await Promise.allSettled([
      ctx.invoke('transactions:delete', added.id),
      ctx.invoke('transactions:delete', added.id),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((result) => result.status === 'rejected').reason.message).toBe(
      'هذه العملية ملغاة بالفعل.',
    );
    expect(balance()).toBe(0);
  });

  test('voided money is left out of the summary, the earliest date and the reconciled balance', async () => {
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-1', amount: 200 }));
    await ctx.invoke('transactions:add', expense({ voucher_number: 'E-1', amount: 50 }));
    const voidedIncome = await ctx.invoke(
      'transactions:add',
      income({ voucher_number: 'V-2', amount: 400, transaction_date: '2026-10-01' }),
    );
    const voidedExpense = await ctx.invoke(
      'transactions:add',
      expense({ voucher_number: 'E-2', amount: 25 }),
    );
    await ctx.invoke('transactions:delete', voidedIncome.id);
    await ctx.invoke('transactions:delete', voidedExpense.id);

    const summary = await ctx.invoke('financial:get-summary', OCTOBER);

    expect(summary).toMatchObject({
      totalIncome: 200,
      totalExpenses: 50,
      balance: 150,
      transactionCount: 2,
    });
    expect(summary.recentTransactions.map((t) => t.id)).not.toContain(voidedIncome.id);
    expect(await ctx.invoke('transactions:get-earliest-date')).toEqual({ date: '2026-10-05' });

    ctx.run('UPDATE accounts SET current_balance = 9999 WHERE id = ?', [CASH_ACCOUNT]);
    // The recompute the app runs at every start.
    await recomputeAccountBalances();
    expect(balance()).toBe(150);
  });

  test('the start-up recompute leaves out an amount stored as text it cannot read, with a warning, and never empties the balance', async () => {
    // As older Excel imports stored them: '12.5' is read, '600,5' is not.
    const insert = (type, amount, voucher) =>
      ctx.run(
        `INSERT INTO transactions (type, category, amount, transaction_date, payment_method, voucher_number, account_id)
         VALUES (?, 'مداخيل أخرى', ?, '2026-10-05', 'CASH', ?, 1)`,
        [type, amount, voucher],
      ).lastInsertRowid;
    insert('INCOME', 100, 'V-1');
    const unreadable = insert('INCOME', '600,5', 'V-2');
    insert('INCOME', '12.5', 'V-3');
    insert('EXPENSE', 50, 'E-1');

    // What the logger writes to its file (in the tests, as when packaged, warnings go only there).
    const logged = [];
    const logFile = jest
      .spyOn(fs, 'appendFileSync')
      .mockImplementation((_file, line) => logged.push(String(line)));
    try {
      await recomputeAccountBalances();
    } finally {
      logFile.mockRestore();
    }

    expect(balance()).toBe(62.5);
    const warnings = logged.filter((line) => line.includes('[WARN]')).join('');
    expect(warnings).toContain(`transaction ${unreadable} `);
    expect(warnings).not.toContain('600,5');
  });
});

describe('financial summary', () => {
  test('the summary totals the period by category and leaves other periods out', async () => {
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-1', amount: 100 }));
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-2', amount: 50 }));
    await ctx.invoke(
      'transactions:add',
      income({
        voucher_number: 'V-3',
        amount: 999,
        transaction_date: '2026-11-02',
        payment_method: 'TRANSFER',
      }),
    );
    await ctx.invoke('transactions:add', expense({ voucher_number: 'E-1', amount: 40 }));

    const summary = await ctx.invoke('financial:get-summary', OCTOBER);

    expect(summary.totalIncome).toBe(150);
    expect(summary.totalExpenses).toBe(40);
    expect(summary.incomeByCategory).toEqual([{ category: 'تبرع', total: 150, count: 2 }]);
    expect(summary.expensesByCategory).toEqual([{ category: 'كراء', total: 40, count: 1 }]);
  });

  test('a cash donation saved with an empty receipt type is counted as «تبرع»', async () => {
    const typed = await ctx.invoke('transactions:add', income({ voucher_number: 'V-1' }));
    const untyped = await ctx.invoke(
      'transactions:add',
      income({ voucher_number: 'V-2', amount: 30 }),
    );
    ctx.run("UPDATE transactions SET receipt_type = 'تبرع' WHERE id = ?", [typed.id]);
    ctx.run("UPDATE transactions SET receipt_type = '' WHERE id = ?", [untyped.id]);

    const summary = await ctx.invoke('financial:get-summary', OCTOBER);

    expect(summary.incomeByCategory).toEqual([{ category: 'تبرع', total: 130, count: 2 }]);
  });

  test('a summary that cannot be read fails instead of showing zeros', async () => {
    ctx.expectErrorLogs();
    await ctx.invoke('transactions:add', income());
    ctx.run('ALTER TABLE student_payments RENAME TO student_payments_unreadable');

    expect(await ctx.rejectionMessage(ctx.invoke('financial:get-summary', OCTOBER))).toContain(
      'تعذر تحميل الملخص المالي',
    );
  });
});

describe('transactions: list', () => {
  const novemberTenth = { voucher_number: 'V-2', transaction_date: '2026-11-10' };

  test('a date filter with only a start date keeps what comes from that day on', async () => {
    await ctx.invoke('transactions:add', income({ voucher_number: 'V-1' }));
    const later = await ctx.invoke('transactions:add', income(novemberTenth));

    expect(await listedIds({ startDate: '2026-11-01' })).toEqual([later.id]);
  });

  test('a date filter with only an end date keeps what came until that day', async () => {
    const earlier = await ctx.invoke('transactions:add', income({ voucher_number: 'V-1' }));
    await ctx.invoke('transactions:add', income(novemberTenth));

    expect(await listedIds({ endDate: '2026-10-31' })).toEqual([earlier.id]);
  });

  test('a list that cannot be read fails instead of looking empty', async () => {
    ctx.expectErrorLogs();
    await ctx.invoke('transactions:add', income());
    ctx.run('ALTER TABLE accounts RENAME TO accounts_unreadable');

    expect(
      await ctx.rejectionMessage(
        ctx.invoke('transactions:get', { type: 'INCOME', page: 1, limit: 25 }),
      ),
    ).toContain('تعذر تحميل العمليات المالية');
  });
});

describe('fee payments in the ledger', () => {
  const FEE_LINKED = 'هذه العملية مرتبطة برسوم الطلاب';

  async function studentWithPayment(amount, paymentMethod = 'CASH') {
    ctx.setSettings({ annual_fee: Math.max(amount, 60), standard_monthly_fee: 0 });
    const studentId = await addStudent(ctx);
    const payment = await ctx.invoke('student-fees:recordPayment', {
      student_id: studentId,
      amount,
      payment_method: paymentMethod,
      receipt_number: 'R-100',
    });
    return { studentId, payment };
  }

  // What the edit form sends back for a stored transaction, with the given changes.
  const ledgerEdit = (transaction, changes = {}) => ({
    type: transaction.type,
    category: transaction.category,
    amount: transaction.amount,
    transaction_date: transaction.transaction_date,
    description: transaction.description,
    payment_method: transaction.payment_method,
    check_number: transaction.check_number,
    voucher_number: transaction.voucher_number,
    account_id: transaction.account_id,
    related_person_name: transaction.related_person_name,
    related_entity_type: transaction.related_entity_type,
    related_entity_id: transaction.related_entity_id,
    receipt_type: transaction.receipt_type,
    ...changes,
  });

  test('the receipt number, method, student and receipt type of a fee payment stay as the fees tab recorded them', async () => {
    ctx.expectErrorLogs();
    ctx.quietLogs();
    const { payment } = await studentWithPayment(60);
    const transaction = stored(payment.transaction_id);

    for (const change of [
      { voucher_number: 'R-999' },
      { payment_method: 'TRANSFER' },
      { payment_method: 'CHECK', check_number: 'CH-1' },
      { related_entity_id: transaction.related_entity_id + 1 },
      { related_entity_type: '' },
      { receipt_type: '' },
    ]) {
      await expect(
        ctx.invoke('transactions:update', transaction.id, ledgerEdit(transaction, change)),
      ).rejects.toThrow(FEE_LINKED);
    }

    expect(stored(transaction.id)).toEqual(transaction);
  });

  test('the description of a fee payment can be corrected, even one paid over 500 in cash', async () => {
    ctx.quietLogs();
    // Paid over 500 in cash before fee payments followed the cash rule: recorded by transfer,
    // then made what an old payment looks like.
    const { payment } = await studentWithPayment(600, 'TRANSFER');
    ctx.run("UPDATE transactions SET payment_method = 'CASH' WHERE id = ?", [
      payment.transaction_id,
    ]);
    ctx.run("UPDATE student_payments SET payment_method = 'CASH' WHERE id = ?", [payment.id]);
    const transaction = stored(payment.transaction_id);

    await ctx.invoke(
      'transactions:update',
      transaction.id,
      ledgerEdit(transaction, { description: 'رسوم السنة كاملة', related_person_name: 'الولي' }),
    );

    expect(stored(transaction.id)).toMatchObject({
      description: 'رسوم السنة كاملة',
      related_person_name: 'الولي',
      amount: 600,
      payment_method: 'CASH',
      voucher_number: 'R-100',
    });
    expect(balance()).toBe(600);
  });

  test('a fee refund stays linked to its payment: its receipt type cannot be cleared and it is not voided on its own', async () => {
    ctx.expectErrorLogs();
    ctx.quietLogs();
    const { payment } = await studentWithPayment(60);
    await ctx.invoke('student-fees:refundPayment', { paymentId: payment.id });
    const refund = ctx.get("SELECT * FROM transactions WHERE category = 'استرجاع رسوم'");

    await expect(
      ctx.invoke(
        'transactions:update',
        refund.id,
        ledgerEdit(refund, { voucher_number: 'RF-1', receipt_type: '' }),
      ),
    ).rejects.toThrow(FEE_LINKED);
    expect(stored(refund.id)).toEqual(refund);

    // A refund whose receipt type an earlier version let be cleared is still one.
    ctx.run('UPDATE transactions SET receipt_type = NULL WHERE id = ?', [refund.id]);
    await expect(ctx.invoke('transactions:delete', refund.id)).rejects.toThrow(FEE_LINKED);
    expect(stored(refund.id).voided_at).toBeNull();
    expect(balance()).toBe(0);
  });

  test('the description of a fee refund, which has no receipt number, can be corrected', async () => {
    ctx.quietLogs();
    const { payment } = await studentWithPayment(60);
    await ctx.invoke('student-fees:refundPayment', { paymentId: payment.id });
    const refund = ctx.get("SELECT * FROM transactions WHERE category = 'استرجاع رسوم'");
    expect(refund.voucher_number).toBeNull();

    await ctx.invoke(
      'transactions:update',
      refund.id,
      ledgerEdit(refund, { description: 'استرجاع بطلب من الولي' }),
    );

    expect(stored(refund.id)).toMatchObject({
      description: 'استرجاع بطلب من الولي',
      amount: 60,
      voucher_number: null,
    });
    expect(balance()).toBe(0);
  });

  test('a fee payment counts once in the summary, as student fees', async () => {
    ctx.quietLogs();
    await studentWithPayment(60);
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const summary = await ctx.invoke('financial:get-summary', { startDate: day, endDate: day });

    expect(summary.totalIncome).toBe(60);
    expect(summary.incomeByCategory).toEqual([{ category: 'رسوم الطلاب', total: 60, count: 1 }]);
    expect(balance()).toBe(60);
  });

  test('the amount of a fee payment cannot be edited from the ledger', async () => {
    ctx.expectErrorLogs();
    ctx.quietLogs();
    const { payment } = await studentWithPayment(60);
    const transaction = stored(payment.transaction_id);

    await expect(
      ctx.invoke('transactions:update', transaction.id, {
        type: 'INCOME',
        category: transaction.category,
        amount: 10,
        transaction_date: transaction.transaction_date,
        payment_method: 'CASH',
        voucher_number: 'R-100',
        account_id: CASH_ACCOUNT,
      }),
    ).rejects.toThrow('هذه العملية مرتبطة برسوم الطلاب');

    expect(stored(transaction.id).amount).toBe(60);
  });

  test('voiding a fee payment from the ledger voids the payment and reopens the charge', async () => {
    ctx.quietLogs();
    const { studentId, payment } = await studentWithPayment(60);

    await ctx.invoke('transactions:delete', payment.transaction_id);

    expect(
      ctx.get('SELECT voided_at FROM student_payments WHERE id = ?', [payment.id]).voided_at,
    ).not.toBeNull();
    expect(stored(payment.transaction_id).voided_at).not.toBeNull();
    expect(
      ctx.get(
        "SELECT status, amount_paid FROM student_fee_charges WHERE student_id = ? AND fee_type = 'ANNUAL'",
        [studentId],
      ),
    ).toEqual({ status: 'UNPAID', amount_paid: 0 });
    expect(balance()).toBe(0);
  });
});

describe("transactions: the donor's ID card number", () => {
  test('the ID card number given with a transaction is recorded, and can be corrected or removed', async () => {
    const added = await ctx.invoke(
      'transactions:add',
      income({ related_person_name: 'فاعل خير', donor_cin: '01234567' }),
    );
    expect(stored(added.id).donor_cin).toBe('01234567');

    await ctx.invoke('transactions:update', added.id, income({ donor_cin: '07654321' }));
    expect(stored(added.id).donor_cin).toBe('07654321');

    await ctx.invoke('transactions:update', added.id, income({ donor_cin: '' }));
    expect(stored(added.id).donor_cin).toBeNull();
  });

  test('an ID card number that is not 8 digits is refused', async () => {
    await expect(ctx.invoke('transactions:add', income({ donor_cin: '1234' }))).rejects.toThrow(
      'رقم بطاقة التعريف الوطنية يجب أن يتكون من 8 أرقام.',
    );

    expect(transactionCount()).toBe(0);
  });
});
