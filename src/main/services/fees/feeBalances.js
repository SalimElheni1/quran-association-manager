/**
 * @fileoverview What students owe, paid and have in credit. Reads only.
 */

const db = require('../../../db/db');
const { error: logError } = require('../../logger');
const { getBranchFees } = require('./feeGroups');
const { normalizeAcademicYear, summarizeCharges } = require('./feeRules');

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
 * Every active student, by name, with this year's totals, earlier years' arrears and whether a
 * fee group must be chosen: what getStudentFeeStatus and resolveStudentFeeGroup give for each
 * student, read with at most six queries whatever the number of students (it ran two or three
 * per student: ~4,700 for 2,000 students).
 * @param {string} academicYear - Academic year
 * @returns {Promise<Array<object>>}
 */
async function listStudentsWithFees(academicYear) {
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
}

/**
 * A student's payments, newest first, voided ones included.
 * @param {number} studentId - Student ID
 * @param {string} [academicYear] - Only this academic year; every year when missing
 * @returns {Promise<Array<object>>}
 */
async function getStudentPaymentHistory(studentId, academicYear) {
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
}

module.exports = {
  getStudentFeeStatus,
  getStudentPreviousYearsArrears,
  getStudentBalanceSummary,
  listStudentsWithFees,
  getStudentPaymentHistory,
};
