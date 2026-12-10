-- Migration 064: repair the floating-point residues left on fee amounts
--
-- Payments were split over charges with floating-point subtraction. Paying exactly what several
-- charges cost (15.15 + 15.15 + 15.20 = 45.50) left about 1.8e-15 TND over: a credit was stored
-- for it and the payment noted " | رصيد زائد: 0.00 د.ت". The next payment used that credit (an
-- allocation of -1.8e-15 on it) and left one of its own, and the first payment could then no
-- longer be voided or refunded ("its credit was used by a later payment"). Voids and refunds
-- subtracted without rounding: a charge paid in parts and voided in full kept 8.9e-16 paid, stayed
-- "partly paid" and was never billed again. Amounts are now counted in whole millimes; this
-- removes what is worth less than half a millime and rounds the rest to the millime.

-- 1. Allocations worth less than half a millime (the use of a residue credit) go; the others are
--    rounded to the millime.
DELETE FROM student_payment_breakdown WHERE ABS(amount) < 0.0005;

UPDATE student_payment_breakdown SET amount = ROUND(amount, 3) WHERE amount != ROUND(amount, 3);

-- 2. Charge amounts and paid amounts, rounded to the millime.
UPDATE student_fee_charges
SET amount = ROUND(amount, 3), amount_paid = ROUND(amount_paid, 3)
WHERE amount != ROUND(amount, 3) OR amount_paid != ROUND(amount_paid, 3);

-- 3. Credits worth less than half a millime that no allocation uses any more go. A credit used up
--    by a later payment is worth 0 but keeps that payment's allocation: it stays, so voiding the
--    later payment still gives it back.
DELETE FROM student_fee_charges
WHERE fee_type = 'CREDIT'
  AND ABS(COALESCE(amount_paid, 0)) < 0.0005
  AND NOT EXISTS (
    SELECT 1 FROM student_payment_breakdown b WHERE b.student_fee_charge_id = student_fee_charges.id
  );

-- 4. The note such a credit put on its payment goes with it. A payment voided or refunded since
--    has no credit any more either; its note said 0.00 all the same.
UPDATE student_payments
SET notes = substr(notes, 1, length(notes) - length(' | رصيد زائد: 0.00 د.ت'))
WHERE notes LIKE '% | رصيد زائد: 0.00 د.ت'
  AND NOT EXISTS (
    SELECT 1 FROM student_fee_charges c
    WHERE c.source_payment_id = student_payments.id AND c.fee_type = 'CREDIT'
  );

-- 5. The status of annual and monthly charges follows from what is paid on them, to the millime.
--    Cancelled charges keep their cancellation.
UPDATE student_fee_charges
SET status = CASE
    WHEN COALESCE(amount_paid, 0) <= 0 THEN 'UNPAID'
    WHEN amount_paid >= amount THEN 'PAID'
    ELSE 'PARTIALLY_PAID'
  END
WHERE fee_type IN ('ANNUAL', 'MONTHLY');
