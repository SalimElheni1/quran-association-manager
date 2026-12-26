/**
 * @fileoverview IPC handlers for student fee management
 * @author Salim Elhani
 * @version 1.0.0
 */

const { ipcMain } = require('electron');
const { requireRoles } = require('../authMiddleware');
const { getUserIdForEvent } = require('../sessionManager');
const { error: logError } = require('../logger');
const { invalidDataError } = require('../utils/handlerData');
const { studentPaymentValidationSchema } = require('../validationSchemas');
const {
  resolveCurrentFeeAcademicYear,
  getAcademicYearInfo,
} = require('../services/fees/academicYears');
const {
  generateAnnualFeeCharges,
  generateMonthlyFeeCharges,
  generateAllFeeCharges,
} = require('../services/fees/chargeGeneration');
const {
  refreshStudentCharges,
  refreshAllStudentCharges,
  setStudentFeeGroup,
  resetStudentFeeCharges,
} = require('../services/fees/chargeSync');
const {
  getStudentFeeStatus,
  getStudentBalanceSummary,
  listStudentsWithFees,
  getStudentPaymentHistory,
} = require('../services/fees/feeBalances');
const {
  getClassesWithSpecialFees,
  getStudentFeeGroupChoice,
} = require('../services/fees/feeGroups');
const {
  recordStudentPayment,
  deleteStudentPayment,
  refundStudentPayment,
} = require('../services/fees/feePayments');
const { toBillingMonthNumber } = require('../services/fees/feeRules');
const { notifyFinancialDataChanged } = require('../services/financialEvents');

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
          return await getStudentPaymentHistory(studentId, academicYear);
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
        return await getClassesWithSpecialFees(studentId);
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
        return await getStudentFeeGroupChoice(studentId);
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
        try {
          return await listStudentsWithFees(academicYear);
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
          return await generateAllFeeCharges(academicYear, { force });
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

module.exports = {
  registerStudentFeeHandlers,
};
