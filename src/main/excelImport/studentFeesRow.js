/**
 * @fileoverview Imports one row of the sheet «رسوم الطلاب».
 */

const { error: logError } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const { getQuery } = require('../../db/db');
const { getCellValueByHeader } = require('./cells');

/**
 * A row of the «رسوم الطلاب» sheet: a paper receipt recorded as a fee payment on its own day,
 * by the importing user, with the rules of the payment screen. The optional columns may be
 * missing.
 * @param {object} row - ExcelJS row
 * @param {object} headerRow - ExcelJS header row
 * @param {{userId?: number|null}} [context] - who imports
 * @returns {Promise<{success: boolean, message?: string}>}
 */
async function processStudentFeesRow(row, headerRow, { userId = null } = {}) {
  const { cellValue, importDay, importAmount } = require('../utils/importValues');
  try {
    // Helper function to get and trim cell values, preserving leading zeros for receipt numbers
    const getTrimmedCellValue = (headerText, preserveLeadingZeros = false) => {
      const value = cellValue(getCellValueByHeader(headerRow, row, headerText));
      if (value === null || value === undefined || value === '') return null;
      if (preserveLeadingZeros && typeof value === 'number') {
        return String(value).padStart(3, '0');
      }
      return String(value).trim();
    };

    // Payment method mapping
    const PAYMENT_METHOD_MAP = {
      نقدي: 'CASH',
      شيك: 'CHECK',
      تحويل: 'TRANSFER',
      'تحويل بنكي': 'TRANSFER',
    };

    // Payment type mapping
    const PAYMENT_TYPE_MAP = {
      'رسوم شهرية': 'MONTHLY',
      'رسوم سنوية': 'ANNUAL',
      'رسوم خاصة': 'SPECIAL',
      MONTHLY: 'MONTHLY',
      ANNUAL: 'ANNUAL',
      SPECIAL: 'SPECIAL',
    };

    // A date cell or an amount cell is read as typed (05/10/2026, 12,500), not as text.
    const rawAmount = cellValue(getCellValueByHeader(headerRow, row, 'المبلغ'));
    const rawPaymentDate = cellValue(getCellValueByHeader(headerRow, row, 'تاريخ الدفع'));
    const data = {
      student_matricule: getTrimmedCellValue('رقم التعريفي'),
      amount: importAmount(rawAmount),
      payment_date: importDay(rawPaymentDate),
      payment_method: getTrimmedCellValue('طريقة الدفع'),
      payment_type: getTrimmedCellValue('نوع الدفعة'),
      class_matricule: getTrimmedCellValue('رقم تعريفي الفصل'),
      academic_year: getTrimmedCellValue('السنة الدراسية'),
      receipt_number: getTrimmedCellValue('رقم الوصل', true),
      check_number: getTrimmedCellValue('رقم الشيك', true),
      notes: getTrimmedCellValue('ملاحظات'),
    };

    // Validation with better error messages
    if (!data.student_matricule) {
      return { success: false, message: 'رقم التعريفي للطالب مطلوب.' };
    }
    if (data.amount === null || data.amount <= 0) {
      return {
        success: false,
        message: `المبلغ غير صالح: "${rawAmount ?? ''}". يجب أن يكون رقماً موجباً.`,
      };
    }
    if (rawPaymentDate === null || rawPaymentDate === undefined || rawPaymentDate === '') {
      return { success: false, message: 'تاريخ الدفع مطلوب.' };
    }
    if (!data.payment_date) {
      return {
        success: false,
        message: `تاريخ الدفع «${rawPaymentDate}» غير صالح: اكتبه سنة-شهر-يوم (2026-10-05) أو يوم/شهر/سنة (05/10/2026).`,
      };
    }
    if (!data.payment_method) {
      return { success: false, message: 'طريقة الدفع مطلوبة.' };
    }

    // Validate student exists
    const student = await getQuery('SELECT id FROM students WHERE matricule = ?', [
      data.student_matricule,
    ]);
    if (!student) {
      return {
        success: false,
        message: `الطالب بالرقم التعريفي "${data.student_matricule}" غير موجود.`,
      };
    }

    // Map payment method
    const mappedPaymentMethod = PAYMENT_METHOD_MAP[data.payment_method] || data.payment_method;
    if (!['CASH', 'CHECK', 'TRANSFER'].includes(mappedPaymentMethod)) {
      return { success: false, message: 'طريقة الدفع يجب أن تكون نقدي، شيك، أو تحويل.' };
    }

    // Map payment type
    const mappedPaymentType = PAYMENT_TYPE_MAP[data.payment_type] || data.payment_type;
    if (!['MONTHLY', 'ANNUAL', 'SPECIAL'].includes(mappedPaymentType)) {
      return { success: false, message: 'نوع الدفعة يجب أن يكون رسوم شهرية، سنوية، أو خاصة.' };
    }

    // For SPECIAL payments, validate class exists if class_matricule is provided
    let classId = null;
    if (mappedPaymentType === 'SPECIAL' && data.class_matricule) {
      const classData = await getQuery('SELECT id FROM classes WHERE matricule = ?', [
        data.class_matricule,
      ]);
      if (!classData) {
        return {
          success: false,
          message: `الفصل بالرقم التعريفي "${data.class_matricule}" غير موجود.`,
        };
      }
      classId = data.class_matricule;
    }

    if (!data.receipt_number) {
      const year = data.payment_date.slice(0, 4);
      const lastPayment = await getQuery(
        'SELECT receipt_number FROM student_payments WHERE receipt_number LIKE ? ORDER BY id DESC LIMIT 1',
        [`RCP-${year}-%`],
      );
      let sequence = 1;
      if (lastPayment?.receipt_number) {
        const lastSeq = Number.parseInt(lastPayment.receipt_number.split('-')[2]);
        sequence = lastSeq + 1;
      }
      data.receipt_number = `RCP-${year}-${sequence.toString().padStart(4, '0')}`;
    } else {
      const existingPayment = await getQuery(
        'SELECT id FROM student_payments WHERE receipt_number = ?',
        [data.receipt_number],
      );
      if (existingPayment) {
        return { success: false, message: `رقم الوصل "${data.receipt_number}" موجود بالفعل.` };
      }
    }

    // Record the payment using the existing handler
    const paymentDetails = {
      student_id: student.id,
      amount: data.amount,
      payment_date: data.payment_date,
      payment_method: mappedPaymentMethod,
      payment_type: mappedPaymentType,
      // Without a year, the payment goes to the current (configured) academic year.
      academic_year: data.academic_year || null,
      receipt_number: data.receipt_number,
      check_number: data.check_number,
      notes: data.notes,
      class_id: classId, // This will be stored in the class_id column
    };

    try {
      await require('../services/fees/feePayments').recordStudentPayment(null, paymentDetails, {
        userId,
      });
    } catch (error) {
      // The payment screen's refusal (cash limit, date, academic year...) is this row's reason.
      return { success: false, message: error.message };
    }

    return { success: true };
  } catch (error) {
    logError('Error processing student fees row:', error);
    return { success: false, message: arabicReason(error) };
  }
}

module.exports = {
  processStudentFeesRow,
};
