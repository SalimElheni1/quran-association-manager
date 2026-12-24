/**
 * @fileoverview Which fees apply to a student: the branch fees or those of an age group.
 */

const db = require('../../../db/db');
const { getSetting } = require('./academicYears');
const { resolvePaymentFrequencyFromClasses } = require('./feeRules');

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
// payment system, and the student's standard class in the group, if any (only those set the
// student's payment system and fee group, see resolvePaymentFrequencyFromClasses and
// resolveStudentFeeGroup).
const ENROLLED_FEE_GROUPS_SQL = `
  SELECT ag.id, ag.name, ag.min_age, ag.annual_fee, ag.monthly_fee, ag.payment_frequency,
         MAX(CASE WHEN c.fee_type = 'standard' THEN 1 ELSE 0 END) AS has_standard,
         MAX(CASE WHEN c.fee_type = 'standard' THEN c.id END) AS standard_class_id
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
    classId: row.standard_class_id ?? null,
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
 * How a student pays for a school year: yearly while one of their standard classes is paid yearly.
 * Once it has ended, was deleted or they left it, what they were billed for the year covers it (an
 * annual charge marked ANNUAL, see billAnnualCharge) until they are in another class.
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @param {Array<object>} enrolledClasses The student's active classes (ENROLLED_CLASSES_SQL).
 * @returns {Promise<'MONTHLY'|'ANNUAL'>}
 */
async function resolvePaymentFrequency(studentId, academicYear, enrolledClasses) {
  if (enrolledClasses.length > 0) return resolvePaymentFrequencyFromClasses(enrolledClasses);
  const yearCovered = await db.getQuery(
    `SELECT 1 AS found FROM student_fee_charges
     WHERE student_id = ? AND academic_year = ? AND fee_type = 'ANNUAL'
       AND payment_frequency = 'ANNUAL' AND cancelled_at IS NULL`,
    [studentId, academicYear],
  );
  return yearCovered?.found ? 'ANNUAL' : 'MONTHLY';
}

/**
 * The class paid yearly that a student's school year was billed for, once it has ended or was
 * deleted with the student still in it, and in no other standard class.
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @returns {Promise<{class_id: number, billed: number, payment_frequency: string,
 *   annual_fee: number|null}|undefined>} What was billed for the year, and how the class's age
 *   group is paid now.
 */
async function getEndedYearlyClass(studentId, academicYear) {
  return db.getQuery(
    `SELECT c.id AS class_id, charge.amount AS billed, ag.payment_frequency, ag.annual_fee
     FROM student_fee_charges charge
     JOIN class_students cs
       ON cs.class_id = charge.related_class_id AND cs.student_id = charge.student_id
     JOIN classes c ON c.id = cs.class_id AND (c.status != 'active' OR c.deleted_at IS NOT NULL)
     LEFT JOIN age_groups ag ON ag.id = c.age_group_id
     WHERE charge.student_id = ? AND charge.academic_year = ? AND charge.fee_type = 'ANNUAL'
       AND charge.payment_frequency = 'ANNUAL' AND charge.cancelled_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM class_students other JOIN classes o ON o.id = other.class_id
         WHERE other.student_id = charge.student_id AND o.fee_type = 'standard'
           AND o.status = 'active' AND o.deleted_at IS NULL
       )`,
    [studentId, academicYear],
  );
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
 * The student's active classes that have their own fee.
 * @param {number} studentId - Student ID
 * @returns {Promise<Array<{id: number, name: string}>>}
 */
async function getClassesWithSpecialFees(studentId) {
  return await db.allQuery(
    `
  SELECT c.id, c.name FROM classes c
  JOIN class_students cs ON c.id = cs.class_id
  WHERE cs.student_id = ? AND c.status = 'active' AND c.fee_type = 'special'
    AND c.deleted_at IS NULL
`,
    [studentId],
  );
}

/**
 * The student's fee group (see resolveStudentFeeGroup) and the group chosen by hand, if any.
 * @param {number} studentId - Student ID
 * @returns {Promise<object>}
 */
async function getStudentFeeGroupChoice(studentId) {
  const resolved = await resolveStudentFeeGroup(studentId);
  const student = await db.getQuery('SELECT fee_age_group_id FROM students WHERE id = ?', [
    studentId,
  ]);
  return { ...resolved, chosenGroupId: student?.fee_age_group_id ?? null };
}

module.exports = {
  ENROLLED_CLASSES_SQL,
  getBranchFees,
  getConfiguredFeeKinds,
  resolveStudentFeeGroup,
  resolvePaymentFrequency,
  getEndedYearlyClass,
  getStudentPaymentFrequency,
  getClassesWithSpecialFees,
  getStudentFeeGroupChoice,
};
