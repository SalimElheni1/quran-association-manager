/**
 * @fileoverview Imports one row of the sheet «المعلمون».
 */

const { error: logError } = require('../logger');
const { runQuery, getQuery } = require('../../db/db');
const { generateMatricule } = require('../services/matriculeService');
const { getColumnIndex, getCellValueByHeader, GENDER_MAP_AR_TO_EN } = require('./cells');

async function processTeacherRow(row, headerRow) {
  try {
    const genderIdx = getColumnIndex(headerRow, 'الجنس');
    if (genderIdx > 0) {
      const genderCell = row.getCell(genderIdx);
      if (genderCell && genderCell.value) {
        genderCell.value = GENDER_MAP_AR_TO_EN[genderCell.value] || genderCell.value;
      }
    }

    const matricule = getCellValueByHeader(headerRow, row, 'الرقم التعريفي');

    const data = {
      name: getCellValueByHeader(headerRow, row, 'الاسم واللقب'),
      national_id: getCellValueByHeader(headerRow, row, 'رقم الهوية'),
      contact_info: getCellValueByHeader(headerRow, row, 'رقم الهاتف'),
      email: getCellValueByHeader(headerRow, row, 'البريد الإلكتروني'),
      gender: getCellValueByHeader(headerRow, row, 'الجنس'),
      address: getCellValueByHeader(headerRow, row, 'العنوان'),
      date_of_birth: getCellValueByHeader(headerRow, row, 'تاريخ الميلاد'),
      educational_level: getCellValueByHeader(headerRow, row, 'المستوى التعليمي'),
      specialization: getCellValueByHeader(headerRow, row, 'التخصص'),
      years_of_experience: getCellValueByHeader(headerRow, row, 'سنوات الخبرة'),
      availability: getCellValueByHeader(headerRow, row, 'أوقات التوفر'),
      notes: getCellValueByHeader(headerRow, row, 'ملاحظات'),
    };

    if (!data.name) return { success: false, message: 'اسم المعلم مطلوب.' };

    const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);

    if (matricule) {
      // Update existing record
      const existingTeacher = await getQuery('SELECT id FROM teachers WHERE matricule = ?', [
        matricule,
      ]);
      if (!existingTeacher) {
        return { success: false, message: `المعلم بالرقم التعريفي "${matricule}" غير موجود.` };
      }

      if (fields.length === 0) {
        return { success: true, message: 'لا يوجد بيانات لتحديثها.' };
      }

      const setClauses = fields.map((field) => `${field} = ?`).join(', ');
      const values = [...fields.map((k) => data[k]), matricule];
      await runQuery(`UPDATE teachers SET ${setClauses} WHERE matricule = ?`, values);
      return { success: true };
    }
    // Insert new record
    const existingTeacher = await getQuery('SELECT id FROM teachers WHERE national_id = ?', [
      data.national_id,
    ]);
    if (existingTeacher) {
      return { success: false, message: `المعلم برقم الهوية "${data.national_id}" موجود بالفعل.` };
    }

    const newMatricule = await generateMatricule('teacher');
    const allData = { ...data, matricule: newMatricule };

    const allFields = Object.keys(allData).filter(
      (k) => allData[k] !== null && allData[k] !== undefined,
    );
    const placeholders = allFields.map(() => '?').join(', ');
    const values = allFields.map((k) => allData[k]);

    await runQuery(
      `INSERT INTO teachers (${allFields.join(', ')}) VALUES (${placeholders})`,
      values,
    );
    return { success: true };
  } catch (error) {
    logError('Error processing teacher row:', error);
    return { success: false, message: error.message };
  }
}

module.exports = {
  processTeacherRow,
};
