/**
 * @fileoverview Brings the charges already billed in line with a change: a student's
 * classes or fee group, new fees, and the repair tools of the student fees tab.
 */

const db = require('../../../db/db');
const { log, error: logError } = require('../../logger');
const { toLocalISODate } = require('../../utils/dates');
const { toMillimes } = require('../../utils');
const { notifyFinancialDataChanged } = require('../financialEvents');
const {
  getSetting,
  getConfiguredAcademicYear,
  resolveFeeAcademicYear,
} = require('./academicYears');
const { generateMonthlyFeeCharges, calculateStudentMonthlyCharges } = require('./chargeGeneration');
const {
  getBranchFees,
  resolveStudentFeeGroup,
  getStudentPaymentFrequency,
} = require('./feeGroups');
const { hasPayment, nothingPaidSql, buildMonthlyChargeDescription } = require('./feeRules');

// Track which students are currently having their charges regenerated
const chargeRegenerationLocks = new Set();

/**
 * Acquires a lock for a student to prevent race conditions during charge regeneration.
 * @param {number} studentId - Student ID
 * @returns {boolean} - true if lock acquired, false if already locked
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

const UNPAID_ANNUAL_CHARGE_SQL = `student_id = ? AND fee_type = 'ANNUAL' AND academic_year = ?
       AND ${nothingPaidSql()} AND cancelled_at IS NULL`;

/** Removes the annual charge of a student who owes none, while nothing is paid on it. */
async function removeUnpaidAnnualCharge(studentId, academicYear) {
  const { changes } = await db.runQuery(
    `DELETE FROM student_fee_charges
     WHERE ${UNPAID_ANNUAL_CHARGE_SQL}
       AND NOT EXISTS (
         SELECT 1 FROM student_payment_breakdown b
         WHERE b.student_fee_charge_id = student_fee_charges.id
       )`,
    [studentId, academicYear],
  );
  return changes || 0;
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
  if (!(annualFee > 0)) {
    return { updated: 0, removed: await removeUnpaidAnnualCharge(studentId, academicYear) };
  }
  const { changes } = await db.runQuery(
    `UPDATE student_fee_charges SET amount = ?
     WHERE ${UNPAID_ANNUAL_CHARGE_SQL} AND amount != ?`,
    [annualFee, studentId, academicYear, annualFee],
  );
  return { updated: changes || 0, removed: 0 };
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
 * With `repriceBilledCharges: false`, the annual charge and the current month already billed keep
 * their amount: a change of an age group's or the branch's fees applies to what is billed next
 * (see rebillUnpaidLaterMonths).
 * The one place a student's charges are brought up to date: the caller has checked that the
 * student is active, not deleted and pays fees, and holds the student's charge lock (see
 * refreshStudentCharges and triggerChargeRegenerationForStudent).
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY".
 * @param {{repriceBilledCharges?: boolean}} [options] Whether the unpaid annual charge and current
 *   month already billed are billed again as they would be now (default true).
 * @returns {Promise<{createdCount: number, updatedCount: number, removedCount: number}>} New
 *   charges, unpaid charges billed again at another amount, unpaid charges no longer owed.
 */
async function syncStudentCharges(studentId, academicYear, { repriceBilledCharges = true } = {}) {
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
    } else if (repriceBilledCharges) {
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
    } else if (!repriceBilledCharges && existingCharges.length > 0) {
      log(`[ChargeSync] ⓘ ${currentBillingMonth} of student ${studentId} kept as it was billed`);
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
 * A student's monthly charges with nothing paid on them, of the months after the current one
 * (billed in advance), and of the current one too when asked.
 * @returns {Promise<Array<object>>} The charges, with `month` (1-12).
 */
async function unpaidMonthsAhead(studentId, { includingThisMonth = false } = {}) {
  const startMonth = parseInt((await getSetting('academic_year_start_month')) || '9', 10) || 9;
  const now = new Date();
  const thisMonth = now.getFullYear() * 12 + now.getMonth();
  const charges = await db.allQuery(
    `SELECT id, academic_year, billing_month, amount, amount_paid, related_class_id
     FROM student_fee_charges
     WHERE student_id = ? AND fee_type = 'MONTHLY' AND cancelled_at IS NULL`,
    [studentId],
  );
  return charges.flatMap((charge) => {
    const parts = /^(\d{4})-(\d{4})-(\d{2})$/.exec(charge.billing_month || '');
    if (!parts || hasPayment(charge.amount_paid)) return [];
    const month = Number(parts[3]);
    const year = month >= startMonth ? Number(parts[1]) : Number(parts[2]);
    const position = year * 12 + (month - 1);
    const included = includingThisMonth ? position >= thisMonth : position > thisMonth;
    return included ? [{ ...charge, month }] : [];
  });
}

/**
 * Bills the months a student was billed in advance (from the charge generation day, before they
 * start) again at the current fees, while nothing is paid on them; a month no longer owed goes.
 * A change of an age group's or the branch's fees applies from the next month: the current month
 * and earlier ones keep the amount they were billed. The caller holds the student's charge lock
 * and a transaction.
 * @param {number} studentId
 * @returns {Promise<{updated: number, removed: number}>}
 */
async function rebillUnpaidLaterMonths(studentId) {
  let updated = 0;
  let removed = 0;
  for (const charge of await unpaidMonthsAhead(studentId)) {
    const fees = await calculateStudentMonthlyCharges(
      studentId,
      charge.month,
      charge.academic_year,
    );
    if (fees.total > 0) {
      const relatedClassId = fees.relatedClassId ?? null;
      if (
        toMillimes(charge.amount) === toMillimes(fees.total) &&
        (charge.related_class_id ?? null) === relatedClassId
      ) {
        continue;
      }
      await db.runQuery(
        'UPDATE student_fee_charges SET amount = ?, related_class_id = ? WHERE id = ?',
        [fees.total, relatedClassId, charge.id],
      );
      updated += 1;
    } else {
      await db.runQuery('DELETE FROM student_fee_charges WHERE id = ?', [charge.id]);
      removed += 1;
    }
  }
  if (updated || removed) {
    log(
      `[ChargeRegen] Student ${studentId}: ${updated} month(s) billed in advance billed again, ${removed} removed`,
    );
  }
  return { updated, removed };
}

/**
 * What a student who is not billed any more stops owing, while nothing is paid on it: the months
 * billed in advance and, once exempt, the current month and this academic year's annual charge.
 * The caller holds the student's charge lock and a transaction.
 * @param {{id: number, fee_category: string}} student
 */
async function removeChargesNoLongerOwed({ id: studentId, fee_category: feeCategory }) {
  const isExempt = feeCategory === 'EXEMPT';
  for (const { id } of await unpaidMonthsAhead(studentId, { includingThisMonth: isExempt })) {
    await db.runQuery('DELETE FROM student_fee_charges WHERE id = ?', [id]);
  }
  if (isExempt) await removeUnpaidAnnualCharge(studentId, await getConfiguredAcademicYear());
}

/**
 * The students who are billed: active, not deleted, not exempt.
 * @param {string} [enrolledIn] Only those enrolled in the classes (`c`) this SQL condition selects.
 * @param {Array} [params] Its parameters.
 * @returns {Promise<Array<{id: number}>>}
 */
function getBilledStudents(enrolledIn, params = []) {
  const enrolled = `AND id IN (
      SELECT cs.student_id FROM class_students cs JOIN classes c ON c.id = cs.class_id
      WHERE ${enrolledIn})`;
  return db.allQuery(
    `SELECT id FROM students
     WHERE status = 'active' AND deleted_at IS NULL AND fee_category IN ('CAN_PAY', 'SPONSORED')
     ${enrolledIn ? enrolled : ''}
     ORDER BY id`,
    params,
  );
}

/**
 * After a change of the branch's fees: every billed student's months billed in advance are billed
 * again at the new fees.
 * @returns {Promise<number>} The number of students checked.
 */
async function rebillLaterMonthsForAllStudents() {
  return rebillLaterMonthsOf(await getBilledStudents());
}

/**
 * After a class ended or was deleted: its students' months billed in advance are billed again
 * without it. What they were billed until then stays owed.
 * @param {number} classId
 * @returns {Promise<number>} The number of students checked.
 */
async function rebillLaterMonthsForClass(classId) {
  return rebillLaterMonthsOf(await getBilledStudents('c.id = ?', [classId]));
}

/**
 * Bills the months billed in advance of some students again (see rebillUnpaidLaterMonths). A
 * student whose charges another call is updating (its lock is held) is left to that call.
 * @param {Array<{id: number}>} students
 * @returns {Promise<number>} The number of students checked.
 */
async function rebillLaterMonthsOf(students) {
  for (const student of students) {
    if (!acquireChargeRegenerationLock(student.id)) continue;
    try {
      await db.withTransaction(() => rebillUnpaidLaterMonths(student.id));
    } catch (error) {
      logError(`[ChargeRegen] Student ${student.id}: months billed in advance not updated`, error);
    } finally {
      releaseChargeRegenerationLock(student.id);
    }
  }
  return students.length;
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
 * @param {boolean} [options.repriceBilledCharges] false: the annual charge and the current month
 *   already billed keep their amount (a change of an age group's fees applies to what is billed
 *   next).
 * @param {boolean} [options.rebillLaterMonths] Also bill the months billed in advance again at
 *   the current fees (see rebillUnpaidLaterMonths), or remove what a student who is not billed any
 *   more stops owing (see removeChargesNoLongerOwed).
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
      if (options.rebillLaterMonths) {
        await db.withTransaction(() => removeChargesNoLongerOwed(student));
      }
      return { success: true, message: 'Student not eligible for charges' };
    }

    const academicYear = await getConfiguredAcademicYear();
    const { createdCount, updatedCount, removedCount } = await syncStudentCharges(
      studentId,
      academicYear,
      { repriceBilledCharges: options.repriceBilledCharges !== false },
    );
    if (options.rebillLaterMonths) {
      await db.withTransaction(() => rebillUnpaidLaterMonths(studentId));
    }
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
 * Bills the charges of a class's students again after a change to a class that counts for them:
 * opened, restored, another age group or another fee.
 * @param {number} classId
 * @param {object} [options] See triggerChargeRegenerationForStudent.
 * @returns {Promise<number>} The number of students whose charges were checked.
 */
async function triggerChargeRegenerationForClass(classId, options = {}) {
  const students = await getBilledStudents('c.id = ?', [classId]);
  for (const student of students) {
    await triggerChargeRegenerationForStudent(student.id, options);
  }
  return students.length;
}

/**
 * Bills the current charges of an age group's students again after a change to its fees or to
 * how it pays (see triggerChargeRegenerationForStudent): every billed student with an active class
 * in the group. What is paid is never changed.
 * @param {number} ageGroupId
 * @returns {Promise<number>} The number of students whose charges were checked.
 */
async function triggerChargeRegenerationForAgeGroup(ageGroupId, options = {}) {
  const students = await getBilledStudents(
    "c.age_group_id = ? AND c.status = 'active' AND c.deleted_at IS NULL",
    [ageGroupId],
  );
  for (const student of students) {
    await triggerChargeRegenerationForStudent(student.id, options);
  }
  log(`[ChargeRegen] Age group ${ageGroupId}: charges of ${students.length} student(s) checked`);
  return students.length;
}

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
async function refreshStudentCharges(
  studentId,
  academicYear = null,
  userId = null,
  { repriceBilledCharges = false } = {},
) {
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
      { repriceBilledCharges },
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

  // Re-bills the unpaid annual charge, the current month and the months billed in advance.
  await triggerChargeRegenerationForStudent(studentId, { rebillLaterMonths: true });
  notifyFinancialDataChanged();
  return resolveStudentFeeGroup(studentId);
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
      // «إعادة ضبط الرسوم» bills the unpaid current month again at the current fees.
      const result = await refreshStudentCharges(student.id, academicYear, null, {
        repriceBilledCharges: true,
      });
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
  rebillLaterMonthsForAllStudents,
  rebillLaterMonthsForClass,
  triggerChargeRegenerationForStudent,
  triggerChargeRegenerationForClass,
  triggerChargeRegenerationForAgeGroup,
  refreshStudentCharges,
  refreshAllStudentCharges,
  setStudentFeeGroup,
  resetStudentFeeCharges,
};
