/**
 * @fileoverview Bills the annual and monthly charges that are missing, and computes what a month
 * costs a student. A charge with a payment on it is never replaced.
 */

const db = require('../../../db/db');
const { log, error: logError, warn: logWarn } = require('../../logger');
const { toLocalISODate } = require('../../utils/dates');
const { resolveFeeAcademicYear } = require('./academicYears');
const {
  ENROLLED_CLASSES_SQL,
  getBranchFees,
  getConfiguredFeeKinds,
  getEndedYearlyClass,
  resolvePaymentFrequency,
  resolveStudentFeeGroup,
} = require('./feeGroups');
const {
  applyDiscount,
  hasPayment,
  getCurrentAcademicYear,
  toBillingMonthNumber,
  buildMonthlyChargeDescription,
} = require('./feeRules');
const { internalGetSettingsHandler } = require('../settingsStore');

/**
 * What a student owes for a school year: the annual fee of their age group (or of the branch), less
 * their discount. A yearly payer whose class has ended or was deleted still owes that class's year.
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @param {{annual: number, monthly: number}} [branchFees] Branch amounts, when already loaded.
 * @returns {Promise<{amount: number, yearlyClassId: number|null}>} `yearlyClassId`: the class whose
 *   year it pays for, when the student pays yearly.
 */
async function calculateStudentAnnualFee(studentId, academicYear, branchFees = null) {
  const fees = branchFees || (await getBranchFees());
  const student = await db.getQuery('SELECT discount_percentage FROM students WHERE id = ?', [
    studentId,
  ]);
  const discount = student?.discount_percentage;

  const endedClass = await getEndedYearlyClass(studentId, academicYear);
  if (endedClass) {
    const yearlyFee =
      endedClass.payment_frequency === 'ANNUAL' ? (endedClass.annual_fee ?? fees.annual) : 0;
    return {
      // Its age group has no yearly fee any more: the year stays as it was billed.
      amount: yearlyFee > 0 ? applyDiscount(yearlyFee, discount) : endedClass.billed,
      yearlyClassId: endedClass.class_id,
    };
  }

  const { annualFee, group, groups } = await resolveStudentFeeGroup(studentId, fees);
  return {
    amount: applyDiscount(annualFee, discount),
    yearlyClassId: groups.some((g) => g.paysAnnually) ? group.classId : null,
  };
}

/**
 * Bills a student the annual charge of a school year, unless they already have it or owe none. The
 * charge of a yearly payer is marked with payment_frequency ANNUAL and the class whose year it pays
 * for: no month is billed on top of it when that class ends (see resolvePaymentFrequency).
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @param {{annual: number, monthly: number}} [branchFees] Branch amounts, when already loaded.
 * @returns {Promise<number>} The number of charges billed: 1 or 0.
 */
async function billAnnualCharge(studentId, academicYear, branchFees = null) {
  const existingCharge = await db.getQuery(
    `SELECT id FROM student_fee_charges WHERE student_id = ? AND fee_type = 'ANNUAL' AND academic_year = ?`,
    [studentId, academicYear],
  );
  if (existingCharge) return 0;

  const { amount, yearlyClassId } = await calculateStudentAnnualFee(
    studentId,
    academicYear,
    branchFees,
  );
  if (!(amount > 0)) return 0;
  const { changes } = await db.runQuery(
    `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status, payment_frequency, related_class_id)
     VALUES (?, ?, 'ANNUAL', ?, ?, ?, 'UNPAID', ?, ?) ON CONFLICT DO NOTHING`,
    [
      studentId,
      toLocalISODate(),
      `رسوم سنوية - ${academicYear}`,
      amount,
      academicYear,
      yearlyClassId ? 'ANNUAL' : 'MONTHLY',
      yearlyClassId,
    ],
  );
  return changes;
}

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

    let createdCount = 0;
    for (const student of students) {
      createdCount += await billAnnualCharge(student.id, academicYear, branchFees);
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
        const paymentFrequency = await resolvePaymentFrequency(
          student.id,
          academicYear,
          enrolledClasses,
        );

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

        totalMonthlyFee = applyDiscount(totalMonthlyFee, student.discount_percentage);
        if (totalMonthlyFee > 0) {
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
    const paymentFrequency = await resolvePaymentFrequency(
      studentId,
      academicYear,
      enrolledClasses,
    );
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
      fees.total = applyDiscount(fees.total, student.discount_percentage);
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
 * Bills the annual charges of the year and the current month's charges, all or nothing.
 * @param {string} academicYear - Academic year
 * @param {object} [options]
 * @param {boolean} [options.force] - Passed on to generateMonthlyFeeCharges
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function generateAllFeeCharges(academicYear, { force = false } = {}) {
  log('[generateAllCharges] Starting charge generation for academic year:', academicYear);
  return await db.withTransaction(async () => {
    // Generate annual charges for the year (without nested transaction)
    log('[generateAllCharges] Generating annual charges...');
    await generateAnnualFeeCharges(academicYear);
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
          await generateAnnualFeeCharges(academicYear);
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

module.exports = {
  calculateStudentAnnualFee,
  billAnnualCharge,
  generateAnnualFeeCharges,
  generateMonthlyFeeCharges,
  calculateStudentMonthlyCharges,
  generateAllFeeCharges,
  checkAndGenerateChargesForAllStudents,
};
