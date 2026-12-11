/**
 * The academic-year rule of the fee charges: "YYYY-YYYY", two consecutive years (2025-2026).
 * The IPC argument schemas of the fee channels (ipcValidation.js) and the fee functions behind
 * them (studentFeeHandlers.js) both apply it, so a year typed as "2026" or "2026/2027" can never
 * become the academic year of a charge.
 */

const INVALID_ACADEMIC_YEAR_MESSAGE =
  'السنة الدراسية غير صالحة: اكتبها بالشكل 2025-2026 (سنتان متتاليتان)، أو اتركها فارغة للسنة الحالية.';

/**
 * @param {*} value
 * @returns {boolean} true for "YYYY-YYYY" where the second year follows the first.
 */
function isValidAcademicYear(value) {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{4})$/.exec(value) : null;
  return !!match && Number(match[2]) === Number(match[1]) + 1;
}

/**
 * The canonical form of an academic year a person typed: "YYYY-YYYY", also accepted with a
 * slash ("2025/2026", as paper receipts write it).
 * @param {*} value
 * @returns {string|null} "YYYY-YYYY", or null when it is not a valid academic year.
 */
function canonicalAcademicYear(value) {
  if (typeof value !== 'string') return null;
  const year = value.trim().replace('/', '-');
  return isValidAcademicYear(year) ? year : null;
}

module.exports = { INVALID_ACADEMIC_YEAR_MESSAGE, isValidAcademicYear, canonicalAcademicYear };
