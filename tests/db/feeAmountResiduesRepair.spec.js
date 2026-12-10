// Migration 064: payments split with floating-point subtraction left residues of about 1e-15 TND:
// a «0.00» credit (and its note on the payment) when exactly what was owed was paid, the use of
// that credit by the next payment (which then blocked voiding the first one), and 8.9e-16 left
// "paid" on a charge paid in parts and voided in full. The migration removes what is worth less
// than half a millime and rounds the rest to the millime. The broken state is written as the
// code before this fix stored it.

const { useFeeWorld } = require('./helpers/feeWorld');
const db = require('../../src/db/db');

const ctx = useFeeWorld();

const MIGRATION = '064-repair-fee-amount-residues.sql';
const RESIDUE = 1.7763568394002505e-15;
const PHANTOM_NOTE = ' | رصيد زائد: 0.00 د.ت';
const CREDIT_USED =
  'لا يمكن إلغاء أو استرجاع هذه الدفعة لأن رصيدها الزائد استُعمل في دفعة لاحقة. ألغِ الدفعة اللاحقة أولاً.';

async function runMigrationAgain() {
  ctx.run('DELETE FROM migrations WHERE name = ?', [MIGRATION]);
  await db.closeDatabase();
  await db.initializeDatabase();
}

function insertCharge(studentId, values) {
  const {
    feeType = 'MONTHLY',
    billingMonth = null,
    amount,
    amountPaid = 0,
    status = 'UNPAID',
    sourcePaymentId = null,
    cancelledAt = null,
    description = 'رسوم',
  } = values;
  return ctx.run(
    `INSERT INTO student_fee_charges
       (student_id, charge_date, fee_type, description, amount, amount_paid, status, academic_year,
        billing_month, source_payment_id, cancelled_at)
     VALUES (?, '2026-10-05', ?, ?, ?, ?, ?, '2026-2027', ?, ?, ?)`,
    [
      studentId,
      feeType,
      description,
      amount,
      amountPaid,
      status,
      billingMonth,
      sourcePaymentId,
      cancelledAt,
    ],
  ).lastInsertRowid;
}

function insertPayment(studentId, amount, notes, { refunded = 0 } = {}) {
  return ctx.run(
    `INSERT INTO student_payments
       (student_id, amount, payment_method, academic_year, notes, payment_date, refunded)
     VALUES (?, ?, 'CASH', '2026-2027', ?, '2026-10-05 10:00:00', ?)`,
    [studentId, amount, notes, refunded],
  ).lastInsertRowid;
}

const allocate = (paymentId, chargeId, amount) =>
  ctx.run(
    'INSERT INTO student_payment_breakdown (student_payment_id, student_fee_charge_id, amount) VALUES (?, ?, ?)',
    [paymentId, chargeId, amount],
  );

const chargeRow = (id) =>
  ctx.get(
    'SELECT amount, amount_paid, status, cancelled_at FROM student_fee_charges WHERE id = ?',
    [id],
  );
const notesOf = (paymentId) =>
  ctx.get('SELECT notes FROM student_payments WHERE id = ?', [paymentId]).notes;
const allocations = (paymentId) =>
  ctx.all(
    'SELECT student_fee_charge_id AS chargeId, amount FROM student_payment_breakdown WHERE student_payment_id = ? ORDER BY id',
    [paymentId],
  );
const creditIds = () =>
  ctx
    .all("SELECT id FROM student_fee_charges WHERE fee_type = 'CREDIT' ORDER BY id")
    .map((row) => row.id);

test('a new database records the migration', () => {
  expect(ctx.get('SELECT name FROM migrations WHERE name = ?', [MIGRATION])).toEqual({
    name: MIGRATION,
  });
});

test('removes the residues and rounds what is left to the millime; the first payment can be voided again', async () => {
  ctx.expectErrorLogs(); // the refused voids
  ctx.today(2026, 10, 5);
  const studentId = await ctx.addStudent();

  // 45.50 paid for October to December (15.15 + 15.15 + 15.20): a 1.8e-15 credit, then used by
  // the 15.15 paid for January, which left a credit of its own.
  const months = [
    ['2026-2027-10', 15.15],
    ['2026-2027-11', 15.15],
    ['2026-2027-12', 15.2],
  ].map(([billingMonth, amount]) =>
    insertCharge(studentId, { billingMonth, amount, amountPaid: amount, status: 'PAID' }),
  );
  const first = insertPayment(studentId, 45.5, PHANTOM_NOTE);
  months.forEach((chargeId, i) => allocate(first, chargeId, [15.15, 15.15, 15.2][i]));
  const firstCredit = insertCharge(studentId, {
    feeType: 'CREDIT',
    amount: 0,
    amountPaid: 0,
    status: 'PAID',
    sourcePaymentId: first,
    description: 'رصيد زائد من دفعة سابقة (0.00 د.ت)',
  });
  const january = insertCharge(studentId, {
    billingMonth: '2026-2027-01',
    amount: 15.15,
    amountPaid: 15.15,
    status: 'PAID',
  });
  const second = insertPayment(studentId, 15.15, `يناير${PHANTOM_NOTE}`);
  allocate(second, firstCredit, -RESIDUE);
  allocate(second, january, 15.150000000000002);
  const secondCredit = insertCharge(studentId, {
    feeType: 'CREDIT',
    amount: 0,
    amountPaid: RESIDUE,
    status: 'PAID',
    sourcePaymentId: second,
    description: 'رصيد زائد من دفعة سابقة (0.00 د.ت)',
  });
  expect(
    await ctx.rejectionMessage(ctx.invoke('student-fees:deletePayment', { paymentId: first })),
  ).toBe(CREDIT_USED);

  // Paid in parts, then every part voided: 8.9e-16 left paid, "partly paid".
  const voidedInFull = insertCharge(studentId, {
    billingMonth: '2026-2027-02',
    amount: 9.3,
    amountPaid: 8.881784197001252e-16,
    status: 'PARTIALLY_PAID',
  });
  // Billed with a discount before amounts were rounded.
  const unrounded = insertCharge(studentId, {
    billingMonth: '2026-2027-03',
    amount: 27.900000000000002,
  });
  // Cancelled with its deleted student: keeps its cancellation.
  const cancelled = insertCharge(studentId, {
    feeType: 'ANNUAL',
    amount: 100,
    amountPaid: 7.105427357601002e-15,
    status: 'PARTIALLY_PAID',
    cancelledAt: '2026-10-06 09:00:00',
  });
  // A refunded payment's credit is gone; its note said 0.00.
  const refunded = insertPayment(studentId, 30, `نقداً${PHANTOM_NOTE}`, { refunded: 1 });

  // A real credit of 20, used up by a later payment: kept, and still protects the first payment.
  const other = await ctx.addStudent();
  const realFirst = insertPayment(other, 50, 'سبتمبر | رصيد زائد: 20.00 د.ت');
  const realCredit = insertCharge(other, {
    feeType: 'CREDIT',
    amount: 0,
    amountPaid: 0,
    status: 'PAID',
    sourcePaymentId: realFirst,
    description: 'رصيد زائد من دفعة سابقة (20.00 د.ت)',
  });
  const realLater = insertPayment(other, 10, null);
  const otherMonth = insertCharge(other, {
    billingMonth: '2026-2027-10',
    amount: 30,
    amountPaid: 30,
    status: 'PAID',
  });
  allocate(realLater, realCredit, -20);
  allocate(realLater, otherMonth, 30);
  // A real credit of 5 still to use: kept with its note.
  const realUnused = insertPayment(other, 5, ' | رصيد زائد: 5.00 د.ت');
  const unusedCredit = insertCharge(other, {
    feeType: 'CREDIT',
    amount: 0,
    amountPaid: 5,
    status: 'PAID',
    sourcePaymentId: realUnused,
  });

  await runMigrationAgain();

  expect(allocations(second)).toEqual([{ chargeId: january, amount: 15.15 }]);
  expect(allocations(first).map((a) => a.amount)).toEqual([15.15, 15.15, 15.2]);
  // Both residue credits are gone, the real ones kept.
  [firstCredit, secondCredit].forEach((id) => expect(creditIds()).not.toContain(id));
  expect(creditIds()).toEqual([realCredit, unusedCredit]);
  expect(notesOf(first)).toBe('');
  expect(notesOf(second)).toBe('يناير');
  expect(notesOf(refunded)).toBe('نقداً');
  expect(notesOf(realFirst)).toBe('سبتمبر | رصيد زائد: 20.00 د.ت');
  expect(notesOf(realUnused)).toBe(' | رصيد زائد: 5.00 د.ت');
  expect(chargeRow(january)).toMatchObject({ amount_paid: 15.15, status: 'PAID' });
  expect(chargeRow(voidedInFull)).toMatchObject({ amount_paid: 0, status: 'UNPAID' });
  expect(chargeRow(unrounded)).toMatchObject({ amount: 27.9, amount_paid: 0, status: 'UNPAID' });
  expect(chargeRow(cancelled)).toEqual({
    amount: 100,
    amount_paid: 0,
    status: 'UNPAID',
    cancelled_at: '2026-10-06 09:00:00',
  });
  expect(ctx.get('SELECT COUNT(*) AS n FROM migrations WHERE name = ?', [MIGRATION]).n).toBe(1);

  // The first payment can be voided now; the real credit still protects its payment.
  await ctx.invoke('student-fees:deletePayment', { paymentId: first });
  expect(months.map((id) => chargeRow(id))).toEqual(
    months.map(() => expect.objectContaining({ amount_paid: 0, status: 'UNPAID' })),
  );
  expect(
    await ctx.rejectionMessage(ctx.invoke('student-fees:deletePayment', { paymentId: realFirst })),
  ).toBe(CREDIT_USED);
});
