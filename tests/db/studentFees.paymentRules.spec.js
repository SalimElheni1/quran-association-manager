// Fee payments follow the rules of any other income: the 500 TND cash limit and its second
// signature, a real account, a strict academic year, and the day the money was received (also
// when a backlog of paper receipts is imported, by the user who imports it). A payment settles
// its year's charges in billing order.
const path = require('path');
const ExcelJS = require('exceljs');
const { useFeeWorld } = require('./helpers/feeWorld');
const { importExcelData } = require('../../src/main/importManager');

const ctx = useFeeWorld();

const CASH_LIMIT = 'المبالغ التي تتجاوز 500 دينار يجب أن تكون عبر شيك أو تحويل بنكي';

const payments = () => ctx.all('SELECT * FROM student_payments ORDER BY id');
const feeTransactions = () =>
  ctx.all("SELECT * FROM transactions WHERE receipt_type = 'fee_payment' ORDER BY id");

// A paying student with no class: no charge is billed unless a test adds one.
async function payer() {
  ctx.today(2026, 10, 10);
  return ctx.addStudent();
}

describe('the 500 TND cash limit', () => {
  test('600 TND in cash is refused and nothing is recorded', async () => {
    ctx.expectErrorLogs();
    const studentId = await payer();

    const message = await ctx.rejectionMessage(ctx.pay(studentId, 600));

    expect(message).toContain(CASH_LIMIT);
    expect(payments()).toHaveLength(0);
    expect(feeTransactions()).toHaveLength(0);
    expect(ctx.accountBalance()).toBe(0);
  });

  test('600 TND by cheque is recorded and its transaction needs a second signature', async () => {
    const studentId = await payer();

    await ctx.pay(studentId, 600, { payment_method: 'CHECK', check_number: 'CHQ-1' });

    expect(feeTransactions()).toMatchObject([{ amount: 600, requires_dual_signature: 1 }]);
  });

  test('500 TND in cash is accepted without a second signature', async () => {
    const studentId = await payer();

    await ctx.pay(studentId, 500);

    expect(feeTransactions()).toMatchObject([{ amount: 500, requires_dual_signature: 0 }]);
  });
});

describe('the payment date', () => {
  test('a backdated payment is dated that day, in its transaction and that month’s report', async () => {
    const studentId = await payer();

    await ctx.pay(studentId, 40, { payment_date: '2026-09-15' });

    expect(payments()[0].payment_date.slice(0, 10)).toBe('2026-09-15');
    expect(feeTransactions()[0].transaction_date).toBe('2026-09-15');
    const september = await ctx.invoke('financial:get-summary', {
      startDate: '2026-09-01',
      endDate: '2026-09-30',
    });
    expect(september.incomeByCategory).toContainEqual(
      expect.objectContaining({ category: 'رسوم الطلاب', total: 40 }),
    );
  });

  test('without a date the payment is dated today', async () => {
    const studentId = await payer();

    await ctx.pay(studentId, 40);

    expect(payments()[0].payment_date.slice(0, 10)).toBe('2026-10-10');
    expect(feeTransactions()[0].transaction_date).toBe('2026-10-10');
  });

  test.each([['2026-10-11'], ['2026-02-30'], ['15/09/2026']])(
    'a date in the future or not a day (%s) is refused',
    async (paymentDate) => {
      ctx.expectErrorLogs();
      const studentId = await payer();

      const message = await ctx.rejectionMessage(
        ctx.pay(studentId, 40, { payment_date: paymentDate }),
      );

      expect(message).toContain('تاريخ الدفع');
      expect(payments()).toHaveLength(0);
    },
  );
});

describe('the validated payment', () => {
  test('an amount sent as text is recorded as the number it holds', async () => {
    const studentId = await payer();

    await ctx.pay(studentId, '40.5');

    expect(payments()[0].amount).toBe(40.5);
    expect(ctx.accountBalance()).toBe(40.5);
  });

  test('an academic year written 2025/2026 is recorded as 2025-2026', async () => {
    const studentId = await payer();

    await ctx.pay(studentId, 40, { academic_year: '2025/2026' });

    expect(payments()[0].academic_year).toBe('2025-2026');
  });

  test.each([['abc'], ['2026'], ['2025-2027']])(
    'an academic year like %s is refused',
    async (academicYear) => {
      ctx.expectErrorLogs();
      const studentId = await payer();

      const message = await ctx.rejectionMessage(
        ctx.pay(studentId, 40, { academic_year: academicYear }),
      );

      expect(message).toContain('السنة الدراسية غير صالحة');
      expect(payments()).toHaveLength(0);
    },
  );

  test('a payment into an account that does not exist is refused', async () => {
    ctx.expectErrorLogs();
    const studentId = await payer();

    const message = await ctx.rejectionMessage(ctx.pay(studentId, 40, { account_id: 999 }));

    expect(message).toContain('الحساب');
    expect(payments()).toHaveLength(0);
    expect(feeTransactions()).toHaveLength(0);
  });

  test('a payment into an inactive account is refused', async () => {
    ctx.expectErrorLogs();
    const studentId = await payer();
    const { lastInsertRowid } = ctx.run(
      "INSERT INTO accounts (name, type, is_active) VALUES ('حساب مغلق', 'BANK', 0)",
    );

    const message = await ctx.rejectionMessage(
      ctx.pay(studentId, 40, { account_id: Number(lastInsertRowid) }),
    );

    expect(message).toContain('الحساب');
    expect(payments()).toHaveLength(0);
  });
});

describe('allocation in billing order', () => {
  // Charges of 2026-2027 (the year starts in September) created out of billing order: January
  // first, then November, October, September, and the annual charge last.
  function chargesCreatedOutOfOrder(studentId) {
    const insert = (feeType, billingMonth, amount, createdAt) =>
      ctx.run(
        `INSERT INTO student_fee_charges
           (student_id, charge_date, fee_type, description, amount, academic_year, status,
            billing_month, created_at)
         VALUES (?, ?, ?, ?, ?, '2026-2027', 'UNPAID', ?, ?)`,
        [studentId, createdAt.slice(0, 10), feeType, feeType, amount, billingMonth, createdAt],
      );
    insert('MONTHLY', '2026-2027-01', 30, '2026-08-01 10:00:00');
    insert('MONTHLY', '2026-2027-11', 30, '2026-08-02 10:00:00');
    insert('MONTHLY', '2026-2027-10', 30, '2026-08-03 10:00:00');
    insert('MONTHLY', '2026-2027-09', 30, '2026-08-04 10:00:00');
    insert('ANNUAL', null, 100, '2026-08-05 10:00:00');
  }

  const statusByCharge = (studentId) =>
    ctx
      .all(
        `SELECT COALESCE(billing_month, fee_type) AS charge, status FROM student_fee_charges
         WHERE student_id = ? AND fee_type != 'CREDIT' ORDER BY id`,
        [studentId],
      )
      .reduce((acc, row) => ({ ...acc, [row.charge]: row.status }), {});

  test('the annual charge, then September, October, November before January', async () => {
    const studentId = await payer();
    chargesCreatedOutOfOrder(studentId);

    await ctx.pay(studentId, 175, { academic_year: '2026-2027' });

    expect(statusByCharge(studentId)).toEqual({
      ANNUAL: 'PAID',
      '2026-2027-09': 'PAID',
      '2026-2027-10': 'PAID',
      '2026-2027-11': 'PARTIALLY_PAID',
      '2026-2027-01': 'UNPAID',
    });
  });
});

describe('the Excel fee import', () => {
  let fileCounter = 0;

  async function feeSheet(headers, rows) {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('رسوم الطلاب');
    sheet.addRow(['رسوم الطلاب']);
    sheet.addRow(headers);
    rows.forEach((row) => sheet.addRow(headers.map((header) => row[header] ?? null)));
    const file = path.join(ctx.dir, `fees-${++fileCounter}.xlsx`);
    await book.xlsx.writeFile(file);
    return file;
  }

  // The required columns and the payment type, without the optional ones (class, notes...).
  const HEADERS = ['رقم التعريفي', 'المبلغ', 'تاريخ الدفع', 'طريقة الدفع', 'نوع الدفعة'];

  async function importer() {
    const { lastInsertRowid } = ctx.run(
      "INSERT INTO users (username, password, first_name, last_name, email) VALUES ('treasurer', 'x', 'T', 'R', 't@local.local')",
    );
    return Number(lastInsertRowid);
  }

  test('keeps each receipt’s date and records the importing user', async () => {
    const studentId = await payer();
    const { matricule } = ctx.get('SELECT matricule FROM students WHERE id = ?', [studentId]);
    const userId = await importer();
    const file = await feeSheet(HEADERS, [
      {
        'رقم التعريفي': matricule,
        المبلغ: 30,
        'تاريخ الدفع': '15/09/2026',
        'طريقة الدفع': 'نقدي',
        'نوع الدفعة': 'رسوم شهرية',
      },
      {
        'رقم التعريفي': matricule,
        المبلغ: '12,500',
        'تاريخ الدفع': new Date(Date.UTC(2026, 8, 20)),
        'طريقة الدفع': 'نقدي',
        'نوع الدفعة': 'رسوم شهرية',
      },
    ]);

    const result = await importExcelData(file, ['رسوم الطلاب'], { userId });

    expect(result).toMatchObject({ successCount: 2, errorCount: 0 });
    expect(payments().map((p) => [p.payment_date.slice(0, 10), p.amount])).toEqual([
      ['2026-09-15', 30],
      ['2026-09-20', 12.5],
    ]);
    expect(feeTransactions().map((t) => [t.transaction_date, t.created_by_user_id])).toEqual([
      ['2026-09-15', userId],
      ['2026-09-20', userId],
    ]);
  });

  test('a row over the cash limit is refused with the rule as its reason', async () => {
    const studentId = await payer();
    const { matricule } = ctx.get('SELECT matricule FROM students WHERE id = ?', [studentId]);
    const file = await feeSheet(HEADERS, [
      {
        'رقم التعريفي': matricule,
        المبلغ: 600,
        'تاريخ الدفع': '2026-09-15',
        'طريقة الدفع': 'نقدي',
        'نوع الدفعة': 'رسوم سنوية',
      },
    ]);

    const result = await importExcelData(file, ['رسوم الطلاب'], { userId: await importer() });

    expect(result.errorCount).toBe(1);
    expect(result.errors.join('\n')).toContain(CASH_LIMIT);
    expect(payments()).toHaveLength(0);
  });
});
