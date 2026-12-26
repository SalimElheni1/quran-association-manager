const { ipcMain } = require('electron');
const db = require('../../db/db');
const { teacherValidationSchema } = require('../validationSchemas');
const { generateMatricule } = require('../services/matriculeService');
const { error: logError } = require('../logger');
const { toSqliteValues, invalidDataError } = require('../utils/handlerData');
const { mapGender } = require('../utils/translations');
const { searchCondition } = require('../utils/searchKey');
const { deletedFilter, softDeleteRow, restoreRow } = require('../softDelete');
const { getUserIdForEvent } = require('../sessionManager');

const teacherFields = [
  'matricule',
  'name',
  'national_id',
  'contact_info',
  'email',
  'address',
  'date_of_birth',
  'gender',
  'educational_level',
  'specialization',
  'years_of_experience',
  'availability',
  'notes',
];

function registerTeacherHandlers() {
  ipcMain.handle('teachers:add', async (_event, teacherData) => {
    try {
      const matricule = await generateMatricule('teacher');
      const dataWithMatricule = { ...teacherData, matricule };

      const validatedData = await teacherValidationSchema.validateAsync(dataWithMatricule, {
        abortEarly: false,
        stripUnknown: false,
      });

      toSqliteValues(validatedData);

      const fieldsToInsert = teacherFields.filter((field) => validatedData[field] !== undefined);
      if (fieldsToInsert.length === 0) throw new Error('No valid fields to insert.');
      const placeholders = fieldsToInsert.map(() => '?').join(', ');
      const params = fieldsToInsert.map((field) => validatedData[field] ?? null);
      const sql = `INSERT INTO teachers (${fieldsToInsert.join(', ')}) VALUES (${placeholders})`;
      return await db.runQuery(sql, params);
    } catch (error) {
      if (error.isJoi) throw invalidDataError(error);
      logError('Error in teachers:add handler:', error);
      throw new Error('حدث خطأ غير متوقع في الخادم.');
    }
  });

  ipcMain.handle('teachers:update', async (_event, id, teacherData) => {
    try {
      const validatedData = await teacherValidationSchema.validateAsync(teacherData, {
        abortEarly: false,
        stripUnknown: false,
      });

      toSqliteValues(validatedData);

      const fieldsToUpdate = teacherFields.filter(
        (field) => field !== 'matricule' && validatedData[field] !== undefined,
      );
      const setClauses = fieldsToUpdate.map((field) => `${field} = ?`).join(', ');
      const params = [...fieldsToUpdate.map((field) => validatedData[field] ?? null), id];
      const sql = `UPDATE teachers SET ${setClauses} WHERE id = ?`;
      return await db.runQuery(sql, params);
    } catch (error) {
      if (error.isJoi) throw invalidDataError(error);
      logError('Error in teachers:update handler:', error);
      throw new Error('حدث خطأ غير متوقع في الخادم.');
    }
  });

  // Soft delete: the teacher stays on the classes they taught.
  ipcMain.handle('teachers:delete', async (event, id) => {
    try {
      if (!id || typeof id !== 'number') throw new Error('معرف المعلم صالح مطلوب للحذف.');
      const { changes } = await softDeleteRow('teachers', id, getUserIdForEvent(event));
      return { changes };
    } catch (error) {
      logError(`Error deleting teacher ${id}:`, error);
      throw new Error('فشل حذف المعلم.');
    }
  });

  ipcMain.handle('teachers:restore', async (_event, id) => {
    try {
      if (!id || typeof id !== 'number') throw new Error('معرف المعلم صالح مطلوب للاستعادة.');
      return await restoreRow('teachers', id);
    } catch (error) {
      logError(`Error restoring teacher ${id}:`, error);
      throw new Error('فشل استعادة المعلم.');
    }
  });

  ipcMain.handle('teachers:get', async (_event, filters) => {
    try {
      let sql = `SELECT id, matricule, name, contact_info, specialization, gender, deleted_at FROM teachers WHERE ${deletedFilter(filters)}`;
      const params = [];
      if (filters?.searchTerm) {
        const search = searchCondition(['name', 'matricule'], filters.searchTerm);
        sql += ` AND ${search.sql}`;
        params.push(...search.params);
      }
      if (filters?.genderFilter && filters.genderFilter !== 'all') {
        sql += ' AND gender = ? AND gender IS NOT NULL';
        params.push(filters.genderFilter);
      }
      if (filters?.specializationFilter) {
        const search = searchCondition(['specialization'], filters.specializationFilter);
        sql += ` AND ${search.sql}`;
        params.push(...search.params);
      }

      // First, get the total count without pagination
      let countSql = `SELECT COUNT(*) as total FROM (${sql}) as filtered_teachers`;
      const countResult = await db.getQuery(countSql, params);
      const totalCount = countResult?.total || 0;

      sql += ' ORDER BY name ASC';

      // Apply pagination
      const page = parseInt(filters?.page) || 1;
      const limit = parseInt(filters?.limit) || 25;
      const offset = (page - 1) * limit;

      sql += ' LIMIT ? OFFSET ?';
      params.push(limit, offset);

      let teachers = await db.allQuery(sql, params);

      // Apply translations to gender
      teachers = teachers.map((teacher) => ({
        ...teacher,
        gender: mapGender(teacher.gender),
      }));

      return {
        teachers,
        total: totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit),
      };
    } catch (error) {
      logError('Error in teachers:get handler:', error);
      throw new Error('فشل في جلب بيانات المعلمين.');
    }
  });

  ipcMain.handle('teachers:getById', async (_event, id) => {
    try {
      return await db.getQuery('SELECT * FROM teachers WHERE id = ?', [id]);
    } catch (error) {
      logError(`Error fetching teacher by id ${id}:`, error);
      throw new Error('فشل في جلب بيانات المعلم.');
    }
  });
}

module.exports = { registerTeacherHandlers };
