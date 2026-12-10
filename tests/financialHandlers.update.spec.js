// tests/financialHandlers.update.spec.js

jest.mock('electron', () => ({
  ipcMain: { handle: jest.fn() },
  BrowserWindow: {
    getAllWindows: jest.fn(() => []),
  },
}));
jest.mock('../src/main/logger');
jest.mock('../src/db/db');

const db = require('../src/db/db');

// The account lookup of an add or update (accounts.is_active).
const ACTIVE_ACCOUNT = { is_active: 1 };

describe('handleUpdateTransaction - balance sign on type change', () => {
  let handleUpdateTransaction;

  beforeEach(() => {
    jest.clearAllMocks();
    const financialHandlers = require('../src/main/handlers/financialHandlers');
    handleUpdateTransaction = financialHandlers.handleUpdateTransaction;
  });

  it('should persist the new type and re-apply the balance using the validated type', async () => {
    // Old transaction: EXPENSE 100 on account 1 -> edited to INCOME 100
    db.getQuery
      .mockResolvedValueOnce({ id: 1, account_id: 1, type: 'EXPENSE', amount: 100 })
      .mockResolvedValueOnce(undefined) // not a student fee payment
      .mockResolvedValueOnce(ACTIVE_ACCOUNT)
      .mockResolvedValueOnce({ id: 1, account_id: 1, type: 'INCOME', amount: 100 });

    await handleUpdateTransaction(null, 1, {
      type: 'INCOME',
      category: 'رسوم الطلاب',
      amount: 100,
      transaction_date: '2026-01-15',
      description: 'edit',
      payment_method: 'TRANSFER',
      voucher_number: 'V-1',
      account_id: 1,
      receipt_type: null,
    });

    // The UPDATE transactions statement must now set the type column.
    const updateSql = db.runQuery.mock.calls[1][0];
    const updateParams = db.runQuery.mock.calls[1][1];
    expect(updateSql).toContain('type = ?');
    expect(updateParams[0]).toBe('INCOME');

    // Balance math with the fix (adjustment = amount for INCOME, -amount for EXPENSE):
    //   reverse EXPENSE 100 -> +100 ; re-apply INCOME 100 -> +100
    // (a bug re-applying with the old EXPENSE type would produce -100)
    const reverseCall = db.runQuery.mock.calls[0];
    const applyCall = db.runQuery.mock.calls[2];
    expect(reverseCall[0]).toContain('UPDATE accounts SET current_balance');
    expect(applyCall[0]).toContain('UPDATE accounts SET current_balance');
    expect(reverseCall[1]).toEqual([100, 1]);
    expect(applyCall[1]).toEqual([100, 1]);
  });

  it('should persist a corrected voucher number', async () => {
    db.getQuery
      .mockResolvedValueOnce({ id: 1, account_id: 1, type: 'INCOME', amount: 100 })
      .mockResolvedValueOnce(undefined) // not a student fee payment
      .mockResolvedValueOnce(ACTIVE_ACCOUNT)
      .mockResolvedValueOnce({ id: 1, account_id: 1, type: 'INCOME', amount: 100 });

    await handleUpdateTransaction(null, 1, {
      type: 'INCOME',
      category: 'رسوم الطلاب',
      amount: 100,
      transaction_date: '2026-01-15',
      payment_method: 'CASH',
      voucher_number: 'V-2-fixed',
      account_id: 1,
    });

    const updateSql = db.runQuery.mock.calls[1][0];
    const updateParams = db.runQuery.mock.calls[1][1];
    expect(updateSql).toContain('voucher_number = ?');
    expect(updateParams).toContain('V-2-fixed');
  });

  it('should report a duplicate voucher number in Arabic', async () => {
    db.getQuery
      .mockResolvedValueOnce({ id: 1, account_id: 1, type: 'INCOME', amount: 100 })
      .mockResolvedValueOnce(undefined) // not a student fee payment
      .mockResolvedValueOnce(ACTIVE_ACCOUNT);
    const duplicate = new Error(
      'UNIQUE constraint failed: transactions.voucher_number, transactions.type',
    );
    duplicate.code = 'SQLITE_CONSTRAINT_UNIQUE';
    db.runQuery.mockResolvedValueOnce().mockRejectedValueOnce(duplicate);

    await expect(
      handleUpdateTransaction(null, 1, {
        type: 'INCOME',
        category: 'رسوم الطلاب',
        amount: 100,
        transaction_date: '2026-01-15',
        payment_method: 'CASH',
        voucher_number: 'V-1',
        account_id: 1,
      }),
    ).rejects.toThrow('رقم الوصل موجود مسبقاً');
  });
});

describe('transactions linked to a student fee payment', () => {
  let handlers;
  // As the student fees tab records it.
  const feeTxn = {
    id: 7,
    account_id: 1,
    type: 'INCOME',
    category: 'رسوم الطلاب',
    amount: 50,
    transaction_date: '2026-01-15',
    payment_method: 'CASH',
    voucher_number: 'R-1',
    receipt_type: 'fee_payment',
    related_entity_type: 'Student',
    related_entity_id: 4,
  };
  const edit = (changes) => ({
    type: 'INCOME',
    category: 'رسوم الطلاب',
    amount: 50,
    transaction_date: '2026-01-15',
    payment_method: 'CASH',
    voucher_number: 'R-1',
    account_id: 1,
    receipt_type: 'fee_payment',
    related_entity_type: 'Student',
    related_entity_id: 4,
    ...changes,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    handlers = require('../src/main/handlers/financialHandlers');
  });

  it('refuses to change the amount of a fee payment outside the fees tab', async () => {
    db.getQuery.mockResolvedValueOnce(feeTxn).mockResolvedValueOnce({ id: 3 });

    await expect(handlers.handleUpdateTransaction(null, 7, edit({ amount: 80 }))).rejects.toThrow(
      'مرتبطة برسوم الطلاب',
    );
    expect(db.runQuery).not.toHaveBeenCalled();
  });

  it('still lets the description of a fee payment be edited', async () => {
    db.getQuery
      .mockResolvedValueOnce(feeTxn)
      .mockResolvedValueOnce({ id: 3 })
      .mockResolvedValueOnce(ACTIVE_ACCOUNT)
      .mockResolvedValueOnce(feeTxn);

    await handlers.handleUpdateTransaction(null, 7, edit({ description: 'ملاحظة' }));

    expect(db.runQuery.mock.calls[1][0]).toContain('UPDATE transactions SET');
  });

  it('voids a fee payment through the student fee reversal', async () => {
    const studentFeeHandlers = require('../src/main/handlers/studentFeeHandlers');
    const spy = jest
      .spyOn(studentFeeHandlers, 'deleteStudentPayment')
      .mockResolvedValue({ success: true });
    db.getQuery.mockResolvedValueOnce(feeTxn).mockResolvedValueOnce({ id: 3 });

    await expect(handlers.handleDeleteTransaction(null, 7)).resolves.toEqual({ id: 7 });

    expect(spy).toHaveBeenCalledWith(3, null);
    expect(db.runQuery).not.toHaveBeenCalledWith('DELETE FROM transactions WHERE id = ?', [7]);
    spy.mockRestore();
  });

  it('refuses to delete a fee refund on its own', async () => {
    db.getQuery
      .mockResolvedValueOnce({
        ...feeTxn,
        type: 'EXPENSE',
        category: 'استرجاع رسوم',
      })
      .mockResolvedValueOnce(undefined);

    await expect(handlers.handleDeleteTransaction(null, 7)).rejects.toThrow('مرتبطة برسوم الطلاب');
    expect(db.runQuery).not.toHaveBeenCalled();
  });
});

describe('voiding transactions', () => {
  let handlers;

  beforeEach(() => {
    jest.clearAllMocks();
    handlers = require('../src/main/handlers/financialHandlers');
  });

  it('keeps a deleted transaction as voided and takes it out of the balance', async () => {
    const txn = { id: 9, account_id: 2, type: 'INCOME', amount: 40, category: 'تبرع' };
    db.getQuery
      .mockResolvedValueOnce(txn) // lookup
      .mockResolvedValueOnce(undefined) // not a fee payment
      .mockResolvedValueOnce(txn); // inside the transaction

    await expect(handlers.handleDeleteTransaction(null, 9)).resolves.toEqual({ id: 9 });

    expect(db.runQuery).toHaveBeenCalledWith(
      'UPDATE accounts SET current_balance = current_balance + ? WHERE id = ?',
      [-40, 2],
    );
    expect(db.runQuery).toHaveBeenCalledWith(
      'UPDATE transactions SET voided_at = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL',
      [expect.any(String), null, 9],
    );
    expect(db.runQuery).not.toHaveBeenCalledWith(
      'DELETE FROM transactions WHERE id = ?',
      expect.anything(),
    );
  });

  it('leaves the balance alone when another call voided the transaction first', async () => {
    const txn = { id: 9, account_id: 2, type: 'INCOME', amount: 40, category: 'تبرع' };
    db.getQuery
      .mockResolvedValueOnce(txn) // lookup
      .mockResolvedValueOnce(undefined) // not a fee payment
      .mockResolvedValueOnce(txn); // inside the transaction
    db.runQuery.mockResolvedValueOnce({ changes: 0 }); // the row was voided meanwhile

    await expect(handlers.handleDeleteTransaction(null, 9)).rejects.toThrow('ملغاة بالفعل');

    expect(db.runQuery).toHaveBeenCalledTimes(1);
  });

  it('refuses to void a transaction twice or to edit a voided one', async () => {
    const voided = { id: 9, account_id: 2, type: 'INCOME', amount: 40, voided_at: '2026-09-29' };
    db.getQuery.mockResolvedValueOnce(voided);
    await expect(handlers.handleDeleteTransaction(null, 9)).rejects.toThrow('ملغاة بالفعل');

    db.getQuery.mockResolvedValueOnce(voided);
    await expect(
      handlers.handleUpdateTransaction(null, 9, {
        type: 'INCOME',
        category: 'تبرع',
        amount: 40,
        transaction_date: '2026-01-15',
        payment_method: 'CASH',
        account_id: 2,
      }),
    ).rejects.toThrow('لا يمكن تعديل عملية ملغاة');
    expect(db.runQuery).not.toHaveBeenCalled();
  });

  it('leaves voided transactions and payments out of the financial summary', async () => {
    db.getQuery.mockResolvedValue({ name: 'transactions', total: 0, count: 0 });
    db.allQuery.mockResolvedValue([]);

    await handlers.handleGetFinancialSummary(null, {
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });

    const sqls = [...db.allQuery.mock.calls, ...db.getQuery.mock.calls]
      .map(([sql]) => sql)
      .filter((sql) => /FROM (transactions|student_payments)/.test(sql) && /SUM\(/.test(sql));
    expect(sqls.length).toBeGreaterThanOrEqual(3);
    for (const sql of sqls) expect(sql).toContain('voided_at IS NULL');
  });
});
