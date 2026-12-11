/**
 * @fileoverview IPC handlers for student fee management
 * @author Salim Elhani
 * @version 1.0.0
 */

const { ipcMain } = require('electron');
const db = require('../../db/db');
const { requireRoles } = require('../authMiddleware');
const { getUserIdForEvent } = require('../sessionManager');
const { log, error: logError, warn: logWarn } = require('../logger');
const { invalidDataError } = require('../utils/handlerData');
const { studentPaymentValidationSchema } = require('../validationSchemas');
const { toLocalISODate, toLocalISODateTime } = require('../utils/dates');
const {
  INVALID_ACADEMIC_YEAR_MESSAGE,
  isValidAcademicYear,
  canonicalAcademicYear,
} = require('../utils/academicYear');
const { toMillimes, fromMillimes } = require('../utils');
// Circular dependency broken: require('./settingsHandlers') moved to where it is needed

// ============================================
// RACE CONDITION PREVENTION: Locks for charge regeneration
// ============================================

// Track which students are currently having their charges regenerated
const chargeRegenerationLocks = new Set();

/**
 * Acquires a lock for a student to prevent race conditions during charge regeneration.
 * @param {number} studentId - Student ID
 * @returns {Promise<boolean>} - true if lock acquired, false if already locked
 */
function acquireChargeRegenerationLock(studentId) {
  const lockKey = `charge-regen-${studentId}`;
  if (chargeRegenerationLocks.has(lockKey)) {
    log(
      `[ChargeRegen-Lock] ⚠️ Lock already held for student ${studentId} - request rejected to prevent race condition`,
    );
    return false;
  }
  chargeRegenerationLocks.add(lockKey);
  log(`[ChargeRegen-Lock] 🔒 Lock acquired for student ${studentId}`);
  return true;
}

/**
 * Releases a lock for a student after charge regeneration completes.
 * @param {number} studentId - Student ID
 */
function releaseChargeRegenerationLock(studentId) {
  const lockKey = `charge-regen-${studentId}`;
  chargeRegenerationLocks.delete(lockKey);
  log(`[ChargeRegen-Lock] 🔓 Lock released for student ${studentId}`);
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Rounds an amount to cents (millimes are not billed), so a discounted fee such as
 * 30 × 0.93 is stored as 27.9 and a payment of exactly that amount settles it.
 * @param {number} amount
 * @returns {number}
 */
function roundCents(amount) {
  return Math.round((Number(amount) || 0) * 100) / 100;
}

/**
 * Whether anything is paid on a charge, to the millime: a float residue such as 8.9e-16, left by
 * reversals before they were rounded, is nothing.
 * @param {number|null|undefined} amountPaid
 * @returns {boolean}
 */
function hasPayment(amountPaid) {
  return toMillimes(amountPaid) !== 0;
}

/**
 * The SQL condition that nothing is paid on a charge, to the millime (see hasPayment).
 * @param {string} [column='amount_paid'] The column, with its table alias if needed.
 * @returns {string}
 */
function nothingPaidSql(column = 'amount_paid') {
  return `ROUND(COALESCE(${column}, 0), 3) = 0`;
}

/**
 * Gets a setting value from the database.
 * @param {string} key The key of the setting to retrieve.
 * @returns {Promise<string|null>} The value of the setting, or null if not found.
 */
async function getSetting(key) {
  const setting = await db.getQuery('SELECT value FROM settings WHERE key = ?', [key]);
  return setting?.value;
}

/**
 * Gets the current academic year based on the configured start month.
 * @param {number} startMonth The month the academic year starts (1-12, default: 9 for September)
 * @param {Date} referenceDate Optional reference date (default: now)
 * @returns {string} Academic year in format "YYYY-YYYY" (e.g., "2024-2025")
 */
function getCurrentAcademicYear(startMonth = 9, referenceDate = new Date()) {
  const currentMonth = referenceDate.getMonth() + 1;
  const currentYear = referenceDate.getFullYear();

  if (currentMonth >= startMonth) {
    return `${currentYear}-${currentYear + 1}`;
  }
  return `${currentYear - 1}-${currentYear}`;
}

/**
 * Gets the current academic year using the configured start month from settings.
 * Falls back to September (9) when the setting is missing.
 * @param {Date} referenceDate Optional reference date (default: now)
 * @returns {Promise<string>} Academic year in format "YYYY-YYYY" (e.g., "2024-2025")
 */
async function getConfiguredAcademicYear(referenceDate = new Date()) {
  const startMonthSetting = await getSetting('academic_year_start_month');
  const startMonth = parseInt(startMonthSetting || '9', 10);
  return getCurrentAcademicYear(startMonth, referenceDate);
}

/**
 * The academic year a charge is billed for: the given one, which must be "YYYY-YYYY" with
 * consecutive years, or the configured current year when none is given. Anything else is
 * refused, so no charge is ever billed under a year no payment can settle ("", "2026", ...).
 * @param {string|null|undefined} academicYear
 * @returns {Promise<string>}
 */
async function resolveFeeAcademicYear(academicYear) {
  if (academicYear === null || academicYear === undefined || academicYear === '') {
    return getConfiguredAcademicYear();
  }
  if (!isValidAcademicYear(academicYear)) throw new Error(INVALID_ACADEMIC_YEAR_MESSAGE);
  return academicYear;
}

/**
 * The academic year a fee channel of the window bills: only the current one (empty means it).
 * The current year moves on by itself at its start month, so the window never needs another
 * one, and billing it would charge today's students for a year they were never billed for.
 * The scheduler calls the generators directly, as it bills next month ahead, possibly under
 * the next academic year.
 * @param {string|null|undefined} academicYear
 * @returns {Promise<string>}
 */
async function resolveCurrentFeeAcademicYear(academicYear) {
  const currentYear = await getConfiguredAcademicYear();
  if (academicYear === null || academicYear === undefined || academicYear === '') {
    return currentYear;
  }
  if (!isValidAcademicYear(academicYear)) throw new Error(INVALID_ACADEMIC_YEAR_MESSAGE);
  if (academicYear !== currentYear) {
    throw new Error(`لا تُولَّد الرسوم إلا للسنة الدراسية الحالية (${currentYear}).`);
  }
  return academicYear;
}

const INVALID_MONTH_MESSAGE = 'الشهر غير صالح: يجب أن يكون عدداً صحيحاً من 1 إلى 12.';

/**
 * The month (1-12) a monthly charge is billed for; anything else is refused.
 * @param {number|string} month
 * @returns {number}
 */
function toBillingMonthNumber(month) {
  const number = typeof month === 'string' && month.trim() !== '' ? Number(month) : month;
  if (!Number.isInteger(number) || number < 1 || number > 12) {
    throw new Error(INVALID_MONTH_MESSAGE);
  }
  return number;
}

/**
 * The configured academic-year start month and the current academic year, for the renderer,
 * which must use the same year as the charges it shows and the payments it records.
 * @returns {Promise<{startMonth: number, academicYear: string}>}
 */
async function getAcademicYearInfo() {
  const startMonth = parseInt((await getSetting('academic_year_start_month')) || '9', 10) || 9;
  return { startMonth, academicYear: getCurrentAcademicYear(startMonth) };
}

/**
 * Normalizes an academic-year value to the canonical "YYYY-YYYY" format.
 * A bare year like "2026" is treated as the academic year ending in that
 * calendar year (i.e. "2025-2026"), keeping every table consistent.
 * @param {string|null|undefined} value The academic year value to normalize.
 * @returns {string|null} The normalized academic year, or null when absent.
 */
function normalizeAcademicYear(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{4}$/.test(s)) return s;
  if (/^\d{4}$/.test(s)) {
    const year = parseInt(s, 10);
    return `${year - 1}-${year}`;
  }
  return s;
}

// Each class takes its payment system (MONTHLY/ANNUAL) from its age group.
const ENROLLED_CLASSES_SQL = `
  SELECT c.id, c.name, c.fee_type, c.monthly_fee,
         COALESCE(ag.payment_frequency, 'MONTHLY') AS payment_frequency
  FROM classes c
  JOIN class_students cs ON c.id = cs.class_id
  LEFT JOIN age_groups ag ON ag.id = c.age_group_id
  WHERE cs.student_id = ? AND c.status = 'active' AND c.deleted_at IS NULL
`;

// The age groups of a student's active classes, with their fee amounts (NULL = branch amount),
// payment system, and whether the student has a standard class in the group (only those set
// the student's payment system and fee group, see resolvePaymentFrequencyFromClasses and
// resolveStudentFeeGroup).
const ENROLLED_FEE_GROUPS_SQL = `
  SELECT ag.id, ag.name, ag.min_age, ag.annual_fee, ag.monthly_fee, ag.payment_frequency,
         MAX(CASE WHEN c.fee_type = 'standard' THEN 1 ELSE 0 END) AS has_standard
  FROM classes c
  JOIN class_students cs ON c.id = cs.class_id
  JOIN age_groups ag ON ag.id = c.age_group_id
  WHERE cs.student_id = ? AND c.status = 'active' AND c.deleted_at IS NULL
  GROUP BY ag.id
  ORDER BY ag.min_age, ag.id
`;

/**
 * The branch fee amounts from the fee settings, used by age groups without their own fees.
 * @returns {Promise<{annual: number, monthly: number}>}
 */
async function getBranchFees() {
  return {
    annual: parseFloat((await getSetting('annual_fee')) || '0') || 0,
    monthly: parseFloat((await getSetting('standard_monthly_fee')) || '0') || 0,
  };
}

/**
 * Whether any annual / monthly fee is configured, for the branch or for an active age group.
 * @returns {Promise<{annual: boolean, monthly: boolean}>}
 */
async function getConfiguredFeeKinds(branchFees = null) {
  const fees = branchFees || (await getBranchFees());
  const groups =
    (await db.getQuery(
      `SELECT MAX(CASE WHEN annual_fee > 0 THEN 1 ELSE 0 END) AS annual,
              MAX(CASE WHEN monthly_fee > 0 THEN 1 ELSE 0 END) AS monthly
       FROM age_groups WHERE is_active = 1`,
    )) || {};
  return {
    annual: fees.annual > 0 || Number(groups.annual) === 1,
    monthly: fees.monthly > 0 || Number(groups.monthly) === 1,
  };
}

/**
 * Works out which age group's fees a student pays.
 * - No class in an age group: the branch amounts.
 * - Only the age groups of the student's standard classes count when the student has one: a
 *   special class of another age group adds its own fee to the month, never that group's fees.
 * - One age group, or several with the same amounts: that amount.
 * - Several age groups with different amounts: the group an administrator chose for the student
 *   (students.fee_age_group_id); until one is chosen, the group with the higher fee, and
 *   `needsChoice` is true so the fees list can flag the student. A student billed annually
 *   (a standard class in an ANNUAL group) defaults to the ANNUAL group with the higher annual
 *   fee, so the amount comes from a group whose payment system the student follows.
 * @param {number} studentId
 * @param {{annual: number, monthly: number}} [branchFees] Branch amounts, when already loaded.
 * @returns {Promise<{annualFee: number, monthlyFee: number, group: object|null, groups: Array, needsChoice: boolean}>}
 */
async function resolveStudentFeeGroup(studentId, branchFees = null) {
  const fees = branchFees || (await getBranchFees());
  const rows = ((await db.allQuery(ENROLLED_FEE_GROUPS_SQL, [studentId])) || []).filter(
    (row) => row && row.id !== undefined && row.id !== null,
  );
  const standardRows = rows.filter((row) => Number(row.has_standard) === 1);
  const groups = (standardRows.length > 0 ? standardRows : rows).map((row) => ({
    id: row.id,
    name: row.name,
    annualFee: row.annual_fee ?? fees.annual,
    monthlyFee: row.monthly_fee ?? fees.monthly,
    paysAnnually: row.payment_frequency === 'ANNUAL' && Number(row.has_standard) === 1,
  }));

  if (groups.length === 0) {
    return {
      annualFee: fees.annual,
      monthlyFee: fees.monthly,
      group: null,
      groups,
      needsChoice: false,
    };
  }

  const student = await db.getQuery('SELECT fee_age_group_id FROM students WHERE id = ?', [
    studentId,
  ]);
  const chosen = groups.find((g) => Number(g.id) === Number(student?.fee_age_group_id));
  const amountsDiffer = groups.some(
    (g) => g.annualFee !== groups[0].annualFee || g.monthlyFee !== groups[0].monthlyFee,
  );
  const annualGroups = groups.filter((g) => g.paysAnnually);
  const group =
    chosen ||
    (annualGroups.length > 0
      ? [...annualGroups].sort(
          (a, b) => b.annualFee - a.annualFee || b.monthlyFee - a.monthlyFee,
        )[0]
      : [...groups].sort((a, b) => b.monthlyFee - a.monthlyFee || b.annualFee - a.annualFee)[0]);

  return {
    annualFee: group.annualFee,
    monthlyFee: group.monthlyFee,
    group,
    groups,
    needsChoice: amountsDiffer && !chosen,
  };
}

/**
 * Re-bills this academic year's annual charge of a student at their current age group's fee,
 * as long as nothing has been paid on it (a paid or partly paid charge is never changed, nor a
 * charge cancelled with its deleted student). When the student owes no annual fee any more (e.g.
 * moved from an age group that pays annually to one without an annual fee), the unpaid charge
 * goes.
 * @param {number} studentId
 * @param {string} academicYear
 * @returns {Promise<{updated: number, removed: number}>} 1 when the charge was re-billed or
 *   removed, else 0.
 */
async function rebillUnpaidAnnualCharge(studentId, academicYear) {
  const { annualFee } = await resolveStudentFeeGroup(studentId);
  const unpaidAnnualCharge = `student_id = ? AND fee_type = 'ANNUAL' AND academic_year = ?
       AND ${nothingPaidSql()} AND cancelled_at IS NULL`;
  if (!(annualFee > 0)) {
    const { changes } = await db.runQuery(
      `DELETE FROM student_fee_charges
       WHERE ${unpaidAnnualCharge}
         AND NOT EXISTS (
           SELECT 1 FROM student_payment_breakdown b
           WHERE b.student_fee_charge_id = student_fee_charges.id
         )`,
      [studentId, academicYear],
    );
    return { updated: 0, removed: changes || 0 };
  }
  const { changes } = await db.runQuery(
    `UPDATE student_fee_charges SET amount = ?
     WHERE ${unpaidAnnualCharge} AND amount != ?`,
    [annualFee, studentId, academicYear, annualFee],
  );
  return { updated: changes || 0, removed: 0 };
}

/**
 * Resolves a student's payment frequency from their active classes' age groups.
 * The most restrictive frequency wins: if any standard class is ANNUAL, the student pays ANNUAL.
 * @param {Array<{fee_type: string, payment_frequency: string}>} enrolledClasses Active classes of the student.
 * @returns {'MONTHLY'|'ANNUAL'} The resolved payment frequency.
 */
function resolvePaymentFrequencyFromClasses(enrolledClasses) {
  return enrolledClasses.some((c) => c.fee_type === 'standard' && c.payment_frequency === 'ANNUAL')
    ? 'ANNUAL'
    : 'MONTHLY';
}

/**
 * Resolves the payment frequency for a specific student.
 * @param {number} studentId Student ID.
 * @returns {Promise<'MONTHLY'|'ANNUAL'>} The resolved payment frequency.
 */
async function getStudentPaymentFrequency(studentId) {
  const enrolledClasses = await db.allQuery(ENROLLED_CLASSES_SQL, [studentId]);
  return resolvePaymentFrequencyFromClasses(enrolledClasses);
}

/**
 * Builds the Arabic description for a monthly charge.
 * ANNUAL-frequency charges are labelled "(دفع سنوي)".
 * @param {string} monthName Arabic month name.
 * @param {string} academicYear Academic year string.
 * @param {'MONTHLY'|'ANNUAL'} paymentFrequency Resolved payment frequency.
 * @returns {string} The charge description.
 */
function buildMonthlyChargeDescription(monthName, academicYear, paymentFrequency) {
  return paymentFrequency === 'ANNUAL'
    ? `رسوم شهرية ${monthName} (دفع سنوي) - ${academicYear}`
    : `رسوم شهرية ${monthName} - ${academicYear}`;
}

// ============================================
// CHARGE GENERATION
// ============================================

/**
 * Generates annual fee charges for all eligible students.
 * @param {string} [academicYear] "YYYY-YYYY"; the current academic year when empty.
 */
async function generateAnnualFeeCharges(academicYear) {
  academicYear = await resolveFeeAcademicYear(academicYear);
  return db.withTransaction(async () => {
    const branchFees = await getBranchFees();
    if (!(await getConfiguredFeeKinds(branchFees)).annual) {
      logWarn('[FeeGen] Annual fee is not set or zero. Skipping charge generation.');
      return { success: true, message: 'Skipped: Fee not configured' };
    }

    const students = await db.allQuery(
      "SELECT id FROM students WHERE status = 'active' AND deleted_at IS NULL AND (fee_category = 'CAN_PAY' OR fee_category = 'SPONSORED')",
    );

    const chargeDate = toLocalISODate();
    let createdCount = 0;

    for (const student of students) {
      const existingCharge = await db.getQuery(
        `SELECT id FROM student_fee_charges WHERE student_id = ? AND fee_type = 'ANNUAL' AND academic_year = ?`,
        [student.id, academicYear],
      );

      if (!existingCharge) {
        // The annual fee of the student's age group (or the branch fee).
        const { annualFee } = await resolveStudentFeeGroup(student.id, branchFees);
        if (!(annualFee > 0)) continue;
        const { changes } = await db.runQuery(
          `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status)
         VALUES (?, ?, 'ANNUAL', ?, ?, ?, 'UNPAID') ON CONFLICT DO NOTHING`,
          [student.id, chargeDate, `رسوم سنوية - ${academicYear}`, annualFee, academicYear],
        );
        createdCount += changes;
      }
    }
    log(`[FeeGen] Generated ${createdCount} annual charges for ${academicYear}`);
    return { success: true, createdCount };
  });
}

/**
 * Generates monthly fee charges for all eligible students.
 * @param {string} [academicYear] "YYYY-YYYY"; the current academic year when empty.
 * @param {number} month The month for which to generate charges (1-12).
 * @param {object} [options]
 * @param {boolean} [options.force] Whether to force regeneration even if charges exist (default: false)
 * @param {boolean} [options.useTransaction] Whether to wrap in a transaction (default: true).
 *   db.withTransaction is nesting-safe, so callers already inside a transaction can rely on it.
 */
async function generateMonthlyFeeCharges(academicYear, month, options = {}) {
  const { force = false } = options;
  // Refused here, not reported as a skipped run below: nothing is billed for a wrong period.
  academicYear = await resolveFeeAcademicYear(academicYear);
  month = toBillingMonthNumber(month);
  return db
    .withTransaction(async () => {
      const branchFees = await getBranchFees();
      const hasSpecialFeeClasses = await db.getQuery(
        "SELECT 1 AS found FROM classes WHERE status = 'active' AND deleted_at IS NULL AND fee_type = 'special' AND monthly_fee > 0 LIMIT 1",
      );

      if (!(await getConfiguredFeeKinds(branchFees)).monthly && !hasSpecialFeeClasses) {
        logWarn(
          `[FeeGen] Standard monthly fee is not set or zero. Skipping monthly charges for month ${month}.`,
        );
        return { success: true, message: 'Skipped: Fee not configured' };
      }

      const chargeDate = toLocalISODate();
      const billingMonth = `${academicYear}-${month.toString().padStart(2, '0')}`;
      const monthNames = [
        'يناير',
        'فبراير',
        'مارس',
        'أبريل',
        'مايو',
        'يونيو',
        'يوليو',
        'أغسطس',
        'سبتمبر',
        'أكتوبر',
        'نوفمبر',
        'ديسمبر',
      ];
      const monthName = monthNames[month - 1];

      const students = await db.allQuery(
        "SELECT id, gender, discount_percentage FROM students WHERE status = 'active' AND deleted_at IS NULL AND (fee_category = 'CAN_PAY' OR fee_category = 'SPONSORED')",
      );

      let createdCount = 0;
      // Students billed annually, logged once rather than one line each on every start-up.
      let annualPayers = 0;

      for (const student of students) {
        const existingCharge = await db.getQuery(
          `SELECT id, amount_paid FROM student_fee_charges WHERE student_id = ? AND fee_type = 'MONTHLY' AND billing_month = ?`,
          [student.id, billingMonth],
        );

        if (existingCharge && !force) continue;
        if (existingCharge && force && hasPayment(existingCharge.amount_paid)) {
          log(
            `[FeeGen] Skipping force-regeneration for student ${student.id}: existing charge has payments recorded`,
          );
          continue;
        }
        if (existingCharge && force) {
          await db.runQuery('DELETE FROM student_fee_charges WHERE id = ?', [existingCharge.id]);
        }

        const enrolledClasses = await db.allQuery(ENROLLED_CLASSES_SQL, [student.id]);
        const paymentFrequency = resolvePaymentFrequencyFromClasses(enrolledClasses);

        // Annual-only billing: ANNUAL students are billed once per academic
        // year (one ANNUAL charge) - never generate monthly charges for them.
        if (paymentFrequency === 'ANNUAL') {
          annualPayers++;
          continue;
        }

        let totalMonthlyFee = 0;
        const hasStandardClass = enrolledClasses.some((c) => c.fee_type === 'standard');
        // The monthly fee of the student's age group (or the branch fee).
        const { monthlyFee: standardMonthlyFee } = await resolveStudentFeeGroup(
          student.id,
          branchFees,
        );
        if ((enrolledClasses.length === 0 || hasStandardClass) && standardMonthlyFee > 0) {
          totalMonthlyFee += standardMonthlyFee;
        }

        enrolledClasses.forEach((c) => {
          if (c.fee_type === 'special' && c.monthly_fee > 0) totalMonthlyFee += c.monthly_fee;
        });

        if (totalMonthlyFee > 0) {
          const discount = student.discount_percentage || 0;
          if (discount > 0) totalMonthlyFee = roundCents(totalMonthlyFee * (1 - discount / 100));

          const relatedClassId = enrolledClasses.length === 1 ? enrolledClasses[0].id : null;

          const { changes } = await db.runQuery(
            `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status, payment_frequency, billing_month, related_class_id)
           VALUES (?, ?, 'MONTHLY', ?, ?, ?, 'UNPAID', ?, ?, ?) ON CONFLICT DO NOTHING`,
            [
              student.id,
              chargeDate,
              buildMonthlyChargeDescription(monthName, academicYear, paymentFrequency),
              totalMonthlyFee,
              academicYear,
              paymentFrequency,
              billingMonth,
              relatedClassId,
            ],
          );
          createdCount += changes;
        }
      }
      if (annualPayers > 0) {
        log(
          `[FeeGen] ${annualPayers} student(s) billed annually: no monthly charge for ${billingMonth}`,
        );
      }
      log(`[FeeGen] Generated ${createdCount} monthly charges for ${academicYear}-${month}`);
      return { success: true, createdCount };
    })
    .catch((error) => {
      logError('Error in generateMonthlyFeeCharges:', error);
      return { success: false, error: error.message };
    });
}

// ============================================
// ENROLLMENT-TRIGGERED CHARGE GENERATION
// ============================================

/**
 * Calculates monthly fees for a specific student based on current enrollments.
 * Supports both standard and special (custom) class fees.
 * @param {number} studentId - Student ID
 * @param {number} month - Month (1-12)
 * @param {string} academicYear - Academic year (e.g., "2024-2025")
 * @returns {Promise<{standard: number, custom: number, total: number}>} Fee breakdown
 */
async function calculateStudentMonthlyCharges(studentId, month, academicYear) {
  try {
    // The monthly fee of the student's age group (or the branch fee).
    const { monthlyFee: standardMonthlyFee } = await resolveStudentFeeGroup(studentId);

    const student = await db.getQuery('SELECT discount_percentage FROM students WHERE id = ?', [
      studentId,
    ]);

    const enrolledClasses = await db.allQuery(ENROLLED_CLASSES_SQL, [studentId]);

    // Annual-only billing: ANNUAL students get one ANNUAL charge per academic
    // year and no monthly charges (standard or special), so their monthly fee
    // is zero by design.
    const paymentFrequency = resolvePaymentFrequencyFromClasses(enrolledClasses);
    if (paymentFrequency === 'ANNUAL') {
      log(`[FeeCalc] Student ${studentId} is billed ANNUALLY - no monthly charges.`);
      return { standard: 0, custom: 0, total: 0, relatedClassId: null };
    }

    let fees = {
      standard: 0,
      custom: 0,
      total: 0,
      relatedClassId: enrolledClasses.length === 1 ? enrolledClasses[0].id : null,
    };

    const hasStandardClass = enrolledClasses.some((c) => c.fee_type === 'standard');
    const hasSpecialClass = enrolledClasses.some((c) => c.fee_type === 'special');

    log(
      `[FeeCalc] Student ${studentId}, Month ${month}/${academicYear}: ${enrolledClasses.length} classes enrolled`,
    );
    log(`[FeeCalc] - Standard: ${hasStandardClass}, Special: ${hasSpecialClass}`);

    // Apply standard fee if student has standard class or no classes
    if ((enrolledClasses.length === 0 || hasStandardClass) && standardMonthlyFee > 0) {
      fees.standard = standardMonthlyFee;
      log(`[FeeCalc] - Applied standard fee: ${standardMonthlyFee} DT`);
    }

    // Sum custom fees from special classes
    enrolledClasses.forEach((c) => {
      if (c.fee_type === 'special' && c.monthly_fee > 0) {
        fees.custom += c.monthly_fee;
        log(`[FeeCalc] - Added special class fee (${c.name}): ${c.monthly_fee} DT`);
      }
    });

    fees.total = fees.standard + fees.custom;

    // Apply student discount if exists
    if (student?.discount_percentage > 0) {
      const discountAmount = fees.total * (student.discount_percentage / 100);
      fees.total = roundCents(fees.total * (1 - student.discount_percentage / 100));
      log(`[FeeCalc] - Applied discount (${student.discount_percentage}%): -${discountAmount} DT`);
    }

    log(
      `[FeeCalc] - TOTAL for student ${studentId}: ${fees.total} DT (standard: ${fees.standard}, custom: ${fees.custom})`,
    );

    return fees;
  } catch (error) {
    logError(
      `[calculateStudentMonthlyCharges] Error calculating fees for student ${studentId}:`,
      error,
    );
    return { standard: 0, custom: 0, total: 0, relatedClassId: null };
  }
}

/**
 * Bills a student's charges of an academic year as they are owed now, in one transaction:
 * - the annual charge: billed when missing (an annual fee above 0 for the student's age group or
 *   the branch), billed again at the current fee while nothing is paid on it;
 * - the current month: billed, billed again at the current fees, or removed when the student owes
 *   no month any more (e.g. the age group pays annually), while nothing is paid on it.
 *   The annual charge likewise goes, unpaid, when the student owes no annual fee any more.
 * A month is only billed once it starts. Charges with a payment, cancelled charges and every other
 * month are left as they are; run twice, it changes nothing the second time.
 * The one place a student's charges are brought up to date: the caller has checked that the
 * student is active, not deleted and pays fees, and holds the student's charge lock (see
 * refreshStudentCharges and triggerChargeRegenerationForStudent).
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY".
 * @returns {Promise<{createdCount: number, updatedCount: number, removedCount: number}>} New
 *   charges, unpaid charges billed again at another amount, unpaid charges no longer owed.
 */
async function syncStudentCharges(studentId, academicYear) {
  const currentMonth = new Date().getMonth() + 1;

  return db.withTransaction(async () => {
    let createdCount = 0;
    let updatedCount = 0;
    let removedCount = 0;

    const existingAnnualCharge = await db.getQuery(
      `
      SELECT id FROM student_fee_charges
      WHERE student_id = ? AND fee_type = 'ANNUAL' AND academic_year = ?
    `,
      [studentId, academicYear],
    );

    if (!existingAnnualCharge) {
      const { annualFee } = await resolveStudentFeeGroup(studentId);
      if (annualFee > 0) {
        const { changes } = await db.runQuery(
          `
          INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status)
          VALUES (?, ?, 'ANNUAL', ?, ?, ?, 'UNPAID') ON CONFLICT DO NOTHING
        `,
          [studentId, toLocalISODate(), `رسوم سنوية - ${academicYear}`, annualFee, academicYear],
        );
        createdCount += changes;
        if (changes) log(`[ChargeSync] Annual charge billed to student ${studentId}`);
      }
    } else {
      // Still unpaid: billed at the fee of the student's current age group, or removed when the
      // student owes no annual fee any more.
      const { updated, removed } = await rebillUnpaidAnnualCharge(studentId, academicYear);
      updatedCount += updated;
      removedCount += removed;
    }

    // The current month. A failure here is not swallowed: the transaction then rolls back.
    const currentMonthFees = await calculateStudentMonthlyCharges(
      studentId,
      currentMonth,
      academicYear,
    );
    const currentBillingMonth = `${academicYear}-${currentMonth.toString().padStart(2, '0')}`;
    const existingCharges = await db.allQuery(
      `SELECT id, amount, amount_paid, cancelled_at, description, payment_frequency, related_class_id
       FROM student_fee_charges WHERE student_id = ? AND fee_type = 'MONTHLY' AND billing_month = ?`,
      [studentId, currentBillingMonth],
    );
    // Never delete charges with recorded payments - regeneration would lose payment history and
    // its student_payment_breakdown rows - nor a cancelled charge, which a restore of its student
    // brings back.
    const mustKeep = existingCharges.some((c) => hasPayment(c.amount_paid) || c.cancelled_at);
    const deleteCurrentMonth = () =>
      db.runQuery(
        `
        DELETE FROM student_fee_charges
        WHERE student_id = ?
        AND fee_type = 'MONTHLY'
        AND billing_month = ?
      `,
        [studentId, currentBillingMonth],
      );

    if (mustKeep) {
      log(
        `[ChargeSync] ⓘ ${currentBillingMonth} of student ${studentId} kept: existing charge(s) have payments recorded or are cancelled`,
      );
    } else if (currentMonthFees.total > 0) {
      const paymentFrequency = await getStudentPaymentFrequency(studentId);
      const monthNames = [
        'يناير',
        'فبراير',
        'مارس',
        'أبريل',
        'مايو',
        'يونيو',
        'يوليو',
        'أغسطس',
        'سبتمبر',
        'أكتوبر',
        'نوفمبر',
        'ديسمبر',
      ];
      const description = buildMonthlyChargeDescription(
        monthNames[currentMonth - 1],
        academicYear,
        paymentFrequency,
      );
      // Already billed as it would be now: left as it is. Amounts are compared to the millime, so
      // a fee change of less than a cent is billed too.
      const [existing] = existingCharges;
      const unchanged =
        existingCharges.length === 1 &&
        toMillimes(existing.amount) === toMillimes(currentMonthFees.total) &&
        existing.payment_frequency === paymentFrequency &&
        (existing.related_class_id ?? null) === (currentMonthFees.relatedClassId ?? null) &&
        existing.description === description;

      if (!unchanged) {
        await deleteCurrentMonth();
        await db.runQuery(
          `
          INSERT INTO student_fee_charges
          (student_id, charge_date, fee_type, description, amount, academic_year, status, payment_frequency, billing_month, related_class_id)
          VALUES (?, ?, 'MONTHLY', ?, ?, ?, 'UNPAID', ?, ?, ?)
        `,
          [
            studentId,
            toLocalISODate(),
            description,
            currentMonthFees.total,
            academicYear,
            paymentFrequency,
            currentBillingMonth,
            currentMonthFees.relatedClassId,
          ],
        );
        if (existingCharges.length === 0) createdCount++;
        else updatedCount++;
        log(
          `[ChargeSync] ${currentBillingMonth} billed to student ${studentId}: ${currentMonthFees.total} DT (${paymentFrequency})`,
        );
      }
    } else if (existingCharges.length > 0) {
      // No month is owed any more (e.g. the student's age group pays annually): the unpaid
      // charge of the month goes.
      await deleteCurrentMonth();
      removedCount += existingCharges.length;
      log(`[ChargeSync] ${currentBillingMonth} of student ${studentId} removed: no month owed`);
    }

    return { createdCount, updatedCount, removedCount };
  });
}

/**
 * Bills a student's current charges again after a change to what the student pays: the classes
 * (student form or class enrolment dialog), the discount, the fee category, the status, a
 * restore, the chosen fee group or the fees of an age group. The same billing as
 * refreshStudentCharges (see syncStudentCharges), for the current academic year. Never throws:
 * a failure is logged and returned, so the change that called it is kept.
 * @param {number} studentId - Student ID
 * @param {Object} [options]
 * @param {number} [options.userId] - User performing the action (for audit)
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function triggerChargeRegenerationForStudent(studentId, options = {}) {
  // RACE CONDITION FIX: Check if this student is already being processed
  if (!acquireChargeRegenerationLock(studentId)) {
    log(
      `[ChargeRegen] ⚠️ Charge regeneration already in progress for student ${studentId} - rejecting duplicate request`,
    );
    return { success: false, message: 'Charge regeneration already in progress for this student' };
  }

  try {
    const student = await db.getQuery(
      'SELECT id, status, fee_category, deleted_at FROM students WHERE id = ?',
      [studentId],
    );

    // A deleted student is never billed again (a restore brings their charges back).
    if (!student || student.deleted_at) {
      log(`[ChargeRegen] ❌ Student ${studentId} not found`);
      return { success: false, message: 'Student not found' };
    }

    if (student.status !== 'active' || student.fee_category === 'EXEMPT') {
      log(`[ChargeRegen] ⚠️ Student ${studentId} not eligible for charges`);
      return { success: true, message: 'Student not eligible for charges' };
    }

    const academicYear = await getConfiguredAcademicYear();
    const { createdCount, updatedCount, removedCount } = await syncStudentCharges(
      studentId,
      academicYear,
    );
    log(
      `[ChargeRegen] ✅ Student ${studentId} (${academicYear}${options.userId ? `, user ${options.userId}` : ''}): ${createdCount} billed, ${updatedCount} billed again, ${removedCount} removed`,
    );
    return { success: true, message: 'Charges regenerated successfully' };
  } catch (error) {
    logError(`[ChargeRegen] ❌ ERROR regenerating charges for student ${studentId}:`, error);
    return { success: false, message: error.message };
  } finally {
    releaseChargeRegenerationLock(studentId);
  }
}

/**
 * Bills the current charges of an age group's students again after a change to its fees or to
 * how it pays (see triggerChargeRegenerationForStudent): every student with an active class in
 * the group. What is paid is never changed.
 * @param {number} ageGroupId
 * @returns {Promise<number>} The number of students whose charges were checked.
 */
async function triggerChargeRegenerationForAgeGroup(ageGroupId) {
  const students = await db.allQuery(
    `SELECT DISTINCT cs.student_id AS id
     FROM class_students cs
     JOIN classes c ON c.id = cs.class_id
     WHERE c.age_group_id = ? AND c.status = 'active' AND c.deleted_at IS NULL
     ORDER BY cs.student_id`,
    [ageGroupId],
  );
  for (const student of students) {
    await triggerChargeRegenerationForStudent(student.id);
  }
  log(`[ChargeRegen] Age group ${ageGroupId}: charges of ${students.length} student(s) checked`);
  return students.length;
}

// ============================================
// CHARGE REFRESH FUNCTIONS
// ============================================

/**
 * Refreshes charges for a specific student: the annual charge and the current month's charge,
 * billed as they are owed now (see syncStudentCharges). A month is only billed once it starts.
 * Charges with a payment, cancelled charges and every other month are left as they are.
 * Used by the fees screen and for a new student.
 * @param {number} studentId The ID of the student whose charges to refresh
 * @param {string} academicYear "YYYY-YYYY" (optional, uses current if not provided)
 * @param {number} userId The ID of the user performing the refresh (for audit trail)
 * @returns {Promise<object>} Result object with success status and details: createdCount (new
 *   charges), updatedCount (unpaid charges billed again at another amount), removedCount (unpaid
 *   charges no longer owed), chargesGenerated (created and updated).
 */
async function refreshStudentCharges(studentId, academicYear = null, userId = null) {
  if (!acquireChargeRegenerationLock(studentId)) {
    log(
      `[refreshStudentCharges] ⚠️ Charge refresh already in progress for student ${studentId} - rejecting duplicate request`,
    );
    return { success: false, message: 'Charge refresh already in progress for this student' };
  }

  try {
    log(`[refreshStudentCharges] Starting charge refresh for student ${studentId}`);

    // Get student details to validate and get current context
    const student = await db.getQuery('SELECT * FROM students WHERE id = ?', [studentId]);
    if (!student) {
      throw new Error('Student not found');
    }

    if (student.status !== 'active' || student.deleted_at) {
      log(`[refreshStudentCharges] Student ${studentId} is not active - skipping`);
      return {
        success: true,
        message: 'Student is not active - no charges generated',
        chargesGenerated: 0,
      };
    }

    if (student.fee_category === 'EXEMPT') {
      log(`[refreshStudentCharges] Student ${studentId} is exempt from fees - skipping`);
      return {
        success: true,
        message: 'Student is exempt from fees - no charges generated',
        chargesGenerated: 0,
      };
    }

    // Determine academic year
    const currentAcademicYear = await resolveFeeAcademicYear(academicYear);
    log(`[refreshStudentCharges] Using academic year: ${currentAcademicYear}`);

    const { createdCount, updatedCount, removedCount } = await syncStudentCharges(
      studentId,
      currentAcademicYear,
    );
    const chargesGenerated = createdCount + updatedCount;

    // Log the refresh operation for audit trail
    if (userId) {
      const auditNote = `Charge refresh performed for student ${student.name} (${student.matricule}). Generated ${chargesGenerated} charge(s).`;
      log(`[AUDIT] ${auditNote}`);
      // Note: Could add to audit log table if system has one
    }

    log(
      `[refreshStudentCharges] Successfully refreshed charges for student ${studentId}. Generated: ${chargesGenerated} charges`,
    );

    return {
      success: true,
      message: `تم تحديث الرسوم للطالب ${student.name} بنجاح`,
      studentId,
      studentName: student.name,
      chargesGenerated,
      createdCount,
      updatedCount,
      removedCount,
      academicYear: currentAcademicYear,
    };
  } catch (error) {
    logError('Error in refreshStudentCharges:', error);
    throw new Error(`فشل في تحديث الرسوم: ${error.message}`);
  } finally {
    releaseChargeRegenerationLock(studentId);
  }
}

/**
 * Identifies students who enrolled in special classes AFTER their initial charges were generated.
 * These students need their charges refreshed to include the new special class fees.
 *
 * @param {string} academicYear The academic year to check (optional, uses current if not provided)
 * @returns {Promise<Array>} Array of student IDs who need charge refresh
 */
async function identifyStudentsNeedingChargeRefresh(academicYear = null) {
  const currentAcademicYear = academicYear || (await getConfiguredAcademicYear());
  log(
    `[identifyStudentsNeedingChargeRefresh] Checking for students needing refresh in academic year: ${currentAcademicYear}`,
  );

  // Find students who:
  // 1. Have active enrollments in special classes
  // 2. Have charge records for the current academic year
  // 3. But the charges don't reflect their special class fees (enrolled after charges were generated)

  const studentsNeedingRefresh = await db.allQuery(
    `
    SELECT DISTINCT
      s.id,
      s.name,
      s.matricule,
      cs.enrollment_date as class_enrollment_date,
      MIN(sfc.charge_date) as first_charge_date
    FROM students s
    JOIN class_students cs ON s.id = cs.student_id
    JOIN classes c ON cs.class_id = c.id
    LEFT JOIN student_fee_charges sfc ON s.id = sfc.student_id AND sfc.academic_year = ?
    WHERE s.status = 'active' AND s.deleted_at IS NULL
      AND s.fee_category IN ('CAN_PAY', 'SPONSORED')
      AND c.status = 'active' AND c.deleted_at IS NULL
      AND c.fee_type = 'special'
      AND sfc.id IS NOT NULL
    GROUP BY s.id, s.name, s.matricule, cs.enrollment_date
    HAVING cs.enrollment_date > MIN(sfc.charge_date)
    ORDER BY s.name
  `,
    [currentAcademicYear],
  );

  log(
    `[identifyStudentsNeedingChargeRefresh] Found ${studentsNeedingRefresh.length} students who enrolled in special classes after initial charges`,
  );

  return studentsNeedingRefresh.map((student) => ({
    id: student.id,
    name: student.name,
    matricule: student.matricule,
    classEnrollmentDate: student.class_enrollment_date,
    firstChargeDate: student.first_charge_date,
  }));
}

/**
 * Refreshes charges for students who enrolled in special classes AFTER their initial charges were generated.
 * This is useful for cases where students join special classes with custom fees after regular charges were already created.
 *
 * @param {string} academicYear The academic year for which to generate charges (optional, uses current if not provided)
 * @param {number} userId The ID of the user performing the refresh (for audit trail)
 * @returns {Promise<object>} Result object with success status and details
 */
async function refreshStudentsNeedingChargeRefresh(academicYear = null, userId = null) {
  try {
    log(
      '[refreshStudentsNeedingChargeRefresh] Starting selective charge refresh for students with new special class enrollments',
    );

    // Determine academic year
    const currentAcademicYear = academicYear || (await getConfiguredAcademicYear());
    log(`[refreshStudentsNeedingChargeRefresh] Using academic year: ${currentAcademicYear}`);

    // Identify students who need refresh
    const studentsNeedingRefresh = await identifyStudentsNeedingChargeRefresh(currentAcademicYear);

    if (studentsNeedingRefresh.length === 0) {
      log('[refreshStudentsNeedingChargeRefresh] No students found who need charge refresh');
      return {
        success: true,
        message:
          'لا توجد طلاب يحتاجون تحديث الرسوم (لم يتم العثور على طلاب التحقوا بدروس خاصة بعد إنشاء الرسوم الأولية)',
        studentsProcessed: 0,
        chargesGenerated: 0,
      };
    }

    log(
      `[refreshStudentsNeedingChargeRefresh] Processing ${studentsNeedingRefresh.length} students who enrolled in special classes after initial charges`,
    );

    const result = await db.withTransaction(async () => {
      let totalChargesGenerated = 0;
      const results = [];

      // Process each student individually to avoid cascading failures
      for (const student of studentsNeedingRefresh) {
        try {
          log(
            `[refreshStudentsNeedingChargeRefresh] Processing student ${student.id} (${student.name}) - enrolled ${student.classEnrollmentDate}, first charged ${student.firstChargeDate}`,
          );

          let studentChargesGenerated = 0;

          // Regenerate this student's current month charge so any newly enrolled
          // special-class fees are included. Per-student regeneration is O(N) and
          // actually targets the student that needs the refresh.
          const regenResult = await triggerChargeRegenerationForStudent(student.id, {
            regenCurrentMonth: true,
          });

          if (regenResult.success) {
            studentChargesGenerated = 1;
            log(
              `[refreshStudentsNeedingChargeRefresh] Regenerated charges for student ${student.id}: ${regenResult.message}`,
            );
          } else {
            log(
              `[refreshStudentsNeedingChargeRefresh] Skipped regeneration for student ${student.id}: ${regenResult.message}`,
            );
          }

          totalChargesGenerated += studentChargesGenerated;

          results.push({
            studentId: student.id,
            studentName: student.name,
            matricule: student.matricule,
            chargesGenerated: studentChargesGenerated,
            classEnrollmentDate: student.classEnrollmentDate,
            firstChargeDate: student.firstChargeDate,
            success: regenResult.success,
          });

          log(
            `[refreshStudentsNeedingChargeRefresh] Processed student ${student.id}: regenerated ${studentChargesGenerated} charge(s)`,
          );
        } catch (studentError) {
          logError(
            `[refreshStudentsNeedingChargeRefresh] Error processing student ${student.id}:`,
            studentError,
          );
          results.push({
            studentId: student.id,
            studentName: student.name,
            matricule: student.matricule,
            chargesGenerated: 0,
            success: false,
            error: studentError.message,
          });
          // Continue with next student rather than failing the entire operation
        }
      }

      // Log the selective refresh operation for audit trail
      if (userId) {
        const auditNote = `Selective charge refresh performed by user ${userId}. Processed ${studentsNeedingRefresh.length} students who enrolled in special classes after initial charges. Generated ${totalChargesGenerated} total charge(s).`;
        log(`[AUDIT] ${auditNote}`);
        // Note: Could add to audit log table if system has one
      }

      const successfulResults = results.filter((r) => r.success);
      const failedResults = results.filter((r) => !r.success);
      return {
        success: true,
        message: `تم تحديث الرسوم لـ ${successfulResults.length} من ${studentsNeedingRefresh.length} طالب التحقوا بدروس خاصة${failedResults.length > 0 ? ` (${failedResults.length} فشل)` : ''}`,
        studentsProcessed: studentsNeedingRefresh.length,
        chargesGenerated: totalChargesGenerated,
        studentsNeedingRefresh: successfulResults,
        failedResults: failedResults.length > 0 ? failedResults : undefined,
      };
    });
    log(
      `[refreshStudentsNeedingChargeRefresh] Successfully completed selective refresh. Processed: ${studentsNeedingRefresh.length}, Generated: ${result.chargesGenerated} charges`,
    );

    return result;
  } catch (error) {
    logError('Error in refreshStudentsNeedingChargeRefresh:', error);
    throw new Error(`فشل في تحديث الرسوم: ${error.message}`);
  }
}

/**
 * Refreshes charges for all active students: the annual charge and the current month's charge.
 * A month is only billed once it starts.
 * This is useful for system-wide fee structure changes or bulk updates.
 * @param {string} academicYear The academic year for which to generate charges (optional, uses current if not provided)
 * @param {number} userId The ID of the user performing the refresh (for audit trail)
 * @returns {Promise<object>} Result object with success status and details
 */
async function refreshAllStudentCharges(academicYear = null, userId = null) {
  return db.withTransaction(async () => {
    log('[refreshAllStudentCharges] Starting bulk charge refresh for all students');

    const currentAcademicYear = await resolveFeeAcademicYear(academicYear);
    const now = new Date();
    const currentMonth = now.getMonth() + 1;

    const students = await db.allQuery(
      "SELECT id, name, matricule FROM students WHERE status = 'active' AND deleted_at IS NULL AND fee_category IN ('CAN_PAY', 'SPONSORED')",
    );

    if (students.length === 0) {
      log('[refreshAllStudentCharges] No eligible students found');
      return {
        success: true,
        message: 'لا توجد طلاب مؤهلون لتوليد الرسوم',
        studentsProcessed: 0,
        chargesGenerated: 0,
      };
    }

    let totalChargesGenerated = 0;
    const branchFees = await getBranchFees();
    const chargeDate = toLocalISODate();

    for (const student of students) {
      try {
        let studentChargesGenerated = 0;

        // Annual check
        const existingAnnual = await db.getQuery(
          "SELECT id FROM student_fee_charges WHERE student_id = ? AND fee_type = 'ANNUAL' AND academic_year = ?",
          [student.id, currentAcademicYear],
        );
        const { annualFee } = existingAnnual
          ? { annualFee: 0 }
          : await resolveStudentFeeGroup(student.id, branchFees);
        if (!existingAnnual && annualFee > 0) {
          const { changes } = await db.runQuery(
            "INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status) VALUES (?, ?, 'ANNUAL', ?, ?, ?, 'UNPAID') ON CONFLICT DO NOTHING",
            [
              student.id,
              chargeDate,
              `رسوم سنوية - ${currentAcademicYear}`,
              annualFee,
              currentAcademicYear,
            ],
          );
          studentChargesGenerated += changes;
        }

        totalChargesGenerated += studentChargesGenerated;
      } catch (studentError) {
        logError(
          `[refreshAllStudentCharges] Error processing student ${student.id}:`,
          studentError,
        );
      }
    }

    // The current month's charges, for every eligible student at once.
    const monthly = await generateMonthlyFeeCharges(currentAcademicYear, currentMonth, {
      force: false,
    });
    totalChargesGenerated += monthly?.createdCount || 0;

    if (userId) {
      log(
        `[AUDIT] Bulk charge refresh performed by user ${userId}. Processed ${students.length} students, generated ${totalChargesGenerated} charges.`,
      );
    }

    return {
      success: true,
      message: `تم تحديث الرسوم لجميع الطلاب بنجاح (معالجة ${students.length} طالب).`,
      studentsProcessed: students.length,
      chargesGenerated: totalChargesGenerated,
    };
  });
}

// ============================================
// FEE STATUS & PAYMENT
// ============================================

/**
 * Gets the fee status for a single student.
 * @param {number} studentId The ID of the student.
 * @param {string} [academicYear] When provided, only charges of that academic year are considered,
 *   plus the student's credit from any year: a payment uses available credit whatever year it
 *   was recorded in, so it is shown with the year the student is paying now.
 * @returns {Promise<object>} An object containing the student's fee status.
 */
async function getStudentFeeStatus(studentId, academicYear = null) {
  try {
    const normalizedYear = normalizeAcademicYear(academicYear);
    const charges = await db.allQuery(
      // Cancelled charges (of a deleted student) are history, not money owed.
      `SELECT * FROM student_fee_charges WHERE student_id = ? AND cancelled_at IS NULL${
        normalizedYear ? " AND (academic_year = ? OR fee_type = 'CREDIT')" : ''
      }`,
      normalizedYear ? [studentId, normalizedYear] : [studentId],
    );

    let totalDue = 0;
    let totalPaid = 0;
    let totalCredit = 0;

    for (const charge of charges) {
      if (charge.fee_type === 'CREDIT') {
        // Credit charges reduce the balance (they're prepaid amounts)
        totalCredit += charge.amount_paid;
      } else {
        // Regular charges increase the amount due
        totalDue += charge.amount;
        totalPaid += charge.amount_paid;
      }
    }

    // Round to cents so a fully-paid student never shows a floating-point residue
    totalDue = Math.round(totalDue * 100) / 100;
    totalPaid = Math.round(totalPaid * 100) / 100;
    totalCredit = Math.round(totalCredit * 100) / 100;

    // Balance = amount due - amount paid - credit
    const balance = Math.round((totalDue - totalPaid - totalCredit) * 100) / 100;

    return {
      charges,
      totalDue,
      totalPaid,
      totalCredit,
      balance,
    };
  } catch (error) {
    logError('Error in getStudentFeeStatus:', error);
    throw new Error('Failed to get student fee status.');
  }
}

/**
 * Sums charges into due / paid / credit / balance, rounded to cents.
 * @param {Array<object>} charges student_fee_charges rows
 * @returns {{totalDue: number, totalPaid: number, totalCredit: number, balance: number}}
 */
function summarizeCharges(charges) {
  let totalDue = 0;
  let totalPaid = 0;
  let totalCredit = 0;
  for (const charge of charges) {
    if (charge.fee_type === 'CREDIT') {
      totalCredit += charge.amount_paid;
    } else {
      totalDue += charge.amount;
      totalPaid += charge.amount_paid;
    }
  }
  const round = (n) => Math.round(n * 100) / 100;
  return {
    totalDue: round(totalDue),
    totalPaid: round(totalPaid),
    totalCredit: round(totalCredit),
    balance: round(totalDue - totalPaid - totalCredit),
  };
}

/**
 * Lists a student's arrears from academic years before the given one, one entry per year
 * that still has a balance. These are kept apart from the current year's totals. Credit is
 * left out: it counts toward the current year (see getStudentFeeStatus).
 * @param {number} studentId The ID of the student.
 * @param {string} academicYear The current academic year ("YYYY-YYYY").
 * @returns {Promise<Array<object>>} [{ academicYear, charges, totalDue, totalPaid, totalCredit, balance }]
 */
async function getStudentPreviousYearsArrears(studentId, academicYear) {
  const normalizedYear = normalizeAcademicYear(academicYear);
  if (!normalizedYear) return [];
  const charges = await db.allQuery(
    `SELECT * FROM student_fee_charges
     WHERE student_id = ? AND academic_year < ? AND fee_type != 'CREDIT' AND cancelled_at IS NULL
     ORDER BY academic_year DESC, due_date ASC, created_at ASC`,
    [studentId, normalizedYear],
  );
  const byYear = new Map();
  for (const charge of charges) {
    if (!byYear.has(charge.academic_year)) byYear.set(charge.academic_year, []);
    byYear.get(charge.academic_year).push(charge);
  }
  return [...byYear.entries()]
    .map(([year, yearCharges]) => ({
      academicYear: year,
      charges: yearCharges,
      ...summarizeCharges(yearCharges),
    }))
    .filter((year) => year.balance > 0);
}

/**
 * Gets a student's balance summary with proper positive/credit handling
 * @param {number} studentId The ID of the student.
 * @param {string} [academicYear] When provided, the totals cover that academic year only and
 *   earlier years' unpaid balances are returned separately in `previousYears`.
 * @returns {Promise<object>} Balance summary object
 */
async function getStudentBalanceSummary(studentId, academicYear = null) {
  try {
    const feeStatus = await getStudentFeeStatus(studentId, academicYear);
    const previousYears = academicYear
      ? await getStudentPreviousYearsArrears(studentId, academicYear)
      : [];
    const previousYearsBalance =
      Math.round(previousYears.reduce((sum, year) => sum + year.balance, 0) * 100) / 100;

    // Base balance calculation remains the same for compatibility
    // But we provide better display properties
    const { balance } = feeStatus;

    // Positive balance means money owed
    // Negative balance means credit available
    if (balance >= 0) {
      return {
        ...feeStatus,
        previousYears,
        previousYearsBalance,
        displayType: 'owed',
        displayAmount: balance,
        displayLabel: 'المبلغ المستحق', // Amount Owed
        displayClass: 'text-danger fw-bold',
      };
    } else {
      return {
        ...feeStatus,
        previousYears,
        previousYearsBalance,
        displayType: 'credit',
        displayAmount: Math.abs(balance), // Make positive
        displayLabel: 'رصيد متاح', // Available Credit
        displayClass: 'text-success fw-bold',
      };
    }
  } catch (error) {
    logError('Error in getStudentBalanceSummary:', error);
    throw new Error('Failed to get student balance summary.');
  }
}

/**
 * Sets the age group whose fees a student pays (for students in classes of several age groups),
 * then re-bills this academic year's charges that have no payment yet: the annual charge and
 * the current month.
 * @param {number} studentId
 * @param {number|null} ageGroupId One of the age groups of the student's classes, or null to
 *   clear the choice.
 * @returns {Promise<object>} The student's fee group after the change.
 */
async function setStudentFeeGroup(studentId, ageGroupId) {
  const current = await resolveStudentFeeGroup(studentId);
  if (ageGroupId !== null && !current.groups.some((g) => Number(g.id) === Number(ageGroupId))) {
    throw new Error('الفئة العمرية المختارة ليست من فئات فصول هذا الطالب.');
  }
  await db.runQuery('UPDATE students SET fee_age_group_id = ? WHERE id = ?', [
    ageGroupId,
    studentId,
  ]);

  // Re-bills the unpaid annual charge and the current month.
  await triggerChargeRegenerationForStudent(studentId);
  notifyFinancialDataChanged();
  return resolveStudentFeeGroup(studentId);
}

const INVALID_PAYMENT_AMOUNT_MESSAGE = 'المبلغ يجب أن يكون مليماً واحداً (0.001 د.ت) على الأقل.';
const INVALID_PAYMENT_DATE_MESSAGE =
  'تاريخ الدفع غير صالح: اكتبه سنة-شهر-يوم (2026-09-15)، ولا يمكن أن يكون بعد اليوم.';
const INVALID_PAYMENT_ACCOUNT_MESSAGE = 'الحساب المالي المختار غير موجود أو غير نشط.';
// «الخزينة», the account a payment goes to when none is chosen.
const CASH_ACCOUNT_ID = 1;

/**
 * The day a payment was received, 'YYYY-MM-DD': the given one (a real day, not after today),
 * or today when none is given. A receipt written earlier is recorded on its own day.
 * @param {string|null|undefined} paymentDate
 * @returns {string}
 */
function resolvePaymentDay(paymentDate) {
  const today = toLocalISODate();
  if (paymentDate === null || paymentDate === undefined || paymentDate === '') return today;
  const match =
    typeof paymentDate === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(paymentDate) : null;
  const isCalendarDay =
    !!match &&
    new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])).toISOString().slice(0, 10) ===
      paymentDate;
  if (!isCalendarDay || paymentDate > today) throw new Error(INVALID_PAYMENT_DATE_MESSAGE);
  return paymentDate;
}

/**
 * The academic year a payment settles: "YYYY-YYYY" (also typed "YYYY/YYYY"), or the current
 * one when none is given. Anything else is refused: a year no charge has would turn the whole
 * payment into credit, hidden from every year's history.
 * @param {string|null|undefined} academicYear
 * @returns {Promise<string>}
 */
async function resolvePaymentAcademicYear(academicYear) {
  if (academicYear === null || academicYear === undefined || academicYear === '') {
    return getConfiguredAcademicYear();
  }
  const year = canonicalAcademicYear(academicYear);
  if (!year) throw new Error(INVALID_ACADEMIC_YEAR_MESSAGE);
  return year;
}

// The order a payment settles a year's charges in: the annual charge, then the months in
// calendar order from the academic year's start month (billing_month 'YYYY-YYYY-MM' does not
// sort that way as text), then any other charge. Ties keep the query's order.
function billingOrder(charges, startMonth) {
  const rank = (charge) => {
    if (charge.fee_type === 'ANNUAL') return 0;
    const month = charge.fee_type === 'MONTHLY' && /-(\d{2})$/.exec(charge.billing_month || '');
    return month ? 1 + ((Number(month[1]) - startMonth + 12) % 12) : 13;
  };
  return [...charges].sort(
    (a, b) => String(a.academic_year).localeCompare(String(b.academic_year)) || rank(a) - rank(b),
  );
}

/**
 * Records a payment for a student, with the rules of any other income: the 500 TND cash limit
 * (and a second signature above 500 TND), an active account, and the day it was received.
 * @param {object} event The IPC event object (null when the Excel import records it).
 * @param {object} paymentDetails The details of the payment, already validated.
 * @param {{userId?: number|null}} [options] who records it, when there is no IPC event.
 * @returns {Promise<object>} The newly created student payment record.
 */
async function recordStudentPayment(event, paymentDetails, { userId } = {}) {
  const {
    student_id,
    amount,
    payment_method,
    check_number,
    payment_type,
    notes,
    academic_year,
    receipt_number,
    class_id,
    sponsor_name,
    sponsor_phone,
    account_id,
    payment_date,
  } = paymentDetails;

  log(
    `[PAYMENT_START] Recording payment for student ${student_id}, amount: ${amount}, method: ${payment_method}`,
  );

  // Counted in whole millimes from here on, so splitting the payment leaves no residue.
  const amountMillimes = toMillimes(amount);
  if (amountMillimes <= 0) throw new Error(INVALID_PAYMENT_AMOUNT_MESSAGE);
  const paymentAmount = fromMillimes(amountMillimes);
  // Tunisian law 2011-88 art. 37, as for any other income (financialHandlers).
  require('./financialHandlers').validate500TndRule(paymentAmount, payment_method);
  const paymentDay = resolvePaymentDay(payment_date);
  const normalizedAcademicYear = await resolvePaymentAcademicYear(academic_year);
  const createdByUserId = userId ?? getUserIdForEvent(event);

  try {
    log(`[PAYMENT_DB] Starting transaction...`);
    const studentPaymentId = await db.withTransaction(async () => {
      log(`[PAYMENT_DB] Transaction started successfully`);

      const payer = await db.getQuery('SELECT deleted_at FROM students WHERE id = ?', [student_id]);
      if (payer && payer.deleted_at) throw new Error('DELETED_STUDENT');

      // Validate receipt number uniqueness across all income tables
      if (receipt_number) {
        log(`[PAYMENT_RECEIPT] Validating receipt number: ${receipt_number}`);
        // Check payments table
        const existingPayment = await db.getQuery(
          'SELECT id FROM payments WHERE receipt_number = ?',
          [receipt_number],
        );

        // Check donations table
        const existingDonation = await db.getQuery(
          'SELECT id FROM donations WHERE receipt_number = ?',
          [receipt_number],
        );

        // Check student_payments table. A voided payment frees its receipt number for the
        // corrected entry (it stays on the voided row for history).
        const existingStudentPayment = await db.getQuery(
          'SELECT id FROM student_payments WHERE receipt_number = ? AND voided_at IS NULL',
          [receipt_number],
        );

        // Check unified transactions table (receipts are stored in voucher_number)
        const existingTransaction = await db.getQuery(
          'SELECT id FROM transactions WHERE voucher_number = ? AND voided_at IS NULL',
          [receipt_number],
        );

        if (existingPayment || existingDonation || existingStudentPayment || existingTransaction) {
          log(
            `[PAYMENT_RECEIPT] Duplicate receipt found - existingPayment: ${!!existingPayment}, existingDonation: ${!!existingDonation}, existingStudentPayment: ${!!existingStudentPayment}, existingTransaction: ${!!existingTransaction}`,
          );
          throw new Error('DUPLICATE_RECEIPT');
        }
        log(`[PAYMENT_RECEIPT] Receipt validation passed`);
      }

      // 1. Create a student_payment record
      log(`[PAYMENT_DB] Creating payment record...`);
      const paymentResult = await db.runQuery(
        `
      INSERT INTO student_payments (student_id, amount, payment_method, payment_type, academic_year, notes, check_number, receipt_number, class_id, sponsor_name, sponsor_phone, payment_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
        [
          student_id,
          paymentAmount,
          payment_method,
          payment_type || 'رسوم الطلاب',
          normalizedAcademicYear,
          notes,
          check_number,
          receipt_number,
          class_id,
          sponsor_name,
          sponsor_phone,
          // The day received, at the local time it is recorded (CURRENT_TIMESTAMP would be UTC).
          `${paymentDay} ${toLocalISODateTime().slice(11)}`,
        ],
      );

      const studentPaymentId = paymentResult.id;
      log(`[PAYMENT_DB] Payment record created with ID: ${studentPaymentId}`);

      // 2. First, apply payment to consume existing credit (if any)
      log(`[PAYMENT_CREDIT] Checking for existing credit for student ${student_id}...`);
      const existingCreditCharges = await db.allQuery(
        `
      SELECT * FROM student_fee_charges
      WHERE student_id = ? AND fee_type = 'CREDIT' AND amount_paid > 0
      ORDER BY created_at ASC
    `,
        [student_id],
      );

      log(`[PAYMENT_CREDIT] Found ${existingCreditCharges.length} credit charges`);
      // Cash still to apply, in millimes.
      let remainingMillimes = amountMillimes;

      // Track available credit in millimes (decremented as it is applied to charges). A float
      // residue stored as credit before amounts were counted in millimes is no credit.
      const creditPool = existingCreditCharges.map((c) => ({
        id: c.id,
        available: toMillimes(c.amount_paid),
      }));

      // 3. Apply payment to outstanding charges (FIFO), satisfying each charge
      //    from existing credit first, then from the new cash payment.
      //    Only charges of the payment's academic year are settled: arrears from earlier
      //    years are kept apart and paid with a payment recorded for that year.
      log(`[PAYMENT_CHARGES] Applying payment of ${paymentAmount} to outstanding charges...`);
      const outstandingCharges = await db.allQuery(
        `
      SELECT * FROM student_fee_charges
      WHERE student_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID') AND fee_type != 'CREDIT'
        AND academic_year = ? AND cancelled_at IS NULL
      ORDER BY due_date ASC, created_at ASC
    `,
        [student_id, normalizedAcademicYear],
      );
      const startMonth = parseInt((await getSetting('academic_year_start_month')) || '9', 10) || 9;
      const chargesInBillingOrder = billingOrder(outstandingCharges, startMonth);

      // class_id-aware allocation: when a class is specified, satisfy that
      // class's charges first (oldest first), then fall back to remaining charges.
      const outstandingChargesSorted = class_id
        ? [
            ...chargesInBillingOrder.filter((c) => Number(c.related_class_id) === Number(class_id)),
            ...chargesInBillingOrder.filter((c) => Number(c.related_class_id) !== Number(class_id)),
          ]
        : chargesInBillingOrder;

      log(
        `[PAYMENT_CHARGES] Found ${outstandingCharges.length} outstanding charges to apply payment to`,
      );

      for (const charge of outstandingChargesSorted) {
        if (remainingMillimes <= 0 && creditPool.every((c) => c.available <= 0)) break;

        // In millimes: charges stored before amounts were rounded can carry a float residue.
        const paidMillimes = toMillimes(charge.amount_paid);
        const chargeMillimes = toMillimes(charge.amount);
        const chargeBalance = chargeMillimes - paidMillimes;
        if (chargeBalance <= 0) continue;

        let fromCredit = 0;
        let chargeRemaining = chargeBalance;

        // 3a. Apply existing credit first (oldest credit first)
        for (const credit of creditPool) {
          if (chargeRemaining <= 0) break;
          if (credit.available <= 0) continue;

          const creditToApply = Math.min(chargeRemaining, credit.available);
          if (creditToApply > 0) {
            await db.runQuery(
              `
            UPDATE student_fee_charges
            SET amount_paid = ?
            WHERE id = ?
          `,
              [fromMillimes(credit.available - creditToApply), credit.id],
            );
            // Record the credit this payment used as a negative breakdown row on the credit
            // charge, so deleting or refunding the payment gives the credit back (the
            // reversal subtracts each breakdown amount from its charge).
            await db.runQuery(
              `
            INSERT INTO student_payment_breakdown (student_payment_id, student_fee_charge_id, amount)
            VALUES (?, ?, ?)
          `,
              [studentPaymentId, credit.id, -fromMillimes(creditToApply)],
            );
            credit.available -= creditToApply;
            fromCredit += creditToApply;
            chargeRemaining -= creditToApply;
            log(
              `[PAYMENT_CREDIT] Applied ${fromMillimes(creditToApply)} of credit from charge ${credit.id} to charge ${charge.id}`,
            );
          }
        }

        // 3b. Apply the new cash payment to the charge remainder
        const fromCash = Math.min(remainingMillimes, chargeRemaining);
        const appliedToCharge = fromCredit + fromCash;

        if (appliedToCharge <= 0) continue;

        log(
          `[PAYMENT_CHARGES] Applying ${fromMillimes(appliedToCharge)} to charge ${charge.id} (${charge.description}) - balance was ${fromMillimes(chargeBalance)} (credit: ${fromMillimes(fromCredit)}, cash: ${fromMillimes(fromCash)})`,
        );

        // Create a breakdown record for the total applied (credit + cash)
        await db.runQuery(
          `
        INSERT INTO student_payment_breakdown (student_payment_id, student_fee_charge_id, amount)
        VALUES (?, ?, ?)
      `,
          [studentPaymentId, charge.id, fromMillimes(appliedToCharge)],
        );

        // Update the charge record
        const newPaidMillimes = paidMillimes + appliedToCharge;
        const newStatus = newPaidMillimes >= chargeMillimes ? 'PAID' : 'PARTIALLY_PAID';

        await db.runQuery(
          `
        UPDATE student_fee_charges
        SET amount_paid = ?, status = ?
        WHERE id = ?
      `,
          [fromMillimes(newPaidMillimes), newStatus, charge.id],
        );

        remainingMillimes -= fromCash;
        log(
          `[PAYMENT_CHARGES] Charge ${charge.id} updated. New status: ${newStatus}, remaining cash to apply: ${fromMillimes(remainingMillimes)}`,
        );
      }

      // 2.5. Handle overpayment - store as credit for future charges (at least one millime)
      if (remainingMillimes > 0) {
        const creditAmount = fromMillimes(remainingMillimes);
        log(
          `[PAYMENT_OVERPAYMENT] Student ${student_id} overpaid by ${creditAmount}. Storing as credit.`,
        );

        // Update the payment record to reflect the credit amount (3 decimals, like the receipt)
        await db.runQuery(
          `
        UPDATE student_payments
        SET notes = COALESCE(notes, '') || ' | رصيد زائد: ' || ? || ' د.ت'
        WHERE id = ?
      `,
          [creditAmount.toFixed(3), studentPaymentId],
        );

        // Create a special "credit" charge that can be applied to future charges
        // This ensures the credit appears in the student's balance calculations
        await db.runQuery(
          `
        INSERT INTO student_fee_charges (
          student_id,
          charge_date,
          due_date,
          fee_type,
          description,
          amount,
          amount_paid,
          status,
          academic_year,
          source_payment_id
        ) VALUES (?, ?, ?, 'CREDIT', ?, ?, ?, 'PAID', ?, ?)
      `,
          [
            student_id,
            paymentDay, // charge_date
            paymentDay, // due_date (immediate)
            `رصيد زائد من دفعة سابقة (${creditAmount.toFixed(3)} د.ت)`,
            0, // amount (credit has no charge amount)
            creditAmount, // amount_paid (the credit amount)
            normalizedAcademicYear,
            studentPaymentId,
          ],
        );
        log(`[PAYMENT_OVERPAYMENT] Credit charge created for ${creditAmount}`);
      }

      // 3. Create a corresponding transaction record
      log(`[PAYMENT_TRANSACTION] Creating transaction record...`);
      const student = await db.getQuery('SELECT name, matricule FROM students WHERE id = ?', [
        student_id,
      ]);

      const paymentTypeMap = {
        CUSTOM: 'دفعة مخصصة',
        MONTHLY: 'رسوم شهرية',
        ANNUAL: 'رسوم سنوية',
        SPECIAL: 'رسوم خاصة',
      };
      const paymentTypeAr = paymentTypeMap[payment_type] || payment_type || 'رسوم';
      const studentName = student ? student.name : 'الطالب';
      const transactionDescription = `دفعة رسوم من الطالب: ${studentName} - ${paymentTypeAr}`;
      const targetAccountId = account_id ? Number(account_id) : CASH_ACCOUNT_ID;

      // Income into an account that does not exist (or is closed) would be in no balance.
      const { changes: accountsCredited } = await db.runQuery(
        'UPDATE accounts SET current_balance = current_balance + ? WHERE id = ? AND is_active = 1',
        [paymentAmount, targetAccountId],
      );
      if (accountsCredited !== 1) {
        throw Object.assign(new Error(INVALID_PAYMENT_ACCOUNT_MESSAGE), { userFacing: true });
      }

      const transactionResult = await db.runQuery(
        `
      INSERT INTO transactions (type, category, amount, transaction_date, description, payment_method, check_number, voucher_number, receipt_type, account_id, related_person_name, related_entity_type, related_entity_id, created_by_user_id, requires_dual_signature)
      VALUES ('INCOME', 'رسوم الطلاب', ?, ?, ?, ?, ?, ?, 'fee_payment', ?, ?, 'Student', ?, ?, ?)
    `,
        [
          paymentAmount,
          paymentDay,
          transactionDescription,
          payment_method,
          check_number,
          receipt_number,
          targetAccountId,
          studentName,
          student_id,
          createdByUserId,
          // Like any transaction above 500 TND (financialHandlers).
          paymentAmount > 500 ? 1 : 0,
        ],
      );

      // Link the transaction to the payment
      await db.runQuery('UPDATE student_payments SET transaction_id = ? WHERE id = ?', [
        transactionResult.id,
        studentPaymentId,
      ]);

      log(`[PAYMENT_COMMIT] Committing transaction...`);
      return studentPaymentId;
    });
    log(`[PAYMENT_SUCCESS] Payment recorded successfully with ID: ${studentPaymentId}`);

    // Notify all renderer processes about data change
    const { BrowserWindow } = require('electron');
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });

    return await db.getQuery('SELECT * FROM student_payments WHERE id = ?', [studentPaymentId]);
  } catch (error) {
    process.stderr.write((error && error.stack ? error.stack : String(error)) + '\n');
    logError('Error in recordStudentPayment:', error);
    if (error.userFacing) throw new Error(error.message);
    if (error.message === 'DUPLICATE_RECEIPT') {
      throw new Error('رقم الوصل الذي أدخلته موجود بالفعل. يرجى استخدام رقم وصل جديد.');
    }
    if (error.message === 'DELETED_STUDENT') {
      throw new Error('هذا الطالب محذوف. استعِده أولاً لتسجيل دفعة له.');
    }
    throw new Error('فشل في تسجيل الدفعة. يرجى المحاولة مرة أخرى.');
  }
}

const ALREADY_VOIDED_MESSAGE = 'هذه الدفعة ملغاة بالفعل.';

const CREDIT_USED_MESSAGE =
  'لا يمكن إلغاء أو استرجاع هذه الدفعة لأن رصيدها الزائد استُعمل في دفعة لاحقة. ألغِ الدفعة اللاحقة أولاً.';

/**
 * Throws when the overpayment credit a payment created has already been used by a later
 * payment. Reversing it would leave that later payment's charges paid with money that no
 * longer exists; the later payment has to be reversed first (which gives the credit back).
 * @param {number} paymentId - student_payments row about to be deleted or refunded
 */
async function assertCreditNotUsed(paymentId) {
  const used = await db.getQuery(
    `SELECT b.id FROM student_payment_breakdown b
     JOIN student_fee_charges c ON c.id = b.student_fee_charge_id
     WHERE c.source_payment_id = ? AND b.student_payment_id != ?
     LIMIT 1`,
    [paymentId, paymentId],
  );
  if (used) throw new Error(CREDIT_USED_MESSAGE);
}

// Takes one breakdown row of a reversed payment off its charge (params: amount ×3, charge id).
// What stays paid is rounded to the millime and the status follows from it, so a charge paid
// in parts and voided in full is unpaid with 0 paid, not "partly paid" with 8.9e-16.
const REVERSE_BREAKDOWN_SQL = `UPDATE student_fee_charges
   SET amount_paid = MAX(ROUND(amount_paid - ?, 3), 0),
       status = CASE
         WHEN ROUND(amount_paid - ?, 3) >= ROUND(amount, 3) THEN 'PAID'
         WHEN ROUND(amount_paid - ?, 3) > 0 THEN 'PARTIALLY_PAID'
         ELSE 'UNPAID'
       END
   WHERE id = ?`;

/**
 * Voids a student payment ("delete" in the UI), atomically. The payment and its transaction
 * stay in history marked voided; they no longer count anywhere. Reverses the charge
 * amount_paid/status, the breakdown rows, the overpayment credit created by this payment and
 * the account balance.
 * @param {number} paymentId - student_payments row to void
 * @param {number|null} [userId] - acting user id
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function deleteStudentPayment(paymentId, userId = null) {
  try {
    const result = await db.withTransaction(async () => {
      const payment = await db.getQuery('SELECT * FROM student_payments WHERE id = ?', [paymentId]);
      if (!payment) throw new Error('الدفعة غير موجودة');
      if (payment.voided_at) throw new Error(ALREADY_VOIDED_MESSAGE);
      if (payment.refunded) throw new Error('لا يمكن حذف دفعة مسترجعة');
      await assertCreditNotUsed(paymentId);

      // 1. Reverse the charges this payment paid toward
      const breakdowns = await db.allQuery(
        'SELECT student_fee_charge_id, amount FROM student_payment_breakdown WHERE student_payment_id = ?',
        [paymentId],
      );
      for (const breakdown of breakdowns) {
        await db.runQuery(REVERSE_BREAKDOWN_SQL, [
          breakdown.amount,
          breakdown.amount,
          breakdown.amount,
          breakdown.student_fee_charge_id,
        ]);
      }

      // 2. Remove the breakdown rows
      await db.runQuery('DELETE FROM student_payment_breakdown WHERE student_payment_id = ?', [
        paymentId,
      ]);

      // 3. Remove the overpayment credit this payment created
      await db.runQuery('DELETE FROM student_fee_charges WHERE source_payment_id = ?', [paymentId]);

      const voidedAt = toLocalISODateTime();

      // 4. Void the linked INCOME transaction and reverse the account balance
      if (payment.transaction_id) {
        const txn = await db.getQuery(
          'SELECT amount, account_id, type, voided_at FROM transactions WHERE id = ?',
          [payment.transaction_id],
        );
        if (txn && !txn.voided_at) {
          if (txn.type === 'INCOME') {
            await db.runQuery(
              'UPDATE accounts SET current_balance = current_balance - ? WHERE id = ?',
              [txn.amount, txn.account_id],
            );
          }
          await db.runQuery('UPDATE transactions SET voided_at = ?, voided_by = ? WHERE id = ?', [
            voidedAt,
            userId,
            payment.transaction_id,
          ]);
        }
      }

      // 5. Void the payment record (kept for history)
      await db.runQuery('UPDATE student_payments SET voided_at = ?, voided_by = ? WHERE id = ?', [
        voidedAt,
        userId,
        paymentId,
      ]);

      return { success: true, message: 'تم إلغاء الدفعة بنجاح' };
    });

    notifyFinancialDataChanged();
    return result;
  } catch (error) {
    logError('Error deleting student payment:', error);
    if (
      error.message === 'الدفعة غير موجودة' ||
      error.message === 'لا يمكن حذف دفعة مسترجعة' ||
      error.message === ALREADY_VOIDED_MESSAGE ||
      error.message === CREDIT_USED_MESSAGE
    ) {
      throw error;
    }
    throw new Error('فشل في إلغاء الدفعة');
  }
}

/**
 * Refunds a student payment: reverses the charges/credit/balance the same way
 * a delete would, but keeps the payment in the audit trail marked as refunded
 * and records an EXPENSE reversal transaction. Atomic.
 * @param {number} paymentId - student_payments row to refund
 * @param {number|null} userId - acting user id
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function refundStudentPayment(paymentId, userId = null) {
  try {
    const result = await db.withTransaction(async () => {
      const payment = await db.getQuery('SELECT * FROM student_payments WHERE id = ?', [paymentId]);
      if (!payment) throw new Error('الدفعة غير موجودة');
      if (payment.voided_at) throw new Error(ALREADY_VOIDED_MESSAGE);
      if (payment.refunded) throw new Error('الدفعة مسترجعة بالفعل');
      await assertCreditNotUsed(paymentId);

      // 1. Reverse the charges this payment paid toward
      const breakdowns = await db.allQuery(
        'SELECT student_fee_charge_id, amount FROM student_payment_breakdown WHERE student_payment_id = ?',
        [paymentId],
      );
      for (const breakdown of breakdowns) {
        await db.runQuery(REVERSE_BREAKDOWN_SQL, [
          breakdown.amount,
          breakdown.amount,
          breakdown.amount,
          breakdown.student_fee_charge_id,
        ]);
      }

      // 2. Remove the breakdown rows
      await db.runQuery('DELETE FROM student_payment_breakdown WHERE student_payment_id = ?', [
        paymentId,
      ]);

      // 3. Remove the overpayment credit this payment created
      await db.runQuery('DELETE FROM student_fee_charges WHERE source_payment_id = ?', [paymentId]);

      // 4. Reverse the account balance and record an EXPENSE reversal transaction
      if (payment.transaction_id) {
        const txn = await db.getQuery(
          'SELECT amount, account_id, type FROM transactions WHERE id = ?',
          [payment.transaction_id],
        );
        if (txn && txn.type === 'INCOME') {
          await db.runQuery(
            'UPDATE accounts SET current_balance = current_balance - ? WHERE id = ?',
            [txn.amount, txn.account_id],
          );
          await db.runQuery(
            `INSERT INTO transactions
             (type, category, amount, transaction_date, description, payment_method, receipt_type, account_id, related_entity_type, related_entity_id, created_by_user_id)
             VALUES ('EXPENSE', 'استرجاع رسوم', ?, ?, ?, ?, 'fee_payment', ?, 'Student', ?, ?)`,
            [
              txn.amount,
              toLocalISODate(),
              `استرجاع دفعة #${paymentId}`,
              payment.payment_method,
              txn.account_id,
              payment.student_id,
              userId,
            ],
          );
        }
      }

      // 5. Keep the payment row but mark it refunded
      await db.runQuery('UPDATE student_payments SET refunded = 1 WHERE id = ?', [paymentId]);

      return { success: true, message: 'تم استرجاع الدفعة بنجاح' };
    });

    notifyFinancialDataChanged();
    return result;
  } catch (error) {
    logError('Error refunding student payment:', error);
    if (
      error.message === 'الدفعة غير موجودة' ||
      error.message === 'الدفعة مسترجعة بالفعل' ||
      error.message === ALREADY_VOIDED_MESSAGE ||
      error.message === CREDIT_USED_MESSAGE
    ) {
      throw error;
    }
    throw new Error('فشل في استرجاع الدفعة');
  }
}

/**
 * Notifies all renderer windows that financial data changed.
 */
function notifyFinancialDataChanged() {
  try {
    const { BrowserWindow } = require('electron');
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('financial-data-changed');
    });
  } catch (error) {
    logError('Failed to notify windows of financial data change:', error);
  }
}

// ============================================
// IPC HANDLERS
// ============================================

function registerStudentFeeHandlers() {
  ipcMain.handle(
    'student-fees:getAcademicYear',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(async () => {
      try {
        return await getAcademicYearInfo();
      } catch (error) {
        logError('Error getting the academic year:', error);
        throw new Error('Failed to get the academic year.');
      }
    }),
  );

  ipcMain.handle(
    'student-fees:getPaymentHistory',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, { studentId, academicYear }) => {
        try {
          const normalizedYear = normalizeAcademicYear(academicYear);
          if (!normalizedYear) {
            return await db.allQuery(
              'SELECT * FROM student_payments WHERE student_id = ? ORDER BY created_at DESC',
              [studentId],
            );
          }
          return await db.allQuery(
            'SELECT * FROM student_payments WHERE student_id = ? AND academic_year = ? ORDER BY created_at DESC',
            [studentId, normalizedYear],
          );
        } catch (error) {
          logError('Error getting student payment history:', error);
          throw new Error('Failed to get student payment history.');
        }
      },
    ),
  );

  ipcMain.handle(
    'student-fees:getClassesWithSpecialFees',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(async (event, studentId) => {
      try {
        return await db.allQuery(
          `
        SELECT c.id, c.name FROM classes c
        JOIN class_students cs ON c.id = cs.class_id
        WHERE cs.student_id = ? AND c.status = 'active' AND c.fee_type = 'special'
          AND c.deleted_at IS NULL
      `,
          [studentId],
        );
      } catch (error) {
        logError('Error getting classes with special fees:', error);
        throw new Error('Failed to get classes with special fees.');
      }
    }),
  );
  ipcMain.handle(
    'student-fees:getStatus',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, studentId, academicYear) => {
        try {
          return await getStudentFeeStatus(studentId, academicYear);
        } catch (error) {
          logError('Error getting student fee status:', error);
          throw new Error('Failed to get student fee status.');
        }
      },
    ),
  );

  ipcMain.handle(
    'student-fees:getBalanceSummary',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, studentId, academicYear) => {
        try {
          return await getStudentBalanceSummary(studentId, academicYear);
        } catch (error) {
          logError('Error getting student balance summary:', error);
          throw new Error('Failed to get student balance summary.');
        }
      },
    ),
  );

  ipcMain.handle(
    'student-fees:getFeeGroup',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(async (event, studentId) => {
      try {
        const resolved = await resolveStudentFeeGroup(studentId);
        const student = await db.getQuery('SELECT fee_age_group_id FROM students WHERE id = ?', [
          studentId,
        ]);
        return { ...resolved, chosenGroupId: student?.fee_age_group_id ?? null };
      } catch (error) {
        logError('Error getting student fee group:', error);
        throw new Error('Failed to get student fee group.');
      }
    }),
  );

  ipcMain.handle(
    'student-fees:setFeeGroup',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, { studentId, ageGroupId }) => {
        try {
          return await setStudentFeeGroup(studentId, ageGroupId ?? null);
        } catch (error) {
          logError('Error setting student fee group:', error);
          throw new Error(error.message || 'Failed to set student fee group.');
        }
      },
    ),
  );

  ipcMain.handle(
    'student-fees:recordPayment',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, paymentDetails) => {
        try {
          // Recorded as validated: amounts and ids sent as text are converted.
          const validated = await studentPaymentValidationSchema.validateAsync(paymentDetails, {
            abortEarly: false,
            stripUnknown: false,
          });

          return await recordStudentPayment(event, validated);
        } catch (error) {
          if (error.isJoi) {
            throw invalidDataError(error);
          }
          logError('Error recording student payment:', error);
          // recordStudentPayment already throws a user-facing Arabic message (e.g. a
          // duplicate receipt number); pass it on instead of a generic English one.
          throw new Error(error.message || 'فشل في تسجيل الدفعة. يرجى المحاولة مرة أخرى.');
        }
      },
    ),
  );

  ipcMain.handle(
    'student-fees:deletePayment',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, { paymentId }) => {
        return await deleteStudentPayment(paymentId, getUserIdForEvent(event));
      },
    ),
  );

  ipcMain.handle(
    'student-fees:refundPayment',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, { paymentId }) => {
        return await refundStudentPayment(paymentId, getUserIdForEvent(event));
      },
    ),
  );

  ipcMain.handle(
    'student-fees:getAll',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (_event, academicYear) => {
        // Every active student, by name, with this year's totals, earlier years' arrears and
        // whether a fee group must be chosen: what getStudentFeeStatus and
        // resolveStudentFeeGroup give for each student, read with at most six queries whatever
        // the number of students (it ran two or three per student: ~4,700 for 2,000 students).
        try {
          const students = await db.allQuery(
            'SELECT id, name, matricule, fee_category, sponsor_name, sponsor_phone FROM students WHERE status = ? AND deleted_at IS NULL ORDER BY name',
            ['active'],
          );

          // Unpaid balances of earlier academic years, kept apart from this year's totals.
          const normalizedYear = normalizeAcademicYear(academicYear);
          const previousBalances = new Map();
          if (normalizedYear) {
            const rows = await db.allQuery(
              // Credit is left out: it counts toward the current year (see getStudentFeeStatus).
              `SELECT student_id, academic_year, SUM(amount - amount_paid) AS balance
               FROM student_fee_charges
               WHERE academic_year < ? AND fee_type != 'CREDIT' AND cancelled_at IS NULL
               GROUP BY student_id, academic_year`,
              [normalizedYear],
            );
            for (const row of rows) {
              const balance = Math.round((row.balance || 0) * 100) / 100;
              if (balance > 0) {
                previousBalances.set(
                  row.student_id,
                  Math.round(((previousBalances.get(row.student_id) || 0) + balance) * 100) / 100,
                );
              }
            }
          }

          // The charges getStudentFeeStatus reads, in the order it reads them (its index: student,
          // billing month), so the sums round the same way.
          const charges = await db.allQuery(
            `SELECT student_id, fee_type, amount, amount_paid FROM student_fee_charges
             WHERE cancelled_at IS NULL${normalizedYear ? " AND (academic_year = ? OR fee_type = 'CREDIT')" : ''}
             ORDER BY student_id, billing_month, id`,
            normalizedYear ? [normalizedYear] : [],
          );
          const chargesByStudent = new Map();
          for (const charge of charges) {
            const ofStudent = chargesByStudent.get(charge.student_id) || [];
            ofStudent.push(charge);
            chargesByStudent.set(charge.student_id, ofStudent);
          }

          // The age groups of each student's active classes: ENROLLED_FEE_GROUPS_SQL for all.
          const branchFees = await getBranchFees();
          const groupRows = await db.allQuery(
            `SELECT cs.student_id, ag.id, ag.annual_fee, ag.monthly_fee, s.fee_age_group_id,
                    MAX(CASE WHEN c.fee_type = 'standard' THEN 1 ELSE 0 END) AS has_standard
             FROM classes c
             JOIN class_students cs ON c.id = cs.class_id
             JOIN age_groups ag ON ag.id = c.age_group_id
             JOIN students s ON s.id = cs.student_id
             WHERE c.status = 'active' AND c.deleted_at IS NULL
               AND s.status = 'active' AND s.deleted_at IS NULL
             GROUP BY cs.student_id, ag.id`,
          );
          const groupsByStudent = new Map();
          for (const row of groupRows) {
            const ofStudent = groupsByStudent.get(row.student_id) || [];
            ofStudent.push(row);
            groupsByStudent.set(row.student_id, ofStudent);
          }

          return students.map((student) => {
            if (student.fee_category === 'EXEMPT') {
              return { ...student, totalDue: 0, totalPaid: 0, balance: 0 };
            }

            // The totals of getStudentFeeStatus, computed the same way.
            let totalDue = 0;
            let totalPaid = 0;
            let totalCredit = 0;
            for (const charge of chargesByStudent.get(student.id) || []) {
              if (charge.fee_type === 'CREDIT') {
                totalCredit += charge.amount_paid;
              } else {
                totalDue += charge.amount;
                totalPaid += charge.amount_paid;
              }
            }
            totalDue = Math.round(totalDue * 100) / 100;
            totalPaid = Math.round(totalPaid * 100) / 100;
            totalCredit = Math.round(totalCredit * 100) / 100;

            // resolveStudentFeeGroup's needsChoice: the groups of the student's standard classes
            // when there are any (a special class adds its own fee only), with different fees and
            // none chosen.
            const rows = groupsByStudent.get(student.id) || [];
            const standardRows = rows.filter((row) => Number(row.has_standard) === 1);
            const groups = (standardRows.length > 0 ? standardRows : rows).map((row) => ({
              id: row.id,
              annualFee: row.annual_fee ?? branchFees.annual,
              monthlyFee: row.monthly_fee ?? branchFees.monthly,
              chosen: Number(row.id) === Number(row.fee_age_group_id),
            }));
            const amountsDiffer = groups.some(
              (g) => g.annualFee !== groups[0].annualFee || g.monthlyFee !== groups[0].monthlyFee,
            );

            return {
              id: student.id,
              name: student.name,
              matricule: student.matricule,
              fee_category: student.fee_category,
              sponsor_name: student.sponsor_name,
              sponsor_phone: student.sponsor_phone,
              totalDue,
              totalPaid,
              balance: Math.round((totalDue - totalPaid - totalCredit) * 100) / 100,
              previousYearsBalance: previousBalances.get(student.id) || 0,
              needsFeeGroupChoice: amountsDiffer && !groups.some((g) => g.chosen),
            };
          });
        } catch (error) {
          logError('Error getting all students with fee status:', error);
          throw new Error('Failed to get students with fee status.');
        }
      },
    ),
  );

  // Charge generation handlers. A wrong year (any but the current one) or month is refused with
  // its own message, before the generic one a failure gets.
  ipcMain.handle(
    'student-fees:generateAnnualCharges',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(async (_, requestedYear) => {
      const academicYear = await resolveCurrentFeeAcademicYear(requestedYear);
      try {
        const result = await generateAnnualFeeCharges(academicYear);
        return {
          success: true,
          message: `تم إنشاء الرسوم السنوية للعام ${academicYear} بنجاح`,
          details: result,
        };
      } catch (error) {
        logError('Error generating annual charges:', error);
        throw new Error('فشل في إنشاء الرسوم السنوية');
      }
    }),
  );

  ipcMain.handle(
    'student-fees:generateMonthlyCharges',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(async (_, data) => {
      const academicYear = await resolveCurrentFeeAcademicYear(data?.academicYear);
      const month = toBillingMonthNumber(data?.month);
      try {
        const result = await generateMonthlyFeeCharges(academicYear, month, { force: true });
        const monthNames = [
          'يناير',
          'فبراير',
          'مارس',
          'أبريل',
          'مايو',
          'يونيو',
          'يوليو',
          'أغسطس',
          'سبتمبر',
          'أكتوبر',
          'نوفمبر',
          'ديسمبر',
        ];
        const monthName = monthNames[month - 1];
        return {
          success: true,
          message: `تم إنشاء الرسوم الشهرية لشهر ${monthName} ${academicYear} بنجاح`,
          details: result,
        };
      } catch (error) {
        logError('Error generating monthly charges:', error);
        throw new Error('فشل في إنشاء الرسوم الشهرية');
      }
    }),
  );

  ipcMain.handle(
    'student-fees:generateAllCharges',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (_, requestedYear, force = false) => {
        const academicYear = await resolveCurrentFeeAcademicYear(requestedYear);
        try {
          log('[generateAllCharges] Starting charge generation for academic year:', academicYear);
          return await db.withTransaction(async () => {
            // Generate annual charges for the year (without nested transaction)
            log('[generateAllCharges] Generating annual charges...');
            await generateAnnualFeeCharges(academicYear, false);
            log('[generateAllCharges] Annual charges generated successfully');

            // Generate monthly charges for ONLY current month (not 3 months)
            const currentMonth = new Date().getMonth() + 1;
            log(`[generateAllCharges] Generating charges for current month: ${currentMonth}`);
            await generateMonthlyFeeCharges(academicYear, currentMonth, {
              force,
              useTransaction: false,
            });

            log('[generateAllCharges] All charges generated successfully');
            return { success: true, message: 'تم إنشاء جميع الرسوم بنجاح' };
          });
        } catch (error) {
          logError('[generateAllCharges] Error details:', error);
          logError('Error generating all charges:', error);
          throw error; // Throw original error to see the actual message
        }
      },
    ),
  );

  // Charge refresh handlers
  ipcMain.handle(
    'student-fees:refreshStudentCharges',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, { studentId, academicYear: requestedYear }) => {
        const academicYear = await resolveCurrentFeeAcademicYear(requestedYear);
        try {
          const result = await refreshStudentCharges(
            studentId,
            academicYear,
            getUserIdForEvent(event),
          );
          return result;
        } catch (error) {
          logError('Error refreshing student charges:', error);
          throw new Error('فشل في تحديث الرسوم');
        }
      },
    ),
  );

  ipcMain.handle(
    'student-fees:refreshAllStudentCharges',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(
      async (event, { academicYear: requestedYear }) => {
        const academicYear = await resolveCurrentFeeAcademicYear(requestedYear);
        try {
          const result = await refreshAllStudentCharges(academicYear, getUserIdForEvent(event));
          return result;
        } catch (error) {
          logError('Error refreshing all student charges:', error);
          throw new Error('فشل في تحديث رسوم جميع الطلاب');
        }
      },
    ),
  );

  ipcMain.handle(
    'student-fees:resetCharges',
    // Always the current academic year: the tool takes no year (see resetStudentFeeCharges).
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(async () => {
      try {
        const result = await resetStudentFeeCharges();
        notifyFinancialDataChanged();
        return result;
      } catch (error) {
        logError('Error resetting student fee charges:', error);
        throw new Error('فشل في إعادة ضبط الرسوم');
      }
    }),
  );
}

/**
 * Checks all students and generates missing charges for them.
 * Used after database import to ensure all students have proper charges.
 */
async function checkAndGenerateChargesForAllStudents(settings) {
  try {
    // Safeguard against undefined settings parameter
    if (!settings) {
      log(
        '[checkAndGenerateChargesForAllStudents] No settings provided, fetching from database...',
      );
      const { internalGetSettingsHandler } = require('./settingsHandlers');
      const { settings: dbSettings } = await internalGetSettingsHandler();
      settings = dbSettings;
    }

    // Use provided settings to check if fees are configured
    // Fees may be set for the branch or for individual age groups.
    const configured = await getConfiguredFeeKinds({
      annual: parseFloat(settings.annual_fee || '0') || 0,
      monthly: parseFloat(settings.standard_monthly_fee || '0') || 0,
    });

    log(
      `[checkAndGenerateChargesForAllStudents] Annual fee configured: ${configured.annual}, Monthly fee configured: ${configured.monthly}`,
    );

    if (!configured.annual && !configured.monthly) {
      log(
        '[checkAndGenerateChargesForAllStudents] Fees not configured yet - skipping charge generation',
      );
      return { success: true, studentsProcessed: 0, skipped: true, message: 'Fees not configured' };
    }

    const startMonth = parseInt(settings.academic_year_start_month || 9);
    const academicYear = getCurrentAcademicYear(startMonth);
    log(`[checkAndGenerateChargesForAllStudents] Using academic year: ${academicYear}`);

    const students = await db.allQuery(
      "SELECT id FROM students WHERE status = 'active' AND deleted_at IS NULL AND (fee_category = 'CAN_PAY' OR fee_category = 'SPONSORED')",
    );

    if (students.length === 0) {
      log('[DB Import] No eligible students found - skipping charge generation');
      return { success: true, studentsProcessed: 0 };
    }

    const result = await db.withTransaction(async () => {
      let chargesGenerated = false;

      // Generate annual charges if configured
      if (configured.annual) {
        log(
          `[checkAndGenerateChargesForAllStudents] Generating annual charges for ${students.length} students...`,
        );
        try {
          await generateAnnualFeeCharges(academicYear, false);
          log(`[checkAndGenerateChargesForAllStudents] Annual charges generated successfully`);
          chargesGenerated = true;
        } catch (error) {
          logError(
            `[checkAndGenerateChargesForAllStudents] Error generating annual charges:`,
            error,
          );
          // Continue to monthly charges even if annual fails
        }
      } else {
        log(`[checkAndGenerateChargesForAllStudents] Skipping annual charges (fee is 0)`);
      }

      // Generate monthly charges if configured
      // Generate for current month only during initial setup (not future months)
      if (configured.monthly) {
        const currentMonth = new Date().getMonth() + 1;
        const currentAcademicYear = academicYear;

        log(
          `[checkAndGenerateChargesForAllStudents] Generating monthly charges for current month: ${currentMonth}, year: ${currentAcademicYear}`,
        );
        log(`[checkAndGenerateChargesForAllStudents] Students count: ${students.length}`);

        try {
          log(
            `[checkAndGenerateChargesForAllStudents] Calling generateMonthlyFeeCharges(${currentAcademicYear}, ${currentMonth}, { force: false })`,
          );
          const result = await generateMonthlyFeeCharges(currentAcademicYear, currentMonth, {
            useTransaction: false,
          });
          log(
            `[checkAndGenerateChargesForAllStudents] Monthly charge generation result: ${JSON.stringify(result)}`,
          );

          log(
            `[checkAndGenerateChargesForAllStudents] Monthly charges generated successfully for current month`,
          );
          chargesGenerated = true;
        } catch (error) {
          logError(
            `[checkAndGenerateChargesForAllStudents] Error generating monthly charges:`,
            error,
          );
          logError(`[checkAndGenerateChargesForAllStudents] Error stack:`, error.stack);
        }
      } else {
        log(`[checkAndGenerateChargesForAllStudents] Skipping monthly charges (fee is 0)`);
      }

      log(
        `[checkAndGenerateChargesForAllStudents] Transaction committed. Charges generated: ${chargesGenerated}`,
      );

      return { success: true, studentsProcessed: students.length };
    });
    return result;
  } catch (error) {
    logError('Error in checkAndGenerateChargesForAllStudents:', error);
    logError('[checkAndGenerateChargesForAllStudents] Full error:', error);
    return { success: false, message: error.message };
  }
}

/**
 * Removes the unpaid copy of a charge billed twice: the same month, or the same academic year's
 * annual fee, of one student. The copy with a payment is kept, else the first one, so the
 * student is still billed once. Only a database from before the unique indexes
 * (FEE_CHARGE_UNIQUE_INDEXES in db.js) holds such copies; the indexes are created at the next
 * start once they are gone.
 * @returns {Promise<number>} The number of charges removed.
 */
async function removeUnpaidDuplicateCharges() {
  const { changes } = await db.runQuery(
    `DELETE FROM student_fee_charges
     WHERE fee_type IN ('MONTHLY', 'ANNUAL')
       AND cancelled_at IS NULL
       AND ${nothingPaidSql()}
       AND NOT EXISTS (
         SELECT 1 FROM student_payment_breakdown b
         WHERE b.student_fee_charge_id = student_fee_charges.id
       )
       AND EXISTS (
         SELECT 1 FROM student_fee_charges kept
         WHERE kept.student_id = student_fee_charges.student_id
           AND kept.fee_type = student_fee_charges.fee_type
           AND kept.id != student_fee_charges.id
           AND kept.cancelled_at IS NULL
           AND CASE kept.fee_type
                 WHEN 'MONTHLY' THEN kept.billing_month = student_fee_charges.billing_month
                 ELSE kept.academic_year = student_fee_charges.academic_year
               END
           AND (
             kept.id < student_fee_charges.id
             OR NOT ${nothingPaidSql('kept.amount_paid')}
             OR EXISTS (
               SELECT 1 FROM student_payment_breakdown b WHERE b.student_fee_charge_id = kept.id
             )
           )
       )`,
  );
  return changes || 0;
}

/**
 * «إعادة ضبط الرسوم»: brings the charges of the current academic year in line with the fee
 * settings, for every active student who pays. Each one is refreshed as refreshStudentCharges
 * does: the annual charge billed when missing or billed again while unpaid, the current month
 * billed again while unpaid. Earlier months and years, charges with a payment, cancelled charges
 * and inactive students are left as they are: nothing is removed that is not billed again,
 * except the unpaid copy of a charge billed twice (removeUnpaidDuplicateCharges).
 * @returns {Promise<{success: boolean, academicYear: string, studentsProcessed: number,
 *   createdCount: number, updatedCount: number, duplicatesRemoved: number, message: string}>}
 */
async function resetStudentFeeCharges() {
  const academicYear = await getConfiguredAcademicYear();
  return db.withTransaction(async () => {
    const duplicatesRemoved = await removeUnpaidDuplicateCharges();
    const students = await db.allQuery(
      "SELECT id FROM students WHERE status = 'active' AND deleted_at IS NULL AND fee_category IN ('CAN_PAY', 'SPONSORED') ORDER BY id",
    );

    let createdCount = 0;
    let updatedCount = 0;
    let removedCount = 0;
    for (const student of students) {
      // A student being refreshed by another call (its lock is held) is left to that call.
      const result = await refreshStudentCharges(student.id, academicYear);
      createdCount += result.createdCount || 0;
      updatedCount += result.updatedCount || 0;
      removedCount += result.removedCount || 0;
    }
    log(
      `[ResetFees] ${academicYear}: ${students.length} students, ${createdCount} charges created, ${updatedCount} billed again, ${removedCount} no longer owed, ${duplicatesRemoved} duplicates removed`,
    );

    return {
      success: true,
      academicYear,
      studentsProcessed: students.length,
      createdCount,
      updatedCount,
      removedCount,
      duplicatesRemoved,
      message: `تم إعادة ضبط رسوم السنة الدراسية ${academicYear} بنجاح (رسوم جديدة: ${createdCount}، رسوم أُعيد احتسابها: ${updatedCount}${
        removedCount > 0 ? `، رسوم غير مدفوعة لم تعد مستحقة حُذفت: ${removedCount}` : ''
      }${duplicatesRemoved > 0 ? `، رسوم مكررة حُذفت: ${duplicatesRemoved}` : ''}).`,
    };
  });
}

module.exports = {
  getAcademicYearInfo,
  registerStudentFeeHandlers,
  generateAnnualFeeCharges,
  generateMonthlyFeeCharges,
  refreshStudentCharges,
  refreshAllStudentCharges,
  resetStudentFeeCharges,
  refreshStudentsNeedingChargeRefresh,
  getStudentFeeStatus,
  getStudentBalanceSummary,
  getStudentPreviousYearsArrears,
  resolveStudentFeeGroup,
  setStudentFeeGroup,
  recordStudentPayment,
  deleteStudentPayment,
  refundStudentPayment,
  checkAndGenerateChargesForAllStudents,
  getCurrentAcademicYear,
  normalizeAcademicYear,
  calculateStudentMonthlyCharges,
  triggerChargeRegenerationForStudent,
  triggerChargeRegenerationForAgeGroup,
};
