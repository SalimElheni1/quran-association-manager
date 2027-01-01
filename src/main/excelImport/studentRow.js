/**
 * @fileoverview Imports one row of the sheet «الطلاب».
 */

const { error: logError } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const { runQuery, getQuery } = require('../../db/db');
const { generateMatricule } = require('../services/matriculeService');
const chargeSync = require('../services/fees/chargeSync');
const { readRow, text, day, word, GENDERS, STATUSES, CIVIL_STATUSES } = require('./cells');

const COLUMNS = {
  matricule: text('الرقم التعريفي'),
  name: text('الاسم واللقب'),
  date_of_birth: day('تاريخ الميلاد'),
  gender: word('الجنس', GENDERS),
  address: text('العنوان'),
  contact_info: text('رقم الهاتف'),
  email: text('البريد الإلكتروني'),
  status: word('الحالة', STATUSES),
  national_id: text('رقم الهوية'),
  memorization_level: text('مستوى الحفظ'),
  notes: text('ملاحظات'),
  parent_name: text('اسم ولي الأمر (طفل)'),
  guardian_relation: text('صلة القرابة (طفل)'),
  parent_contact: text('هاتف ولي الأمر (طفل)'),
  guardian_email: text('البريد الإلكتروني للولي (طفل)'),
  emergency_contact_name: text('جهة الاتصال في حالات الطوارئ (طفل)'),
  emergency_contact_phone: text('هاتف الطوارئ (طفل)'),
  health_conditions: text('الحالة الصحية (طفل)'),
  school_name: text('اسم المدرسة (طفل)'),
  grade_level: text('المستوى الدراسي (طفل)'),
  educational_level: text('المستوى التعليمي (راشد)'),
  occupation: text('المهنة (راشد)'),
  civil_status: word('الحالة الاجتماعية (راشد)', CIVIL_STATUSES),
  related_family_members: text('أفراد العائلة المسجلون (راشد)'),
  fee_category: word('فئة الرسوم', {
    'يستطيع الدفع': 'CAN_PAY',
    'قادر على الدفع': 'CAN_PAY',
    يدفع: 'CAN_PAY',
    مكفول: 'SPONSORED',
    'طالب مكفول': 'SPONSORED',
    'معفى من الرسوم': 'EXEMPT',
    'معفى من الدفع': 'EXEMPT',
    معفى: 'EXEMPT',
  }),
  sponsor_name: text('اسم الكفيل'),
  sponsor_phone: text('هاتف الكفيل'),
  sponsor_cin: text('رقم هوية الكفيل'),
  financial_assistance_notes: text('ملاحظات المساعدة المالية'),
};

async function processStudentRow(row, headerRow) {
  try {
    const { data: cells, refusal } = readRow(headerRow, row, COLUMNS);
    if (refusal) return { success: false, message: refusal };
    const { matricule, ...data } = cells;

    if (!data.name) return { success: false, message: 'اسم الطالب مطلوب.' };

    const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);

    if (matricule) {
      // Update existing record
      const existingStudent = await getQuery(
        'SELECT id, status, fee_category FROM students WHERE matricule = ?',
        [matricule],
      );
      if (!existingStudent) {
        return { success: false, message: `الطالب بالرقم التعريفي "${matricule}" غير موجود.` };
      }

      if (fields.length === 0) {
        return { success: true, message: 'لا يوجد بيانات لتحديثها.' }; // Nothing to update
      }

      const setClauses = fields.map((field) => `${field} = ?`).join(', ');
      const values = [...fields.map((k) => data[k]), matricule];
      await runQuery(`UPDATE students SET ${setClauses} WHERE matricule = ?`, values);
      // What the student pays changed: billed again, as the student form does (students:update).
      // Never throws: a billing failure is logged and the row is kept.
      const paysDifferently = ['status', 'fee_category'].some(
        (field) => fields.includes(field) && data[field] !== existingStudent[field],
      );
      if (paysDifferently) {
        await chargeSync.triggerChargeRegenerationForStudent(existingStudent.id, {
          rebillLaterMonths: true,
        });
      }
      return { success: true };
    }
    // Insert new record
    const existingStudent = await getQuery(
      'SELECT id FROM students WHERE name = ? OR national_id = ?',
      [data.name, data.national_id],
    );
    if (existingStudent) {
      return { success: false, message: `الطالب "${data.name}" موجود بالفعل.` };
    }

    const newMatricule = await generateMatricule('student');
    const allData = { ...data, matricule: newMatricule };

    const allFields = Object.keys(allData).filter(
      (k) => allData[k] !== null && allData[k] !== undefined,
    );
    const placeholders = allFields.map(() => '?').join(', ');
    const values = allFields.map((k) => allData[k]);

    const added = await runQuery(
      `INSERT INTO students (${allFields.join(', ')}) VALUES (${placeholders})`,
      values,
    );
    // Billed like a student added by hand (students:add).
    try {
      await chargeSync.refreshStudentCharges(added.id);
    } catch (error) {
      logError('Failed to bill an imported student:', error);
    }
    return { success: true };
  } catch (error) {
    logError('Error processing student row:', error);
    return { success: false, message: arabicReason(error) };
  }
}

module.exports = {
  processStudentRow,
};
