/**
 * @fileoverview Bills the yearly charges (registration fee, year of a class paid yearly) and the
 * monthly ones that are missing, and computes what a month costs a student. A charge with a payment
 * on it is never replaced.
 */

const db = require('../../../db/db');
const { log, error: logError, warn: logWarn } = require('../../logger');
const { toLocalISODate } = require('../../utils/dates');
const { arabicReason } = require('../../utils/arabicMessages');
const { resolveFeeAcademicYear } = require('./academicYears');
const {
  ENROLLED_CLASSES_SQL,
  getBranchFees,
  getConfiguredFeeKinds,
  getPastYearlyClass,
  resolvePaymentFrequency,
  resolveStudentFeeGroup,
} = require('./feeGroups');
const {
  applyDiscount,
  hasPayment,
  getCurrentAcademicYear,
  toBillingMonthNumber,
  buildMonthlyChargeDescription,
  buildYearlyChargeDescription,
  wasClassYear,
} = require('./feeRules');
const { internalGetSettingsHandler } = require('../settingsStore');

/**
 * What a student owes once per school year, less their discount: the registration fee (the annual
 * fee of their age group, or of the branch) and, when they pay yearly, the yearly fee of their
 * class. A yearly payer still owes both for a class that has ended or was deleted, or that they
 * left after a payment for it.
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @param {{annual: number, monthly: number}} [branchFees] Branch amounts, when already loaded.
 * @returns {Promise<Array<{feeType: string, amount: number, yearlyClassId: number|null}>>} The
 *   registration fee (ANNUAL), then the class's year (CLASS_YEAR); 0 when it is not owed.
 *   `yearlyClassId`: the class whose year the charge pays for. That is the registration fee when
 *   nothing else is asked for the class.
 */
async function calculateStudentYearlyFees(studentId, academicYear, branchFees = null) {
  const fees = branchFees || (await getBranchFees());
  const student = await db.getQuery('SELECT discount_percentage FROM students WHERE id = ?', [
    studentId,
  ]);
  const lessDiscount = (fee) => applyDiscount(fee, student?.discount_percentage);

  const past = await getPastYearlyClass(studentId, academicYear);
  if (past) {
    const yearlyClassId = past.class_id;
    const paidYearly = past.payment_frequency === 'ANNUAL';
    const registrationFee = lessDiscount(past.annual_fee ?? fees.annual);
    const classYearFee = paidYearly ? lessDiscount(past.class_year_fee ?? 0) : 0;
    // A year whose fee is gone from the age group stays as it was billed.
    if (
      past.fee_type === 'CLASS_YEAR' ||
      wasClassYear(past.billed, { registrationFee, classYearFee })
    ) {
      const amount = paidYearly && past.class_year_fee > 0 ? classYearFee : past.billed;
      return [
        { feeType: 'ANNUAL', amount: registrationFee, yearlyClassId: null },
        { feeType: 'CLASS_YEAR', amount, yearlyClassId },
      ];
    }
    const hasFee = paidYearly && (past.annual_fee ?? fees.annual) > 0;
    return [
      { feeType: 'ANNUAL', amount: hasFee ? registrationFee : past.billed, yearlyClassId },
      { feeType: 'CLASS_YEAR', amount: 0, yearlyClassId: null },
    ];
  }

  const { annualFee, classYearFee, group, groups } = await resolveStudentFeeGroup(studentId, fees);
  const yearlyClassId = groups.some((g) => g.paysAnnually) ? group.classId : null;
  return [
    {
      feeType: 'ANNUAL',
      amount: lessDiscount(annualFee),
      yearlyClassId: classYearFee > 0 ? null : yearlyClassId,
    },
    { feeType: 'CLASS_YEAR', amount: lessDiscount(classYearFee), yearlyClassId },
  ];
}

/**
 * Tells the registration fee from the class's year for a student whose registration fee paid for
 * that year until now, because the class had no yearly fee of its own. What they were billed becomes
 * the charge of the class's year when it was that (see wasClassYear); the registration fee is then
 * billed apart. Otherwise it pays for no year any more.
 * @param {{id: number, amount: number, academic_year: string}} charge Their registration fee.
 * @param {Array<object>} yearlyFees What they owe now (see calculateStudentYearlyFees).
 * @returns {Promise<string>} The type of the charge now.
 */
async function separateRegistrationFee(charge, [registration, classYear]) {
  const fees = { registrationFee: registration.amount, classYearFee: classYear.amount };
  if (wasClassYear(charge.amount, fees)) {
    await db.runQuery(
      `UPDATE student_fee_charges
       SET fee_type = 'CLASS_YEAR', description = ?, related_class_id = ? WHERE id = ?`,
      [
        buildYearlyChargeDescription('CLASS_YEAR', charge.academic_year),
        classYear.yearlyClassId,
        charge.id,
      ],
    );
    return 'CLASS_YEAR';
  }
  await db.runQuery(
    `UPDATE student_fee_charges SET payment_frequency = 'MONTHLY', related_class_id = NULL
     WHERE id = ?`,
    [charge.id],
  );
  return 'ANNUAL';
}

/**
 * Bills a student the charges of a school year they do not have yet: the registration fee and, when
 * they pay yearly, the year of their class. The charge that pays for that year is marked with
 * payment_frequency ANNUAL and the class: no month is billed on top of it when the class ends (see
 * resolvePaymentFrequency).
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @param {{annual: number, monthly: number}} [branchFees] Branch amounts, when already loaded.
 * @returns {Promise<number>} The number of charges billed.
 */
async function billYearlyCharges(studentId, academicYear, branchFees = null) {
  const existing = await db.allQuery(
    `SELECT id, fee_type, amount, academic_year, payment_frequency FROM student_fee_charges
     WHERE student_id = ? AND academic_year = ? AND fee_type IN ('ANNUAL', 'CLASS_YEAR')`,
    [studentId, academicYear],
  );
  const billedTypes = existing.map((charge) => charge.fee_type);
  if (billedTypes.includes('ANNUAL') && billedTypes.includes('CLASS_YEAR')) return 0;

  const yearlyFees = await calculateStudentYearlyFees(studentId, academicYear, branchFees);
  const [billedCharge] = existing;
  if (
    billedCharge?.fee_type === 'ANNUAL' &&
    billedCharge.payment_frequency === 'ANNUAL' &&
    yearlyFees.find(({ feeType }) => feeType === 'CLASS_YEAR').amount > 0
  ) {
    billedTypes[0] = await separateRegistrationFee(billedCharge, yearlyFees);
  }

  let createdCount = 0;
  for (const { feeType, amount, yearlyClassId } of yearlyFees) {
    if (billedTypes.includes(feeType) || !(amount > 0)) continue;
    const { changes } = await db.runQuery(
      `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status, payment_frequency, related_class_id)
       VALUES (?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?) ON CONFLICT DO NOTHING`,
      [
        studentId,
        toLocalISODate(),
        feeType,
        buildYearlyChargeDescription(feeType, academicYear),
        amount,
        academicYear,
        yearlyClassId ? 'ANNUAL' : 'MONTHLY',
        yearlyClassId,
      ],
    );
    createdCount += changes;
  }
  return createdCount;
}

/**
 * Bills the yearly charges of all eligible students: the registration fee and, for those who pay
 * yearly, the year of their class.
 * @param {string} [academicYear] "YYYY-YYYY"; the current academic year when empty.
 */
async function generateAnnualFeeCharges(academicYear) {
  academicYear = await resolveFeeAcademicYear(academicYear);
  return db.withTransaction(async () => {
    const branchFees = await getBranchFees();
    if (!(await getConfiguredFeeKinds(branchFees)).annual) {
      logWarn('[FeeGen] No yearly fee is set. Skipping charge generation.');
      return { success: true, message: 'لم يتم تحديد الرسوم في الإعدادات.' };
    }

    const students = await db.allQuery(
      "SELECT id FROM students WHERE status = 'active' AND deleted_at IS NULL AND (fee_category = 'CAN_PAY' OR fee_category = 'SPONSORED')",
    );

    let createdCount = 0;
    for (const student of students) {
      createdCount += await billYearlyCharges(student.id, academicYear, branchFees);
    }
    log(`[FeeGen] Generated ${createdCount} yearly charges for ${academicYear}`);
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
 * @throws When a charge cannot be written. The month is undone with the transaction: this function's
 *   own one, or the caller's if the caller lets the error through.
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
        return { success: true, message: 'لم يتم تحديد الرسوم في الإعدادات.' };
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

        // A yearly payer owes the registration fee and the year of the class (billYearlyCharges),
        // never a month.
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
      // Thrown, as the yearly step does: the caller then undoes its own work, and reports a failure.
      throw error;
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

    // A yearly payer owes the registration fee and the year of the class (billYearlyCharges),
    // never a month, standard or special: their monthly fee is zero by design.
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
 * Bills the yearly charges of the year and the current month's charges, all or nothing.
 * @param {string} academicYear - Academic year
 * @param {object} [options]
 * @param {boolean} [options.force] - Passed on to generateMonthlyFeeCharges
 * @returns {Promise<{success: boolean, message: string}>} `success` is false when no fee is set.
 * @throws When a charge cannot be written: nothing is billed.
 */
async function generateAllFeeCharges(academicYear, { force = false } = {}) {
  log('[generateAllCharges] Starting charge generation for academic year:', academicYear);
  return await db.withTransaction(async () => {
    // Generate annual charges for the year (without nested transaction)
    log('[generateAllCharges] Generating annual charges...');
    const annual = await generateAnnualFeeCharges(academicYear);
    log('[generateAllCharges] Annual charges generated successfully');

    // Generate monthly charges for ONLY current month (not 3 months)
    const currentMonth = new Date().getMonth() + 1;
    log(`[generateAllCharges] Generating charges for current month: ${currentMonth}`);
    const monthly = await generateMonthlyFeeCharges(academicYear, currentMonth, {
      force,
      useTransaction: false,
    });

    // A step that has no fee to bill says so in its message.
    if (annual.message && monthly.message) return { success: false, message: annual.message };

    log('[generateAllCharges] All charges generated successfully');
    return { success: true, message: 'تم إنشاء جميع الرسوم بنجاح' };
  });
}

/**
 * Checks all students and generates missing charges for them.
 * Used after database import to ensure all students have proper charges, and when new fees are
 * saved in the settings. What can be billed stays billed when the rest fails.
 * @param {object} [settings] The settings to bill with; read from the database when not given.
 * @returns {Promise<{success: boolean, message?: string, studentsProcessed?: number, skipped?: boolean}>}
 *   `success` is false when a charge could not be written, with the reason in Arabic in `message`.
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
      annual: Number.parseFloat(settings.annual_fee || '0') || 0,
      monthly: Number.parseFloat(settings.standard_monthly_fee || '0') || 0,
    });

    log(
      `[checkAndGenerateChargesForAllStudents] Annual fee configured: ${configured.annual}, Monthly fee configured: ${configured.monthly}`,
    );

    if (!configured.annual && !configured.monthly) {
      log(
        '[checkAndGenerateChargesForAllStudents] Fees not configured yet - skipping charge generation',
      );
      return {
        success: true,
        studentsProcessed: 0,
        skipped: true,
        message: 'لم يتم تحديد الرسوم في الإعدادات.',
      };
    }

    const startMonth = Number.parseInt(settings.academic_year_start_month || 9);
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
      let failure = null;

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
          failure = error;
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
          failure = error;
        }
      } else {
        log(`[checkAndGenerateChargesForAllStudents] Skipping monthly charges (fee is 0)`);
      }

      log(
        `[checkAndGenerateChargesForAllStudents] Transaction committed. Charges generated: ${chargesGenerated}`,
      );

      if (failure) return { success: false, message: arabicReason(failure) };
      return { success: true, studentsProcessed: students.length };
    });
    return result;
  } catch (error) {
    logError('Error in checkAndGenerateChargesForAllStudents:', error);
    logError('[checkAndGenerateChargesForAllStudents] Full error:', error);
    return { success: false, message: arabicReason(error) };
  }
}

module.exports = {
  calculateStudentYearlyFees,
  billYearlyCharges,
  generateAnnualFeeCharges,
  generateMonthlyFeeCharges,
  calculateStudentMonthlyCharges,
  generateAllFeeCharges,
  checkAndGenerateChargesForAllStudents,
};
