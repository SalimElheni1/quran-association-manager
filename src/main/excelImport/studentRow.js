/**
 * @fileoverview Imports one row of the sheet «الطلاب».
 */

const { error: logError } = require('../logger');
const { runQuery, getQuery } = require('../../db/db');
const { generateMatricule } = require('../services/matriculeService');
const { getColumnIndex, getCellValueByHeader, GENDER_MAP_AR_TO_EN } = require('./cells');

async function processStudentRow(row, headerRow) {
  try {
    const genderIdx = getColumnIndex(headerRow, 'الجنس');
    if (genderIdx > 0) {
      const genderCell = row.getCell(genderIdx);
      if (genderCell && genderCell.value) {
        genderCell.value = GENDER_MAP_AR_TO_EN[genderCell.value] || genderCell.value;
      }
    }

    const statusIdx = getColumnIndex(headerRow, 'الحالة');
    if (statusIdx > 0) {
      const statusCell = row.getCell(statusIdx);
      if (statusCell && statusCell.value) {
        statusCell.value = STATUS_MAP_AR_TO_EN[statusCell.value] || statusCell.value;
      }
    }

    const civilStatusIdx = getColumnIndex(headerRow, 'الحالة الاجتماعية (راشد)');
    if (civilStatusIdx > 0) {
      const civilStatusCell = row.getCell(civilStatusIdx);
      if (civilStatusCell && civilStatusCell.value) {
        const civilStatusMap = {
          أعزب: 'single',
          متزوج: 'married',
          مطلق: 'divorced',
          أرمل: 'widowed',
        };
        civilStatusCell.value = civilStatusMap[civilStatusCell.value] || civilStatusCell.value;
      }
    }

    const matricule = getCellValueByHeader(headerRow, row, 'الرقم التعريفي');

    const data = {
      name: getCellValueByHeader(headerRow, row, 'الاسم واللقب'),
      date_of_birth: getCellValueByHeader(headerRow, row, 'تاريخ الميلاد'),
      gender: getCellValueByHeader(headerRow, row, 'الجنس'),
      address: getCellValueByHeader(headerRow, row, 'العنوان'),
      contact_info: getCellValueByHeader(headerRow, row, 'رقم الهاتف'),
      email: getCellValueByHeader(headerRow, row, 'البريد الإلكتروني'),
      status: getCellValueByHeader(headerRow, row, 'الحالة'),
      national_id: getCellValueByHeader(headerRow, row, 'رقم الهوية'),
      memorization_level: getCellValueByHeader(headerRow, row, 'مستوى الحفظ'),
      notes: getCellValueByHeader(headerRow, row, 'ملاحظات'),
      parent_name: getCellValueByHeader(headerRow, row, 'اسم ولي الأمر (طفل)'),
      guardian_relation: getCellValueByHeader(headerRow, row, 'صلة القرابة (طفل)'),
      parent_contact: getCellValueByHeader(headerRow, row, 'هاتف ولي الأمر (طفل)'),
      guardian_email: getCellValueByHeader(headerRow, row, 'البريد الإلكتروني للولي (طفل)'),
      emergency_contact_name: getCellValueByHeader(
        headerRow,
        row,
        'جهة الاتصال في حالات الطوارئ (طفل)',
      ),
      emergency_contact_phone: getCellValueByHeader(headerRow, row, 'هاتف الطوارئ (طفل)'),
      health_conditions: getCellValueByHeader(headerRow, row, 'الحالة الصحية (طفل)'),
      school_name: getCellValueByHeader(headerRow, row, 'اسم المدرسة (طفل)'),
      grade_level: getCellValueByHeader(headerRow, row, 'المستوى الدراسي (طفل)'),
      educational_level: getCellValueByHeader(headerRow, row, 'المستوى التعليمي (راشد)'),
      occupation: getCellValueByHeader(headerRow, row, 'المهنة (راشد)'),
      civil_status: getCellValueByHeader(headerRow, row, 'الحالة الاجتماعية (راشد)'),
      related_family_members: getCellValueByHeader(headerRow, row, 'أفراد العائلة المسجلون (راشد)'),
      fee_category: getCellValueByHeader(headerRow, row, 'فئة الرسوم'),
      sponsor_name: getCellValueByHeader(headerRow, row, 'اسم الكفيل'),
      sponsor_phone: getCellValueByHeader(headerRow, row, 'هاتف الكفيل'),
      sponsor_cin: getCellValueByHeader(headerRow, row, 'رقم هوية الكفيل'),
      financial_assistance_notes: getCellValueByHeader(headerRow, row, 'ملاحظات المساعدة المالية'),
    };

    if (!data.name) return { success: false, message: 'اسم الطالب مطلوب.' };

    const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);

    if (matricule) {
      // Update existing record
      const existingStudent = await getQuery('SELECT id FROM students WHERE matricule = ?', [
        matricule,
      ]);
      if (!existingStudent) {
        return { success: false, message: `الطالب بالرقم التعريفي "${matricule}" غير موجود.` };
      }

      if (fields.length === 0) {
        return { success: true, message: 'لا يوجد بيانات لتحديثها.' }; // Nothing to update
      }

      const setClauses = fields.map((field) => `${field} = ?`).join(', ');
      const values = [...fields.map((k) => data[k]), matricule];
      await runQuery(`UPDATE students SET ${setClauses} WHERE matricule = ?`, values);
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

    await runQuery(
      `INSERT INTO students (${allFields.join(', ')}) VALUES (${placeholders})`,
      values,
    );
    return { success: true };
  } catch (error) {
    logError('Error processing student row:', error);
    return { success: false, message: `حدث خطأ غير متوقع: ${error.message}` };
  }
}

const STATUS_MAP_AR_TO_EN = { نشط: 'active', 'غير نشط': 'inactive' };

module.exports = {
  processStudentRow,
};
