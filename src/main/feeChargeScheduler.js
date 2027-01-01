/**
 * @fileoverview Automated fee charge generation scheduler for Quran Manager.
 * Handles automatic creation of student fee charges to prevent manual errors.
 *
 * This module provides background scheduling for:
 * - Annual fee charge generation at academic year start
 * - Monthly fee charge generation on schedule
 * - Duplicate prevention and transaction safety
 *
 * @author Salim Elhani
 * @version 1.0.0
 */

const {
  generateAnnualFeeCharges,
  generateMonthlyFeeCharges,
} = require('./services/fees/chargeGeneration');
const { getCurrentAcademicYear } = require('./services/fees/feeRules');
const { log, error: logError, warn: logWarn } = require('./logger');

let schedulerIntervalId = null;

/**
 * Bills the annual charge of the academic year to every eligible student who doesn't have one
 * yet. Students already billed are skipped one by one, so a student billed early (a newcomer
 * registered on the first days of the year) never keeps the rest of the branch from being billed.
 * @param {string} academicYear - The academic year (e.g., '2024-2025')
 * @returns {Promise<boolean>} - True if any charge was created
 */
const generatePendingAnnualCharges = async (academicYear) => {
  try {
    const result = await generateAnnualFeeCharges(academicYear);
    const createdCount = (result && result.createdCount) || 0;
    log(`Annual charges for ${academicYear}: ${createdCount} created`);
    return createdCount > 0;
  } catch (error) {
    logError('Failed to generate annual charges:', error);
    // Don't throw - let other automated processes continue
    return false;
  }
};

/**
 * Generates a month's charges for every eligible student who doesn't have one yet.
 * Students already billed for the month are skipped per student, so a student billed
 * on enrollment never stops the rest of the branch from being billed.
 * @param {string} academicYear - The academic year
 * @param {number} month - The month (1-12)
 * @returns {Promise<boolean>} - True if any charges were created
 */
const generateMonthlyChargesIfNeeded = async (academicYear, month) => {
  try {
    log(`Generating monthly charges for ${academicYear}, month ${month}...`);

    const result = await generateMonthlyFeeCharges(academicYear, month);
    if (result && result.success) {
      log(
        `Monthly charges for ${academicYear}, month ${month}: ${result.createdCount || 0} created`,
      );
      return (result.createdCount || 0) > 0;
    } else {
      logWarn(
        `Monthly charge generation skipped or failed: ${result?.message || result?.error || 'Unknown'}`,
      );
      return false;
    }
  } catch (error) {
    logError(`Failed to generate monthly charges for ${academicYear}, month ${month}:`, error);
    return false;
  }
};

/**
 * The month after `date` and the academic year it belongs to. The academic year is worked out
 * from the next month's own date, so the month that starts a new academic year (e.g. September,
 * billed from the generation day in August) is billed under the new year, not the ending one.
 * @param {number} startMonth - Month the academic year starts (1-12)
 * @param {Date} [date=new Date()]
 * @returns {{month: number, academicYear: string}}
 */
const getNextBillingMonth = (startMonth, date = new Date()) => {
  const firstOfNextMonth = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  return {
    month: firstOfNextMonth.getMonth() + 1,
    academicYear: getCurrentAcademicYear(startMonth, firstOfNextMonth),
  };
};

/**
 * Checks and generates charges on app startup (handles offline app scenario).
 * @param {Object} settings - Application settings
 */
const onAppStartup = async (settings) => {
  try {
    if (!settings.auto_charge_generation_enabled) {
      log('[Startup] Automated fee charge generation is disabled - no charges billed.');
      return;
    }

    log('[Startup] Checking for missing charges...');

    const startMonth = parseInt(settings.academic_year_start_month || 9);
    const genDay = parseInt(settings.charge_generation_day || 25);
    const currentDate = new Date();
    const currentMonth = currentDate.getMonth() + 1;
    const currentDay = currentDate.getDate();
    const academicYear = getCurrentAcademicYear(startMonth);

    log(`[Startup] Academic year: ${academicYear}, Current month: ${currentMonth}`);

    // Check and generate annual charges if needed
    await generatePendingAnnualCharges(academicYear);
    log(`[Startup] Annual charges checked for ${academicYear}`);

    // Always ensure current month exists
    await generateMonthlyChargesIfNeeded(academicYear, currentMonth);
    log(`[Startup] Current month (${currentMonth}) charges checked`);

    // If past generation day, ensure next month exists
    if (currentDay >= genDay) {
      const { month: nextMonth, academicYear: nextYear } = getNextBillingMonth(
        startMonth,
        currentDate,
      );

      await generateMonthlyChargesIfNeeded(nextYear, nextMonth);
      log(`[Startup] Next month (${nextMonth}) charges checked (past day ${genDay})`);
    }

    log('[Startup] Charge check completed');
  } catch (error) {
    // CRITICAL: We catch but don't rethrow to ensure app startup finishes
    logError('[Startup] Non-fatal error during missing charges check:', error);
  }
};

/**
 * Main function that checks what charges need to be generated and creates them.
 * Called by the scheduler interval.
 * @param {Object} settings - Application settings
 */
const checkAndGenerateCharges = async (settings) => {
  try {
    const startMonth = parseInt(settings.academic_year_start_month || 9);
    const genDay = parseInt(settings.charge_generation_day || 25);
    const currentDate = new Date();
    const currentMonth = currentDate.getMonth() + 1;
    const currentDay = currentDate.getDate();

    log(`[Scheduler] Daily check - Day ${currentDay} of month ${currentMonth}`);

    // The annual charge of the current academic year, for every student not billed yet (e.g. on
    // the first days of a new academic year while the app stays open).
    const academicYear = getCurrentAcademicYear(startMonth, currentDate);
    await generatePendingAnnualCharges(academicYear);

    // The month that has started, as at startup: a computer asleep from the generation day to the
    // end of the month, with the app left open, has not billed it yet.
    await generateMonthlyChargesIfNeeded(academicYear, currentMonth);

    // Only generate next month on/after generation day
    if (currentDay >= genDay) {
      const { month: nextMonth, academicYear: nextYear } = getNextBillingMonth(
        startMonth,
        currentDate,
      );

      if (await generateMonthlyChargesIfNeeded(nextYear, nextMonth)) {
        log(`[Scheduler] Generated charges for next month (${nextMonth})`);
      } else {
        log(`[Scheduler] Next month (${nextMonth}) charges already exist`);
      }
    } else {
      log(`[Scheduler] Not yet day ${genDay} - skipping next month generation`);
    }
  } catch (error) {
    logError('[Scheduler] Error in fee charge check:', error);
  }
};

/**
 * Starts the automated fee charge generation scheduler.
 * @param {Object} settings - Application settings object
 */
const startScheduler = (settings) => {
  stopScheduler(); // Stop any existing scheduler first

  if (!settings.auto_charge_generation_enabled) {
    log('Automated fee charge generation is disabled.');
    return;
  }

  log('Starting automated fee charge generation scheduler.');
  log('Charges are checked at startup and then every 24 hours while the app stays open.');

  // Re-check every 24 hours while the app runs; onAppStartup covers each launch.
  schedulerIntervalId = setInterval(
    async () => {
      await checkAndGenerateCharges(settings);
    },
    1000 * 60 * 60 * 24, // 24 hours
  );
};

/**
 * Stops the automated fee charge generation scheduler.
 */
const stopScheduler = () => {
  if (schedulerIntervalId) {
    clearInterval(schedulerIntervalId);
    schedulerIntervalId = null;
    log('Automated fee charge generation scheduler stopped.');
  }
};

/**
 * Manually triggers charge generation check (for use in IPC handlers).
 * @param {Object} settings - Application settings
 * @param {boolean} force - Force regeneration of existing charges
 * @returns {Promise<{success: boolean, message: string}>}
 */
const runManualCheck = async (settings, force = false) => {
  try {
    if (!settings.auto_charge_generation_enabled && !force) {
      return { success: false, message: 'التوليد التلقائي معطل في الإعدادات.' };
    }

    await checkAndGenerateCharges(settings);
    if (force) {
      return { success: true, message: 'تم تحديث جميع رسوم الطلاب بنجاح.' };
    } else {
      return { success: true, message: 'تم إكمال فحص توليد الرسوم اليدوي.' };
    }
  } catch (error) {
    logError('Error in manual charge generation check:', error);
    return { success: false, message: 'فشل في تشغيل الفحص اليدوي.' };
  }
};

module.exports = {
  startScheduler,
  stopScheduler,
  onAppStartup,
  checkAndGenerateCharges,
  runManualCheck,
  generatePendingAnnualCharges,
  generateMonthlyChargesIfNeeded,
  getNextBillingMonth,
};
