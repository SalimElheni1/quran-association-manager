-- Indexes for the lookups the handlers make by a column that had none: each of them read the
-- whole table (a student's classes, payments, credits, what a payment paid, the transactions of
-- a period), and so did the foreign key cascades: resetting the charges of a year scanned every
-- payment breakdown once per deleted charge (2.8 s with 2,000 students, 0.25 s with these).

-- A student's classes: fee group and enrolled classes (fee generation), enrolments of a student.
CREATE INDEX IF NOT EXISTS idx_class_students_student ON class_students(student_id);

-- A student's payments (payment history), the fee payment behind a transaction, receipt numbers
-- already used.
CREATE INDEX IF NOT EXISTS idx_student_payments_student ON student_payments(student_id);
CREATE INDEX IF NOT EXISTS idx_student_payments_transaction ON student_payments(transaction_id);
CREATE INDEX IF NOT EXISTS idx_student_payments_receipt ON student_payments(receipt_number);

-- What a payment paid (voiding, refunding it) and what was paid on a charge (deleting charges).
CREATE INDEX IF NOT EXISTS idx_payment_breakdown_payment
  ON student_payment_breakdown(student_payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_breakdown_charge
  ON student_payment_breakdown(student_fee_charge_id);

-- The credit a payment left (only credit rows have a source payment).
CREATE INDEX IF NOT EXISTS idx_fee_charges_source_payment
  ON student_fee_charges(source_payment_id) WHERE source_payment_id IS NOT NULL;

-- The transactions of a period: financial summaries, cash ledger, recent transactions.
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(transaction_date);
