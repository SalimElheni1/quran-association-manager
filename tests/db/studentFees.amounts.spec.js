// Payments, voids and refunds count in whole millimes. Paying exactly what is owed leaves no
// credit (floating-point subtraction used to leave 1.8e-15 TND, stored as a «0.00» credit that
// chained into every later payment and blocked voiding the first one), voiding a charge paid in
// parts leaves it unpaid with nothing paid, and an amount finer than a millime is refused.

const { useFeeWorld } = require('./helpers/feeWorld');
const { recordStudentPayment } = require('../../src/main/services/fees/feePayments');
const { triggerChargeRegenerationForStudent } = require('../../src/main/services/fees/chargeSync');

const ctx = useFeeWorld();

const creditRows = (studentId) =>
  ctx.all(
    "SELECT amount, amount_paid, description FROM student_fee_charges WHERE student_id = ? AND fee_type = 'CREDIT'",
    [studentId],
  );
const notesOf = (paymentId) =>
  ctx.get('SELECT notes FROM student_payments WHERE id = ?', [paymentId]).notes;
const monthOf = (studentId, billingMonth) =>
  ctx.get(
    'SELECT amount, amount_paid, status FROM student_fee_charges WHERE student_id = ? AND billing_month = ?',
    [studentId, billingMonth],
  );

// September to November billed at 15.15 each, November then billed again at 15.20: 45.50 owed.
async function owesFortyFiveFifty() {
  ctx.today(2026, 9, 5);
  ctx.branchFees(0, 15.15);
  const { classId } = await ctx.groupWithClass();
  const studentId = await ctx.addStudent({ classIds: [classId] });
  for (const month of [10, 11]) {
    ctx.today(2026, month, 5);
    await ctx.invoke('student-fees:refreshStudentCharges', { studentId });
  }
  ctx.run("UPDATE student_fee_charges SET amount = 15.2 WHERE billing_month = '2026-2027-11'");
  return { studentId, owed: 45.5, next: 15.15 };
}

// A monthly fee of 20 with a 33% discount: 13.40 a month, October to December, 40.20 owed.
async function owesFortyTwenty() {
  ctx.today(2026, 10, 10);
  ctx.branchFees(0, 20);
  const { classId } = await ctx.groupWithClass();
  const studentId = await ctx.addStudent({ classIds: [classId], discount_percentage: 33 });
  for (const month of [11, 12]) {
    ctx.today(2026, month, 2);
    await ctx.invoke('student-fees:refreshStudentCharges', { studentId });
  }
  return { studentId, owed: 40.2, next: 13.4 };
}

describe('paying exactly what is owed', () => {
  test.each([
    ['15.15 + 15.15 + 15.20', owesFortyFiveFifty],
    ['3 × 13.40', owesFortyTwenty],
  ])('%s leaves no credit and no credit note', async (_label, owing) => {
    const { studentId, owed } = await owing();

    const payment = await ctx.pay(studentId, owed);

    expect(creditRows(studentId)).toEqual([]);
    expect(notesOf(payment.id)).toBeNull();
    expect(ctx.charges(studentId).map((c) => [c.amount_paid, c.status])).toEqual(
      ctx.charges(studentId).map((c) => [c.amount, 'PAID']),
    );
  });

  test.each([
    ['15.15 + 15.15 + 15.20', owesFortyFiveFifty],
    ['3 × 13.40', owesFortyTwenty],
  ])(
    'after paying %s, the next month is paid and the first payment can still be voided',
    async (_label, owing) => {
      const { studentId, owed, next } = await owing();
      const first = await ctx.pay(studentId, owed);
      ctx.today(2027, 1, 5);
      await ctx.invoke('student-fees:refreshStudentCharges', { studentId });

      const second = await ctx.pay(studentId, next);
      expect(monthOf(studentId, '2026-2027-01')).toEqual({
        amount: next,
        amount_paid: next,
        status: 'PAID',
      });
      expect(
        ctx.all(
          'SELECT student_fee_charge_id FROM student_payment_breakdown WHERE student_payment_id = ?',
          [second.id],
        ),
      ).toHaveLength(1);

      await ctx.invoke('student-fees:deletePayment', { paymentId: first.id });

      expect(
        ctx
          .charges(studentId)
          .filter((c) => c.billing_month !== '2026-2027-01')
          .map((c) => [c.amount_paid, c.status]),
      ).toEqual([
        [0, 'UNPAID'],
        [0, 'UNPAID'],
        [0, 'UNPAID'],
      ]);
      expect(creditRows(studentId)).toEqual([]);
      expect(ctx.accountBalance()).toBeCloseTo(next, 3);
    },
  );
});

describe('a credit', () => {
  test('is kept to the millime, and its note says so with three decimals like the receipt', async () => {
    const { studentId } = await owesFortyTwenty();

    const payment = await ctx.pay(studentId, 40.201, { notes: 'دفعة الثلاثي الأول' });

    expect(creditRows(studentId)).toEqual([
      { amount: 0, amount_paid: 0.001, description: 'رصيد زائد من دفعة سابقة (0.001 د.ت)' },
    ]);
    expect(notesOf(payment.id)).toBe('دفعة الثلاثي الأول | رصيد زائد: 0.001 د.ت');
  });

  test('used for a later month keeps its millimes', async () => {
    const { studentId } = await owesFortyTwenty();
    await ctx.pay(studentId, 60.205); // 20.005 of credit
    ctx.today(2027, 1, 5);
    await ctx.invoke('student-fees:refreshStudentCharges', { studentId });

    // January's 13.40 is paid from the credit; the 1 TND paid becomes credit of its own.
    await ctx.pay(studentId, 1);

    expect(monthOf(studentId, '2026-2027-01')).toEqual({
      amount: 13.4,
      amount_paid: 13.4,
      status: 'PAID',
    });
    expect(creditRows(studentId).map((c) => c.amount_paid)).toEqual([6.605, 1]);
  });
});

describe('voiding or refunding a charge paid in parts', () => {
  // October billed at 9.30 (a fee of 10 with 7% off), paid 3.10 three times.
  async function paidInThreeParts() {
    ctx.today(2026, 10, 10);
    ctx.branchFees(0, 10);
    const { classId } = await ctx.groupWithClass();
    const studentId = await ctx.addStudent({ classIds: [classId], discount_percentage: 7 });
    const payments = [];
    for (const receipt of ['P-1', 'P-2', 'P-3']) {
      payments.push(await ctx.pay(studentId, 3.1, { receipt_number: receipt }));
    }
    expect(monthOf(studentId, '2026-2027-10')).toMatchObject({ amount_paid: 9.3, status: 'PAID' });
    return { studentId, payments };
  }

  test.each(['student-fees:deletePayment', 'student-fees:refundPayment'])(
    'in full (%s) leaves it unpaid with nothing paid',
    async (channel) => {
      const { studentId, payments } = await paidInThreeParts();

      for (const payment of payments) {
        await ctx.invoke(channel, { paymentId: payment.id });
      }

      expect(monthOf(studentId, '2026-2027-10')).toEqual({
        amount: 9.3,
        amount_paid: 0,
        status: 'UNPAID',
      });
    },
  );

  test('in full lets the month be billed again by the fee reset', async () => {
    const { studentId, payments } = await paidInThreeParts();
    for (const payment of payments) {
      await ctx.invoke('student-fees:deletePayment', { paymentId: payment.id });
    }

    // A new fee applies from the next month; «إعادة ضبط الرسوم» bills the unpaid month again.
    ctx.branchFees(0, 12);
    await ctx.invoke('student-fees:resetCharges');

    expect(monthOf(studentId, '2026-2027-10')).toEqual({
      amount: 11.16,
      amount_paid: 0,
      status: 'UNPAID',
    });
  });

  test('in full lets the annual fee be billed again by the fee reset', async () => {
    ctx.today(2026, 10, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass({ payment_frequency: 'ANNUAL' });
    const studentId = await ctx.addStudent({ classIds: [classId] });
    const payments = [];
    for (const [receipt, amount] of [
      ['A-1', 33.3],
      ['A-2', 33.3],
      ['A-3', 33.4],
    ]) {
      payments.push(await ctx.pay(studentId, amount, { receipt_number: receipt }));
    }
    for (const payment of payments) {
      await ctx.invoke('student-fees:deletePayment', { paymentId: payment.id });
    }

    // New fees apply to what is billed next; «إعادة ضبط الرسوم» bills the unpaid charge again.
    ctx.branchFees(120, 30);
    await ctx.invoke('student-fees:resetCharges');

    expect(
      ctx.charges(studentId).map((c) => [c.fee_type, c.amount, c.amount_paid, c.status]),
    ).toEqual([['ANNUAL', 120, 0, 'UNPAID']]);
  });
});

describe('a charge holding a float residue of a voided payment counts as unpaid', () => {
  // November billed on joining (with the annual fee), as a database from before this fix may
  // hold it: a voided payment left 1.8e-15 paid on each.
  async function residueStudent() {
    ctx.today(2026, 11, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const studentId = await ctx.addStudent({ classIds: [classId] });
    ctx.run(
      "UPDATE student_fee_charges SET amount_paid = 1.7763568394002505e-15, status = 'PARTIALLY_PAID' WHERE student_id = ?",
      [studentId],
    );
    ctx.branchFees(120, 40);
    return studentId;
  }

  const billed = (studentId) =>
    ctx.charges(studentId).map((c) => [c.fee_type, c.billing_month, c.amount]);

  test('the fee reset bills both again at the new fees', async () => {
    const studentId = await residueStudent();

    await ctx.invoke('student-fees:resetCharges');

    expect(billed(studentId)).toEqual([
      ['ANNUAL', null, 120],
      ['MONTHLY', '2026-2027-11', 40],
    ]);
  });

  test('a change to the student bills both again at the new fees', async () => {
    const studentId = await residueStudent();

    await triggerChargeRegenerationForStudent(studentId);

    expect(billed(studentId)).toEqual([
      ['ANNUAL', null, 120],
      ['MONTHLY', '2026-2027-11', 40],
    ]);
  });

  test('generating the month again replaces it', async () => {
    const studentId = await residueStudent();

    await ctx.invoke('student-fees:generateMonthlyCharges', { month: 11 });

    expect(billed(studentId)).toEqual([
      ['ANNUAL', null, 100],
      ['MONTHLY', '2026-2027-11', 40],
    ]);
  });

  test('«إعادة ضبط الرسوم» removes it as the second copy of a month billed twice', async () => {
    ctx.today(2026, 11, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const studentId = await ctx.addStudent({ classIds: [classId] });
    // A database from before the unique indexes: November billed a second time.
    ctx.run('DROP INDEX uq_fee_charges_monthly');
    ctx.run(
      `INSERT INTO student_fee_charges
         (student_id, charge_date, fee_type, description, amount, amount_paid, status, academic_year,
          billing_month)
       VALUES (?, '2026-11-10', 'MONTHLY', 'رسوم شهر نوفمبر', 30, 1.7763568394002505e-15,
               'PARTIALLY_PAID', '2026-2027', '2026-2027-11')`,
      [studentId],
    );
    ctx.branchFees(120, 40);

    const result = await ctx.invoke('student-fees:resetCharges');

    expect(result.duplicatesRemoved).toBe(1);
    expect(billed(studentId)).toEqual([
      ['ANNUAL', null, 120],
      ['MONTHLY', '2026-2027-11', 40],
    ]);
  });
});

describe('the amount of a payment', () => {
  test.each([0.0001, 12.3456, 30.0005])(
    '%s TND (finer than a millime) is refused and nothing is recorded',
    async (amount) => {
      ctx.expectErrorLogs();
      const { studentId } = await owesFortyTwenty();

      const message = await ctx.rejectionMessage(ctx.pay(studentId, amount));

      expect(message).toBe(
        'بيانات غير صالحة: المبلغ لا يقبل أكثر من ثلاثة أرقام بعد الفاصلة (المليم).',
      );
      expect(ctx.get('SELECT COUNT(*) AS n FROM student_payments').n).toBe(0);
      expect(ctx.accountBalance()).toBe(0);
    },
  );

  test('to the millime is recorded as it is', async () => {
    const { studentId } = await owesFortyTwenty();

    const payment = await ctx.pay(studentId, 12.345);

    expect(payment.amount).toBe(12.345);
    expect(monthOf(studentId, '2026-2027-10')).toMatchObject({ amount_paid: 12.345 });
    expect(ctx.accountBalance()).toBe(12.345);
  });

  test('below one millime is refused when recorded by an import too', async () => {
    ctx.expectErrorLogs();
    const { studentId } = await owesFortyTwenty();

    // As the Excel import calls it.
    const message = await ctx.rejectionMessage(
      recordStudentPayment(
        { sender: { userId: 1 } },
        { student_id: studentId, amount: 0.0004, payment_method: 'CASH' },
      ),
    );

    expect(message).toBe('المبلغ يجب أن يكون مليماً واحداً (0.001 د.ت) على الأقل.');
    expect(ctx.get('SELECT COUNT(*) AS n FROM student_payments').n).toBe(0);
  });
});
