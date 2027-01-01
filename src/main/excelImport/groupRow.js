/**
 * @fileoverview Imports one row of the sheet «المجموعات».
 */

const { error: logError } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const { runQuery, getQuery } = require('../../db/db');
const { generateMatricule } = require('../services/matriculeService');
const { getCellValueByHeader } = require('./cells');

async function processGroupRow(row, headerRow) {
  try {
    const matricule = getCellValueByHeader(headerRow, row, 'الرقم التعريفي');
    const name = getCellValueByHeader(headerRow, row, 'اسم المجموعة');
    const description = getCellValueByHeader(headerRow, row, 'الوصف');
    const category = getCellValueByHeader(headerRow, row, 'الفئة');

    if (!name || !category) {
      return { success: false, message: 'عمود اسم المجموعة أو الفئة غير موجود.' };
    }

    const data = {
      name,
      description,
      category,
    };

    if (!data.name || !data.category) {
      return { success: false, message: 'اسم المجموعة والفئة مطلوبان.' };
    }

    const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);

    if (matricule) {
      // Update existing record
      const existingGroup = await getQuery('SELECT id FROM groups WHERE matricule = ?', [
        matricule,
      ]);
      if (!existingGroup) {
        return { success: false, message: `المجموعة بالرقم التعريفي "${matricule}" غير موجودة.` };
      }

      if (fields.length === 0) {
        return { success: true, message: 'لا يوجد بيانات لتحديثها.' };
      }

      const setClauses = fields.map((field) => `${field} = ?`).join(', ');
      const values = [...fields.map((k) => data[k]), matricule];
      await runQuery(`UPDATE groups SET ${setClauses} WHERE matricule = ?`, values);
      return { success: true };
    }

    // Insert new record
    const existingGroup = await getQuery('SELECT id FROM groups WHERE name = ?', [data.name]);
    if (existingGroup) {
      return { success: false, message: `المجموعة "${data.name}" موجودة بالفعل.` };
    }

    const newMatricule = await generateMatricule('group');
    const allData = { ...data, matricule: newMatricule };

    const allFields = Object.keys(allData).filter(
      (k) => allData[k] !== null && allData[k] !== undefined,
    );
    const placeholders = allFields.map(() => '?').join(', ');
    const values = allFields.map((k) => allData[k]);
    await runQuery(`INSERT INTO groups (${allFields.join(', ')}) VALUES (${placeholders})`, values);
    return { success: true };
  } catch (error) {
    logError('Error processing group row:', error);
    return { success: false, message: arabicReason(error) };
  }
}

module.exports = {
  processGroupRow,
};
