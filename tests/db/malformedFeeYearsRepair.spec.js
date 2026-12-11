// Migration 063: «توليد الرسوم» with the year left empty, or typed as "2026" or "2026/2027",
// billed every student a second time under that year ("" showed as arrears nobody could pay).
// The migration removes those charges when nothing was paid on them and leaves any other one.

const { useFeeWorld } = require('./helpers/feeWorld');
const db = require('../../src/db/db');

const ctx = useFeeWorld();

const MIGRATION = '063-remove-malformed-year-fee-charges.sql';

function insertCharge(studentId, charge) {
  const {
    feeType = 'ANNUAL',
    academicYear,
    billingMonth = null,
    amount = 100,
    amountPaid = 0,
    status = 'UNPAID',
    cancelledAt = null,
  } = charge;
  return ctx.run(
    `INSERT INTO student_fee_charges
       (student_id, charge_date, fee_type, description, amount, amount_paid, status, academic_year,
        billing_month, cancelled_at)
     VALUES (?, '2026-12-03', ?, 'رسوم', ?, ?, ?, ?, ?, ?)`,
    [studentId, feeType, amount, amountPaid, status, academicYear, billingMonth, cancelledAt],
  ).lastInsertRowid;
}

const remainingIds = () =>
  ctx.all('SELECT id FROM student_fee_charges ORDER BY id').map((row) => row.id);

async function runMigrationAgain() {
  ctx.run('DELETE FROM migrations WHERE name = ?', [MIGRATION]);
  await db.closeDatabase();
  await db.initializeDatabase();
}

test('a new database records the migration', () => {
  expect(ctx.get('SELECT name FROM migrations WHERE name = ?', [MIGRATION])).toEqual({
    name: MIGRATION,
  });
});

test('removes the unpaid charges of a malformed academic year and keeps every other charge', async () => {
  const studentId = await ctx.addStudent();
  const other = await ctx.addStudent();
  const kept = [
    // The real academic year.
    insertCharge(studentId, { academicYear: '2026-2027' }),
    insertCharge(studentId, {
      feeType: 'MONTHLY',
      academicYear: '2026-2027',
      billingMonth: '2026-2027-12',
      amount: 30,
    }),
    // Something was paid on it: kept, even under a malformed year.
    insertCharge(studentId, { academicYear: '2025/2026', amountPaid: 100, status: 'PAID' }),
    insertCharge(studentId, {
      feeType: 'MONTHLY',
      academicYear: '2026',
      billingMonth: '2026-11',
      amount: 30,
      amountPaid: 10,
      status: 'PARTIALLY_PAID',
    }),
    // Cancelled with its deleted student: kept for a restore.
    insertCharge(other, { academicYear: '', cancelledAt: '2026-12-04 10:00:00' }),
    // Credit is not a bill.
    insertCharge(studentId, {
      feeType: 'CREDIT',
      academicYear: '',
      amount: 0,
      amountPaid: 5,
      status: 'PAID',
    }),
  ];
  // Unpaid, but a payment breakdown points at it: kept.
  const withBreakdown = insertCharge(other, { academicYear: '2026' });
  const paymentId = ctx.run(
    "INSERT INTO student_payments (student_id, amount, academic_year) VALUES (?, 0, '2026-2027')",
    [other],
  ).lastInsertRowid;
  ctx.run(
    'INSERT INTO student_payment_breakdown (student_payment_id, student_fee_charge_id, amount) VALUES (?, ?, 0)',
    [paymentId, withBreakdown],
  );
  kept.push(withBreakdown);
  const removed = [
    insertCharge(studentId, { academicYear: '' }),
    insertCharge(studentId, {
      feeType: 'MONTHLY',
      academicYear: '',
      billingMonth: '-12',
      amount: 30,
    }),
    insertCharge(studentId, { academicYear: '2026' }),
    insertCharge(studentId, {
      feeType: 'MONTHLY',
      academicYear: '2026',
      billingMonth: '2026-12',
      amount: 30,
    }),
    insertCharge(studentId, { academicYear: '2026/2027' }),
    insertCharge(studentId, { academicYear: '2026-2028' }),
    insertCharge(studentId, { academicYear: null }),
    insertCharge(other, { academicYear: 'ALL', amountPaid: null }),
  ];

  await runMigrationAgain();

  expect(remainingIds()).toEqual([...kept].sort((a, b) => a - b));
  removed.forEach((id) => expect(remainingIds()).not.toContain(id));
  expect(ctx.get('SELECT COUNT(*) AS n FROM migrations WHERE name = ?', [MIGRATION]).n).toBe(1);
});
