/**
 * @fileoverview The academic year in force, from the settings, and the years a caller may ask for.
 */

const db = require('../../../db/db');
const { INVALID_ACADEMIC_YEAR_MESSAGE, isValidAcademicYear } = require('../../utils/academicYear');
const { getCurrentAcademicYear } = require('./feeRules');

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
 * Gets the current academic year using the configured start month from settings.
 * Falls back to September (9) when the setting is missing.
 * @param {Date} referenceDate Optional reference date (default: now)
 * @returns {Promise<string>} Academic year in format "YYYY-YYYY" (e.g., "2024-2025")
 */
async function getConfiguredAcademicYear(referenceDate = new Date()) {
  const startMonthSetting = await getSetting('academic_year_start_month');
  const startMonth = Number.parseInt(startMonthSetting || '9', 10);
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

/**
 * The configured academic-year start month and the current academic year, for the renderer,
 * which must use the same year as the charges it shows and the payments it records.
 * @returns {Promise<{startMonth: number, academicYear: string}>}
 */
async function getAcademicYearInfo() {
  const startMonth =
    Number.parseInt((await getSetting('academic_year_start_month')) || '9', 10) || 9;
  return { startMonth, academicYear: getCurrentAcademicYear(startMonth) };
}

module.exports = {
  getSetting,
  getConfiguredAcademicYear,
  resolveFeeAcademicYear,
  resolveCurrentFeeAcademicYear,
  getAcademicYearInfo,
};
