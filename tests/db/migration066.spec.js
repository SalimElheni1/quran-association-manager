// Migration 066: indexes for the lookups the fee, payment, enrolment and transaction handlers
// make by a column that had none, each of which read its whole table (and the foreign key
// cascades that delete charges and payments).
const { useRealDb } = require('./helpers/realDb');

const ctx = useRealDb();

/** SQLite's query plan, one line. */
const planOf = (sql) =>
  ctx
    .all(`EXPLAIN QUERY PLAN ${sql}`)
    .map((row) => row.detail)
    .join(' | ');

describe('migration 066: lookup indexes', () => {
  test('is recorded', () => {
    expect(ctx.get("SELECT name FROM migrations WHERE name LIKE '066-%'")).toEqual({
      name: '066-add-lookup-indexes.sql',
    });
  });

  test.each([
    // A student's classes (fee group, enrolled classes, deleting a student's enrolments).
    ['idx_class_students_student', 'SELECT class_id FROM class_students WHERE student_id = 7'],
    // A student's payment history.
    [
      'idx_student_payments_student',
      "SELECT * FROM student_payments WHERE student_id = 7 AND academic_year = '2026-2027' ORDER BY created_at DESC",
    ],
    // The fee payment behind a transaction (editing or voiding the transaction).
    [
      'idx_student_payments_transaction',
      'SELECT id FROM student_payments WHERE transaction_id = 7 AND voided_at IS NULL',
    ],
    // A receipt number already used.
    [
      'idx_student_payments_receipt',
      "SELECT id FROM student_payments WHERE receipt_number = '0042' AND voided_at IS NULL",
    ],
    // What a payment paid (voiding, refunding it).
    [
      'idx_payment_breakdown_payment',
      'SELECT student_fee_charge_id, amount FROM student_payment_breakdown WHERE student_payment_id = 7',
    ],
    // What was paid on a charge (and the cascade when charges are deleted).
    [
      'idx_payment_breakdown_charge',
      'SELECT id FROM student_payment_breakdown WHERE student_fee_charge_id = 7',
    ],
    // The credit a payment left.
    [
      'idx_fee_charges_source_payment',
      'SELECT id FROM student_fee_charges WHERE source_payment_id = 7',
    ],
    // The transactions of a period (summaries, cash ledger, recent transactions).
    [
      'idx_transactions_date',
      "SELECT * FROM transactions WHERE transaction_date BETWEEN '2026-11-01' AND '2026-11-30' AND voided_at IS NULL ORDER BY transaction_date DESC, id DESC LIMIT 10",
    ],
  ])('%s serves its lookup', (index, sql) => {
    expect(planOf(sql)).toMatch(new RegExp(`USING (COVERING )?INDEX ${index} `));
  });
});
