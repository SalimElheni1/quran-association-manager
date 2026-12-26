/**
 * @fileoverview Imports one row of the sheet «الحضور».
 */

const { runQuery, getQuery } = require('../../db/db');
const { readRow, text, day, word } = require('./cells');

const COLUMNS = {
  studentMatricule: text('الرقم التعريفي للطالب'),
  className: text('اسم الفصل'),
  date: day('التاريخ'),
  status: word('الحالة', { حاضر: 'present', غائب: 'absent', متأخر: 'late' }),
};

async function processAttendanceRow(row, headerRow) {
  const { data: cells, refusal } = readRow(headerRow, row, COLUMNS);
  if (refusal) return { success: false, message: refusal };
  const { studentMatricule, className } = cells;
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
    date: cells.date,
    status: cells.status,
  };
  if (!data.date || !data.status) return { success: false, message: 'التاريخ والحالة مطلوبان.' };
  const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);
  const placeholders = fields.map(() => '?').join(', ');
  const values = fields.map((k) => data[k]);
  await runQuery(`INSERT INTO attendance (${fields.join(', ')}) VALUES (${placeholders})`, values);
  return { success: true };
}

module.exports = {
  processAttendanceRow,
};
