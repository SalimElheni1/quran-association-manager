-- Migration 063: remove the charges billed under a malformed academic year
--
-- «توليد الرسوم» passed the year field on as typed: left empty (as its hint said to), every
-- active student was billed a second annual fee and month under the academic year '' (shown as
-- arrears no payment could settle); typed as '2026' or '2026/2027', under that year. Fee
-- charges now only take "YYYY-YYYY" with consecutive years. This removes the annual and monthly
-- charges of any other academic year (or none) when nothing was paid or allocated on them and
-- they were not cancelled with a deleted student. A charge with a payment on it is left as it is.

DELETE FROM student_fee_charges
WHERE fee_type IN ('ANNUAL', 'MONTHLY')
  AND COALESCE(amount_paid, 0) = 0
  AND cancelled_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM student_payment_breakdown b WHERE b.student_fee_charge_id = student_fee_charges.id
  )
  AND NOT (
    academic_year IS NOT NULL
    AND academic_year GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]'
    AND CAST(substr(academic_year, 6, 4) AS INTEGER) = CAST(substr(academic_year, 1, 4) AS INTEGER) + 1
  );
