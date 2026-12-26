const { ipcMain } = require('electron');
const db = require('../../db/db');
const { classValidationSchema } = require('../validationSchemas');
const { log, error: logError } = require('../logger');
const { toSqliteValues, invalidDataError } = require('../utils/handlerData');
const { mapCategory } = require('../utils/translations');
const { calculateAge } = require('../utils/age');
const { searchCondition } = require('../utils/searchKey');
const { deletedFilter, notDeleted, softDeleteRow, restoreRow } = require('../softDelete');
const { getUserIdForEvent } = require('../sessionManager');
const chargeSync = require('../services/fees/chargeSync');

const classFields = [
  'name',
  'class_type',
  'teacher_id',
  'schedule',
  'start_date',
  'end_date',
  'status',
  'capacity',
  'gender',
  'age_group_id',
  'fee_type',
  'monthly_fee',
];

/** What a class makes its students pay (a standard class has no fee of its own). */
const classFees = (id) =>
  db.getQuery(
    `SELECT c.fee_type, c.age_group_id,
            CASE WHEN c.fee_type = 'special' THEN c.monthly_fee END AS own_fee,
            c.status = 'active' AND c.deleted_at IS NULL AS counts,
            COALESCE(c.fee_type = 'standard' AND ag.payment_frequency = 'ANNUAL', 0) AS paid_yearly
     FROM classes c LEFT JOIN age_groups ag ON ag.id = c.age_group_id
     WHERE c.id = ?`,
    [id],
  );

/**
 * Bills a class's students again after a change to the class. The months billed in advance always
 * follow. For the rest:
 * - a class that is opened or restored, moves to another age group or starts being paid
 *   differently (monthly or yearly) bills the yearly charges and the current month again, as moving
 *   its students does;
 * - a new class fee applies to what is billed next, as an age group's does (ageGroups:update);
 * - a class that ends or is deleted leaves what its students were billed until then, as the delete
 *   dialog says.
 * @param {number} id
 * @param {object} [before] What classFees gave before the change.
 */
async function billClassStudentsAgain(id, before) {
  const after = await classFees(id);
  if (!after?.counts) {
    if (before?.counts) await chargeSync.rebillLaterMonthsForClass(id);
    return;
  }
  const changed = (...fields) => fields.some((field) => before[field] !== after[field]);
  const paidDifferently = !before.counts || changed('age_group_id', 'paid_yearly');
  if (paidDifferently || changed('fee_type', 'own_fee')) {
    await chargeSync.triggerChargeRegenerationForClass(id, {
      repriceBilledCharges: paidDifferently,
      rebillLaterMonths: true,
    });
  }
}

function registerClassHandlers() {
  ipcMain.handle('classes:add', async (_event, classData) => {
    try {
      const validatedData = await classValidationSchema.validateAsync(classData, {
        abortEarly: false,
        stripUnknown: true,
      });

      toSqliteValues(validatedData);

      const fieldsToInsert = classFields.filter((field) => validatedData[field] !== undefined);
      if (fieldsToInsert.length === 0) throw new Error('No valid fields to insert.');
      const placeholders = fieldsToInsert.map(() => '?').join(', ');
      const params = fieldsToInsert.map((field) => validatedData[field] ?? null);
      const sql = `INSERT INTO classes (${fieldsToInsert.join(', ')}) VALUES (${placeholders})`;
      return db.runQuery(sql, params);
    } catch (error) {
      if (error.isJoi) throw invalidDataError(error);
      logError('Error in classes:add handler:', error);
      throw new Error('حدث خطأ غير متوقع في الخادم.');
    }
  });

  ipcMain.handle('classes:update', async (_event, id, classData) => {
    try {
      const validatedData = await classValidationSchema.validateAsync(classData, {
        abortEarly: false,
        stripUnknown: true,
      });

      toSqliteValues(validatedData);

      const fieldsToUpdate = classFields.filter((field) => validatedData[field] !== undefined);
      const setClauses = fieldsToUpdate.map((field) => `${field} = ?`).join(', ');
      const params = [...fieldsToUpdate.map((field) => validatedData[field] ?? null), id];
      const before = await classFees(id);
      const result = await db.runQuery(`UPDATE classes SET ${setClauses} WHERE id = ?`, params);
      await billClassStudentsAgain(id, before);
      return result;
    } catch (error) {
      if (error.isJoi) throw invalidDataError(error);
      logError('Error in classes:update handler:', error);
      throw new Error('حدث خطأ غير متوقع في الخادم.');
    }
  });

  // Soft delete: the class's enrollments, attendance and the fee charges billed for it stay.
  ipcMain.handle('classes:delete', async (event, id) => {
    if (!id || typeof id !== 'number') throw new Error('معرف الفصل صالح مطلوب للحذف.');
    const before = await classFees(id);
    const { changes } = await softDeleteRow('classes', id, getUserIdForEvent(event));
    await billClassStudentsAgain(id, before);
    return { changes };
  });

  ipcMain.handle('classes:restore', async (_event, id) => {
    if (!id || typeof id !== 'number') throw new Error('معرف الفصل صالح مطلوب للاستعادة.');
    const before = await classFees(id);
    const restored = await restoreRow('classes', id);
    await billClassStudentsAgain(id, before);
    return restored;
  });

  ipcMain.handle('classes:get', async (_event, filters) => {
    let sql = `
      SELECT c.id, c.name, c.class_type, c.schedule, c.status, c.gender, c.age_group_id,
             c.teacher_id, t.name as teacher_name,
             ag.name as age_group_name, ag.min_age, ag.max_age, c.deleted_at
      FROM classes c
      LEFT JOIN teachers t ON c.teacher_id = t.id
      LEFT JOIN age_groups ag ON c.age_group_id = ag.id
      WHERE ${deletedFilter(filters, 'c')}
    `;
    const params = [];
    if (filters?.searchTerm) {
      const search = searchCondition(['c.name'], filters.searchTerm);
      sql += ` AND ${search.sql}`;
      params.push(...search.params);
    }
    if (filters?.status) {
      sql += ' AND c.status = ?';
      params.push(filters.status);
    }

    // Check if pagination parameters are provided
    const hasPagination = filters?.page !== undefined || filters?.limit !== undefined;

    if (hasPagination) {
      // Get total count without pagination
      const countSql = `SELECT COUNT(*) as total FROM (${sql}) as filtered_classes`;
      const countResult = await db.getQuery(countSql, params);
      const totalCount = countResult?.total || 0;

      sql += ' ORDER BY c.name ASC';

      // Apply pagination
      const page = parseInt(filters?.page) || 1;
      const limit = parseInt(filters?.limit) || 25;
      const offset = (page - 1) * limit;

      sql += ' LIMIT ? OFFSET ?';
      params.push(limit, offset);

      let classes = await db.allQuery(sql, params);

      // Translate gender for display; status stays a code (pending/active/completed) that the UI labels
      classes = classes.map((classItem) => ({
        ...classItem,
        gender: mapCategory(classItem.gender), // class gender uses category mapping (men/women/kids)
      }));

      return {
        classes,
        total: totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit),
      };
    } else {
      // Return array directly for backwards compatibility (e.g., AttendancePage)
      sql += ' ORDER BY c.name ASC';
      let classes = await db.allQuery(sql, params);
      // Translate gender for display; status stays a code (pending/active/completed) that the UI labels
      classes = classes.map((classItem) => ({
        ...classItem,
        gender: mapCategory(classItem.gender),
      }));
      return classes;
    }
  });

  ipcMain.handle('classes:getById', (_event, id) => {
    const sql = `
      SELECT c.*, t.name as teacher_name, ag.name as age_group_name
      FROM classes c
      LEFT JOIN teachers t ON c.teacher_id = t.id
      LEFT JOIN age_groups ag ON c.age_group_id = ag.id
      WHERE c.id = ?
    `;
    return db.getQuery(sql, [id]);
  });

  ipcMain.handle('classes:getEnrollmentData', async (_event, { classId, classAgeGroupId }) => {
    try {
      const ageGroup = await db.getQuery(
        `SELECT id, name, min_age, max_age, gender
         FROM age_groups
         WHERE id = ? AND is_active = 1`,
        [classAgeGroupId],
      );

      const enrolledSql = `
        SELECT s.id, s.name
        FROM students s
        INNER JOIN class_students cs ON s.id = cs.student_id
        WHERE cs.class_id = ? AND s.status = 'active' AND ${notDeleted('s')}
        ORDER BY s.name ASC
      `;

      const notEnrolledSql = `
        SELECT s.id, s.name, s.date_of_birth, s.gender
        FROM students s
        LEFT JOIN class_students cs ON s.id = cs.student_id AND cs.class_id = ?
        WHERE s.status = 'active' AND ${notDeleted('s')} AND cs.student_id IS NULL
        ORDER BY s.name ASC
      `;

      let [enrolledStudents, notEnrolledStudents] = await Promise.all([
        db.allQuery(enrolledSql, [classId]),
        db.allQuery(notEnrolledSql, [classId]),
      ]);

      // If age group is not set, show all students without filtering
      if (!ageGroup) {
        log(`Age group not set for class ${classId}. Showing all students without filtering.`);
        return { enrolledStudents, notEnrolledStudents, noAgeGroupWarning: true };
      }

      notEnrolledStudents = notEnrolledStudents.filter((student) => {
        const age = calculateAge(student.date_of_birth);

        if (age === null) return true;

        const ageInRange =
          age >= ageGroup.min_age && (ageGroup.max_age === null || age <= ageGroup.max_age);

        if (!ageInRange) return false;

        if (ageGroup.gender === 'any') return true;

        const studentGender =
          student.gender === 'Male'
            ? 'male_only'
            : student.gender === 'Female'
              ? 'female_only'
              : 'any';

        return ageGroup.gender === studentGender;
      });

      log(`Filtered ${notEnrolledStudents.length} students for age group: ${ageGroup.name}`);

      return { enrolledStudents, notEnrolledStudents };
    } catch (error) {
      logError('Error fetching enrollment data:', error);
      throw error;
    }
  });

  ipcMain.handle('classes:updateEnrollments', async (event, { classId, studentIds }) => {
    try {
      // The audit user is the one logged in on this window, never a value from the window.
      const userId = getUserIdForEvent(event);
      // The dialog lists the class's active, non-deleted students (classes:getEnrollmentData):
      // only their enrolments change. Inactive and deleted students stay enrolled (kept for
      // history and for when they come back), since the dialog never showed them.
      const shownEnrollments = await db.allQuery(
        `SELECT cs.student_id FROM class_students cs JOIN students s ON s.id = cs.student_id
         WHERE cs.class_id = ? AND s.status = 'active' AND ${notDeleted('s')}`,
        [classId],
      );
      const oldStudentIds = shownEnrollments.map((e) => e.student_id);
      const newStudentIds = [...new Set((studentIds || []).map(Number))];

      // Identify added and removed students
      const addedStudents = newStudentIds.filter((id) => !oldStudentIds.includes(id));
      const removedStudents = oldStudentIds.filter((id) => !newStudentIds.includes(id));
      const affectedStudents = [...new Set([...addedStudents, ...removedStudents])];

      log(`[Enrollment] ════════════════════════════════════════════════════`);
      log(`[Enrollment] Updating enrollments for class ${classId}`);
      log(`[Enrollment] Previous students: ${oldStudentIds.join(', ') || 'none'}`);
      log(`[Enrollment] New students: ${newStudentIds.join(', ') || 'none'}`);
      log(`[Enrollment] Added students: ${addedStudents.join(', ') || 'none'}`);
      log(`[Enrollment] Removed students: ${removedStudents.join(', ') || 'none'}`);
      log(`[Enrollment] Total affected: ${affectedStudents.length} student(s)`);

      await db.withTransaction(async () => {
        if (removedStudents.length > 0) {
          await db.runQuery(
            `DELETE FROM class_students WHERE class_id = ?
             AND student_id IN (${removedStudents.map(() => '?').join(', ')})`,
            [classId, ...removedStudents],
          );
        }
        if (addedStudents.length > 0) {
          const placeholders = addedStudents.map(() => '(?, ?)').join(', ');
          const params = addedStudents.flatMap((studentId) => [classId, studentId]);
          const sql = `INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES ${placeholders}`;
          await db.runQuery(sql, params);
        }
      });

      log(`[Enrollment] ✓ Database updated successfully`);

      // 🆕 NEW: Trigger charge regeneration for affected students
      for (const studentId of affectedStudents) {
        try {
          log(`[Enrollment] ▶️ Triggering charge regeneration for student ${studentId}...`);
          await chargeSync.triggerChargeRegenerationForStudent(studentId, {
            userId,
            rebillLaterMonths: true,
          });
          log(`[Enrollment] ✅ Student ${studentId} charges regenerated`);
        } catch (error) {
          logError(`[Enrollment] ❌ Failed to regenerate charges for student ${studentId}:`, error);
          // Don't fail the enrollment operation - continue
        }
      }

      log(`[Enrollment] ✅ Enrollments updated successfully`);
      log(`[Enrollment] ════════════════════════════════════════════════════`);
      return { success: true, affectedStudents };
    } catch (error) {
      logError('Error updating enrollments:', error);
      throw error;
    }
  });

  ipcMain.handle('classes:getForStudent', async (_event, { studentGender, studentAge }) => {
    try {
      const ageGroups = await db.allQuery(
        `SELECT id, name, min_age, max_age, gender
         FROM age_groups
         WHERE is_active = 1
         ORDER BY min_age ASC`,
        [],
      );

      const matchingAgeGroups = ageGroups.filter((ag) => {
        if (studentAge === null) return true;

        const ageInRange =
          studentAge >= ag.min_age && (ag.max_age === null || studentAge <= ag.max_age);

        if (!ageInRange) return false;

        if (ag.gender === 'any') return true;

        const mappedGender =
          studentGender === 'Male'
            ? 'male_only'
            : studentGender === 'Female'
              ? 'female_only'
              : 'any';

        return ag.gender === mappedGender;
      });

      if (matchingAgeGroups.length === 0) {
        log(`No matching age groups for student (gender: ${studentGender}, age: ${studentAge})`);
        return [];
      }

      const ageGroupIds = matchingAgeGroups.map((ag) => ag.id);
      const placeholders = ageGroupIds.map(() => '?').join(',');

      const sql = `
        SELECT c.id, c.name, c.class_type, c.schedule, c.status, c.gender,
               c.teacher_id, t.name as teacher_name, c.age_group_id,
               ag.name as age_group_name
        FROM classes c
        LEFT JOIN teachers t ON c.teacher_id = t.id
        LEFT JOIN age_groups ag ON c.age_group_id = ag.id
        WHERE c.age_group_id IN (${placeholders}) AND c.status != 'pending' AND ${notDeleted('c')}
        ORDER BY c.name ASC
      `;

      let classes = await db.allQuery(sql, ageGroupIds);

      classes = classes.map((classItem) => ({
        ...classItem,
        gender: mapCategory(classItem.gender),
      }));

      log(
        `Found ${classes.length} classes for student (gender: ${studentGender}, age: ${studentAge})`,
      );
      return classes;
    } catch (error) {
      logError('Error fetching classes for student:', error);
      throw error;
    }
  });
}

module.exports = { registerClassHandlers };
