/**
 * @fileoverview Imports one row of the sheet «الحضور».
 */

const { runQuery, getQuery } = require('../../db/db');
const { getColumnIndex, getCellValueByHeader } = require('./cells');

async function processAttendanceRow(row, headerRow) {
  const statusIdx = getColumnIndex(headerRow, 'الحالة');
  if (statusIdx > 0) {
    const statusAr = row.getCell(statusIdx)?.value;
    if (statusAr) {
      row.getCell(statusIdx).value = ATTENDANCE_MAP_AR_TO_EN[statusAr] || statusAr;
    }
  }

  const studentMatricule = getCellValueByHeader(headerRow, row, 'الرقم التعريفي للطالب');
  const className = getCellValueByHeader(headerRow, row, 'اسم الفصل');
  if (!studentMatricule || !className) {
    return { success: false, message: 'الرقم التعريفي للطالب واسم الفصل مطلوبان.' };
  }
  const student = await getQuery('SELECT id FROM students WHERE matricule = ?', [studentMatricule]);
  if (!student) {
    return {
      success: false,
      message: `لم يتم العثور على طالب بالرقم التعريفي "${studentMatricule}".`,
    };
  }
  const classData = await getQuery('SELECT id FROM classes WHERE name = ? AND deleted_at IS NULL', [
    className,
  ]);
  if (!classData) return { success: false, message: `لم يتم العثور على فصل باسم "${className}".` };
  const data = {
    student_id: student.id,
    class_id: classData.id,
    date: getCellValueByHeader(headerRow, row, 'التاريخ'),
    status: getCellValueByHeader(headerRow, row, 'الحالة'),
  };
  if (!data.date || !data.status) return { success: false, message: 'التاريخ والحالة مطلوبان.' };
  const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);
  const placeholders = fields.map(() => '?').join(', ');
  const values = fields.map((k) => data[k]);
  await runQuery(`INSERT INTO attendance (${fields.join(', ')}) VALUES (${placeholders})`, values);
  return { success: true };
}

const ATTENDANCE_MAP_AR_TO_EN = {
  حاضر: 'present',
  غائب: 'absent',
};

module.exports = {
  processAttendanceRow,
};
