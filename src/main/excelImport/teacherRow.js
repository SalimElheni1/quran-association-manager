/**
 * @fileoverview Imports one row of the sheet «المعلمون».
 */

const { error: logError } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const { runQuery, getQuery } = require('../../db/db');
const { generateMatricule } = require('../services/matriculeService');
const { readRow, text, day, count, word, GENDERS } = require('./cells');

const COLUMNS = {
  matricule: text('الرقم التعريفي'),
  name: text('الاسم واللقب'),
  national_id: text('رقم الهوية'),
  contact_info: text('رقم الهاتف'),
  email: text('البريد الإلكتروني'),
  gender: word('الجنس', GENDERS),
  address: text('العنوان'),
  date_of_birth: day('تاريخ الميلاد'),
  educational_level: text('المستوى التعليمي'),
  specialization: text('التخصص'),
  years_of_experience: count('سنوات الخبرة'),
  availability: text('أوقات التوفر'),
  notes: text('ملاحظات'),
};

async function processTeacherRow(row, headerRow) {
  try {
    const { data: cells, refusal } = readRow(headerRow, row, COLUMNS);
    if (refusal) return { success: false, message: refusal };
    const { matricule, ...data } = cells;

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
    return { success: false, message: arabicReason(error) };
  }
}

module.exports = {
  processTeacherRow,
};
