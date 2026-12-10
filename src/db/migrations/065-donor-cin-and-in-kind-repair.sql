-- Migration 065: the donor's ID card number, and in-kind donations without a payment method
--
-- The income form asks for the donor's national ID card number, but transactions had no column
-- for it and the number was dropped on save. It is stored from now on.
--
-- An in-kind donation is goods, not money paid. The form used to leave «نقدا» (CASH) on it, so
-- lists and receipts showed a payment method for it and one worth more than 500 was flagged for
-- a second signature. The donations recorded that way lose what they never had.

ALTER TABLE transactions ADD COLUMN donor_cin TEXT;

UPDATE transactions
SET payment_method = NULL,
    check_number = NULL,
    requires_dual_signature = 0
WHERE category = 'التبرعات العينية';
