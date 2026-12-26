-- Migration 067: mark the annual charges that pay for the whole year of a class paid yearly
--
-- A student who pays yearly owes nothing more for the school year once their class ends or is
-- deleted, so the app has to know which annual charges pay for a year. It now writes it down when it
-- bills them (payment_frequency 'ANNUAL' and related_class_id, the class). Earlier versions did
-- not: this marks theirs, for the last school year billed. They are:
--   - the yearly fee of a class the student is in, even if that class has ended or was deleted;
--   - the charge of a student in an open class paid yearly, except a registration fee paid before
--     joining it. That one is lower than the yearly fee, and is the annual fee of the branch or of
--     an age group paid monthly, or was billed along with months.

WITH
  branch AS (
    SELECT COALESCE((SELECT CAST(value AS REAL) FROM settings WHERE key = 'annual_fee'), 0)
      AS annual_fee
  ),
  registration_fees AS (
    SELECT annual_fee FROM branch
    UNION
    SELECT annual_fee FROM age_groups
    WHERE payment_frequency = 'MONTHLY' AND annual_fee IS NOT NULL
  ),
  yearly_classes AS (
    SELECT c.id, c.status = 'active' AND c.deleted_at IS NULL AS is_open,
           ag.annual_fee AS own_fee,
           COALESCE(ag.annual_fee, (SELECT annual_fee FROM branch)) AS fee
    FROM classes c
    JOIN age_groups ag ON ag.id = c.age_group_id
    WHERE c.fee_type = 'standard' AND ag.payment_frequency = 'ANNUAL'
  ),
  charges AS (
    SELECT charge.id, charge.student_id, charge.amount, charge.amount_paid,
           charge.amount IN (SELECT annual_fee FROM registration_fees) AS is_registration_fee,
           EXISTS (
             SELECT 1 FROM student_fee_charges month
             WHERE month.student_id = charge.student_id AND month.fee_type = 'MONTHLY'
               AND month.academic_year = charge.academic_year
           ) AS has_months
    FROM student_fee_charges charge
    WHERE charge.fee_type = 'ANNUAL'
      AND charge.academic_year = (
        SELECT MAX(academic_year) FROM student_fee_charges WHERE fee_type = 'ANNUAL'
      )
  ),
  years_paid_for AS (
    SELECT charge.id AS charge_id,
           COALESCE(MAX(CASE WHEN class.is_open THEN class.id END), MAX(class.id)) AS class_id
    FROM charges charge
    JOIN class_students cs ON cs.student_id = charge.student_id
    JOIN yearly_classes class ON class.id = cs.class_id
    WHERE (charge.amount = class.own_fee AND NOT charge.is_registration_fee)
       OR (class.is_open AND (
             COALESCE(charge.amount_paid, 0) <= 0
             OR charge.amount >= class.fee
             OR NOT (charge.is_registration_fee OR charge.has_months)
           ))
    GROUP BY charge.id
  )
UPDATE student_fee_charges
SET payment_frequency = 'ANNUAL', related_class_id = years_paid_for.class_id
FROM years_paid_for
WHERE student_fee_charges.id = years_paid_for.charge_id;
