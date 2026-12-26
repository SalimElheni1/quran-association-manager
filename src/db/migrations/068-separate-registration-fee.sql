-- Migration 068: the registration fee and the yearly fee of a class become two fees
--
-- A student in a class paid yearly owed one amount for the school year: the annual fee of the class's
-- age group, or of the branch. They now owe the registration fee, like every student, and the yearly
-- fee of the class (age_groups.class_year_fee), each with its own charge: ANNUAL and CLASS_YEAR.
-- Decided by the association after the 1.5.0 review, for the current school year too.

ALTER TABLE age_groups ADD COLUMN class_year_fee REAL CHECK (class_year_fee IS NULL OR class_year_fee >= 0);

-- The annual fee typed for an age group paid yearly was the price of the year: it becomes its yearly
-- fee, and its registration fee is the branch's again. One that is not higher than the branch's could
-- be either, so it stays the registration fee: the group's students owe what they owed.
UPDATE age_groups
SET class_year_fee = annual_fee, annual_fee = NULL
WHERE payment_frequency = 'ANNUAL'
  AND annual_fee > COALESCE((SELECT CAST(value AS REAL) FROM settings WHERE key = 'annual_fee'), 0);

-- What was billed for the year of such a class, in the last school year billed, becomes a CLASS_YEAR
-- charge, paid or not. The registration fee is then missing: the app bills it when it starts. In
-- doubt a charge is the class's year, so that nobody is asked twice for a year they paid. It is:
--   - a charge that migration 067 found to pay for the year of the class, unless it is a registration
--     fee not paid when the student joined: nearer to one than to the yearly fee;
--   - any other charge that is nearer to a yearly fee than to a registration fee, with a payment on it
--     or of a student still in the class: the yearly fee has changed since it was billed, or the
--     student has left the class. The students of a special class of the age group are left out:
--     they owed its annual fee for no year.
WITH
  registration_fees AS (
    SELECT COALESCE((SELECT CAST(value AS REAL) FROM settings WHERE key = 'annual_fee'), 0) AS fee
    UNION
    SELECT annual_fee FROM age_groups WHERE annual_fee IS NOT NULL
  ),
  yearly_classes AS (
    SELECT c.id, c.status = 'active' AND c.deleted_at IS NULL AS is_open, ag.class_year_fee AS fee
    FROM classes c
    JOIN age_groups ag ON ag.id = c.age_group_id
    WHERE c.fee_type = 'standard' AND ag.class_year_fee IS NOT NULL
  ),
  charges AS (
    SELECT charge.id, charge.student_id, charge.amount, charge.related_class_id,
           COALESCE(charge.payment_frequency, 'MONTHLY') = 'ANNUAL' AS pays_for_a_year,
           COALESCE(charge.amount_paid, 0) > 0 AS is_paid,
           (SELECT MIN(ABS(charge.amount - fee)) FROM registration_fees) AS from_registration_fee
    FROM student_fee_charges charge
    WHERE charge.fee_type = 'ANNUAL'
      AND charge.academic_year = (
        SELECT MAX(academic_year) FROM student_fee_charges WHERE fee_type = 'ANNUAL'
      )
  ),
  class_years AS (
    SELECT charge.id AS charge_id, class.id AS class_id
    FROM charges charge
    JOIN yearly_classes class ON class.id = charge.related_class_id
    WHERE charge.pays_for_a_year
      AND (ABS(charge.amount - class.fee) <= charge.from_registration_fee
           OR (charge.is_paid AND charge.from_registration_fee > 0))
    UNION ALL
    SELECT charge.id, COALESCE(MAX(CASE WHEN class.is_open THEN class.id END), MAX(class.id))
    FROM charges charge
    LEFT JOIN class_students cs ON cs.student_id = charge.student_id
    LEFT JOIN yearly_classes class ON class.id = cs.class_id
    WHERE NOT charge.pays_for_a_year AND (charge.is_paid OR class.id IS NOT NULL)
      AND charge.from_registration_fee > (
        SELECT MIN(ABS(charge.amount - ag.class_year_fee))
        FROM age_groups ag
        WHERE ag.class_year_fee IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM class_students special JOIN classes c ON c.id = special.class_id
          WHERE special.student_id = charge.student_id AND c.age_group_id = ag.id
            AND c.fee_type = 'special'
        )
      )
    GROUP BY charge.id
  )
UPDATE student_fee_charges
SET fee_type = 'CLASS_YEAR', payment_frequency = 'ANNUAL', related_class_id = class_years.class_id,
    description = 'رسوم الفصل السنوية - ' || academic_year
FROM class_years
WHERE student_fee_charges.id = class_years.charge_id;

-- The registration fees of that school year, under the name the app gives them now.
UPDATE student_fee_charges
SET description = 'معلوم الترسيم - ' || academic_year
WHERE fee_type = 'ANNUAL'
  AND academic_year = (
    SELECT MAX(academic_year) FROM student_fee_charges WHERE fee_type IN ('ANNUAL', 'CLASS_YEAR')
  );
