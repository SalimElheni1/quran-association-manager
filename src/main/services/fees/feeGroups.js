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
  SELECT ag.id, ag.name, ag.min_age, ag.annual_fee, ag.monthly_fee, ag.class_year_fee,
         ag.payment_frequency,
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
    annual: Number.parseFloat((await getSetting('annual_fee')) || '0') || 0,
    monthly: Number.parseFloat((await getSetting('standard_monthly_fee')) || '0') || 0,
  };
}

/**
 * Whether any yearly fee (registration or class) / monthly fee is configured, for the branch or for
 * an active age group.
 * @returns {Promise<{annual: boolean, monthly: boolean}>}
 */
async function getConfiguredFeeKinds(branchFees = null) {
  const fees = branchFees || (await getBranchFees());
  const groups =
    (await db.getQuery(
      `SELECT MAX(annual_fee > 0 OR class_year_fee > 0) AS annual,
              MAX(CASE WHEN monthly_fee > 0 THEN 1 ELSE 0 END) AS monthly
       FROM age_groups WHERE is_active = 1`,
    )) || {};
  return {
    annual: fees.annual > 0 || Number(groups.annual) === 1,
    monthly: fees.monthly > 0 || Number(groups.monthly) === 1,
  };
}

/**
 * The fees of the age groups that count for a student: only those of the standard classes when
 * there is one (a special class adds its own fee to the month, never its age group's fees).
 * @param {Array<object>} rows One row per age group of the student's active classes, with
 *   `has_standard` (see ENROLLED_FEE_GROUPS_SQL).
 * @param {{annual: number, monthly: number}} branchFees What a group without its own fee uses.
 * @returns {Array<{id: number, name: string, annualFee: number, monthlyFee: number,
 *   classYearFee: number, paysAnnually: boolean, classId: number|null}>} `annualFee` is the
 *   registration fee; `classYearFee` what a class of the group costs for the year when it is paid
 *   yearly, else 0.
 */
function toFeeGroups(rows, branchFees) {
  const standardRows = rows.filter((row) => Number(row.has_standard) === 1);
  return (standardRows.length > 0 ? standardRows : rows).map((row) => {
    const paysAnnually = row.payment_frequency === 'ANNUAL' && Number(row.has_standard) === 1;
    return {
      id: row.id,
      name: row.name,
      annualFee: row.annual_fee ?? branchFees.annual,
      monthlyFee: row.monthly_fee ?? branchFees.monthly,
      classYearFee: paysAnnually ? (row.class_year_fee ?? 0) : 0,
      paysAnnually,
      classId: row.standard_class_id ?? null,
    };
  });
}

/** Whether the groups ask for different amounts: an administrator then picks the student's one. */
function feesDiffer(groups) {
  const fees = ['annualFee', 'classYearFee'];
  // Between classes all paid yearly, no month is ever billed.
  if (!groups.every((group) => group.paysAnnually)) fees.push('monthlyFee');
  return groups.some((group) => fees.some((fee) => group[fee] !== groups[0][fee]));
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
 *   (a standard class in an ANNUAL group) defaults to the ANNUAL group whose school year costs
 *   more, so the amount comes from a group whose payment system the student follows.
 * @param {number} studentId
 * @param {{annual: number, monthly: number}} [branchFees] Branch amounts, when already loaded.
 * @returns {Promise<{annualFee: number, monthlyFee: number, classYearFee: number,
 *   group: object|null, groups: Array, needsChoice: boolean}>} The fees as in toFeeGroups.
 */
async function resolveStudentFeeGroup(studentId, branchFees = null) {
  const fees = branchFees || (await getBranchFees());
  const rows = ((await db.allQuery(ENROLLED_FEE_GROUPS_SQL, [studentId])) || []).filter(
    (row) => row && row.id !== undefined && row.id !== null,
  );
  const groups = toFeeGroups(rows, fees);

  if (groups.length === 0) {
    return {
      annualFee: fees.annual,
      monthlyFee: fees.monthly,
      classYearFee: 0,
      group: null,
      groups,
      needsChoice: false,
    };
  }

  const student = await db.getQuery('SELECT fee_age_group_id FROM students WHERE id = ?', [
    studentId,
  ]);
  const chosen = groups.find((g) => Number(g.id) === Number(student?.fee_age_group_id));
  const annualGroups = groups.filter((g) => g.paysAnnually);
  const schoolYear = (g) => g.annualFee + g.classYearFee;
  const group =
    chosen ||
    (annualGroups.length > 0
      ? [...annualGroups].sort(
          (a, b) => schoolYear(b) - schoolYear(a) || b.monthlyFee - a.monthlyFee,
        )[0]
      : [...groups].sort((a, b) => b.monthlyFee - a.monthlyFee || b.annualFee - a.annualFee)[0]);

  return {
    annualFee: group.annualFee,
    monthlyFee: group.monthlyFee,
    classYearFee: group.classYearFee,
    group,
    groups,
    needsChoice: feesDiffer(groups) && !chosen,
  };
}

/**
 * How a student pays for a school year: yearly while one of their standard classes is paid yearly.
 * Once it has ended, was deleted or they left it, what they were billed for the year covers it (a
 * charge marked ANNUAL, see billYearlyCharges) until they are in another class.
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @param {Array<object>} enrolledClasses The student's active classes (ENROLLED_CLASSES_SQL).
 * @returns {Promise<'MONTHLY'|'ANNUAL'>}
 */
async function resolvePaymentFrequency(studentId, academicYear, enrolledClasses) {
  if (enrolledClasses.length > 0) return resolvePaymentFrequencyFromClasses(enrolledClasses);
  const yearCovered = await db.getQuery(
    `SELECT 1 AS found FROM student_fee_charges
     WHERE student_id = ? AND academic_year = ? AND fee_type IN ('ANNUAL', 'CLASS_YEAR')
       AND payment_frequency = 'ANNUAL' AND cancelled_at IS NULL`,
    [studentId, academicYear],
  );
  return yearCovered?.found ? 'ANNUAL' : 'MONTHLY';
}

/**
 * The class paid yearly whose year covers a student who is in no open standard class any more: it
 * has ended or was deleted, or they left it after a payment for it. The class's year comes first:
 * the registration fee pays for the year too when the yearly fee was emptied since.
 * @param {number} studentId
 * @param {string} academicYear "YYYY-YYYY"
 * @returns {Promise<{class_id: number, fee_type: string, billed: number, payment_frequency: string,
 *   annual_fee: number|null, class_year_fee: number|null}|undefined>} The charge that pays for the
 *   year (its type and amount), and the fees of the class's age group now.
 */
async function getPastYearlyClass(studentId, academicYear) {
  return db.getQuery(
    `SELECT c.id AS class_id, charge.fee_type, charge.amount AS billed,
            ag.payment_frequency, ag.annual_fee, ag.class_year_fee
     FROM student_fee_charges charge
     JOIN classes c ON c.id = charge.related_class_id
     LEFT JOIN class_students cs ON cs.class_id = c.id AND cs.student_id = charge.student_id
     LEFT JOIN age_groups ag ON ag.id = c.age_group_id
     WHERE charge.student_id = ? AND charge.academic_year = ?
       AND charge.fee_type IN ('ANNUAL', 'CLASS_YEAR')
       AND charge.payment_frequency = 'ANNUAL' AND charge.cancelled_at IS NULL
       AND CASE WHEN cs.class_id IS NULL THEN charge.amount_paid > 0
                ELSE c.status != 'active' OR c.deleted_at IS NOT NULL END
       AND NOT EXISTS (
         SELECT 1 FROM class_students other JOIN classes o ON o.id = other.class_id
         WHERE other.student_id = charge.student_id AND o.fee_type = 'standard'
           AND o.status = 'active' AND o.deleted_at IS NULL
       )
     ORDER BY charge.fee_type = 'CLASS_YEAR' DESC LIMIT 1`,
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
  toFeeGroups,
  feesDiffer,
  resolveStudentFeeGroup,
  resolvePaymentFrequency,
  getPastYearlyClass,
  getStudentPaymentFrequency,
  getClassesWithSpecialFees,
  getStudentFeeGroupChoice,
};
