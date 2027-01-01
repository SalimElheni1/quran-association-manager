const { randomUUID } = require('crypto');
const { ipcMain } = require('electron');
const Joi = require('joi');
const db = require('../../db/db');
const { log, error: logError } = require('../logger');
const chargeSync = require('../services/fees/chargeSync');
const { invalidDataError } = require('../utils/handlerData');
const { arabicReason } = require('../utils/arabicMessages');
const { mapGender } = require('../utils/translations');

const ageGroupSchema = Joi.object({
  name: Joi.string().required().min(1).max(100),
  description: Joi.string().allow('').max(500),
  min_age: Joi.number().integer().min(0).max(100).required(),
  max_age: Joi.number()
    .integer()
    .allow(null)
    .when('min_age', {
      is: Joi.number().required(),
      then: Joi.number().integer().min(Joi.ref('min_age')).max(100).messages({
        'number.min': 'العمر الأقصى يجب ألا يقل عن العمر الأدنى.',
      }),
    }),
  gender: Joi.string().valid('male_only', 'female_only', 'any').required(),
  // How the classes of this age group are paid: by the month, or once for the school year.
  payment_frequency: Joi.string().valid('MONTHLY', 'ANNUAL').default('MONTHLY'),
  // The registration fee and the monthly fee of this age group; null uses the branch amounts from
  // the fee settings.
  annual_fee: Joi.number().min(0).allow(null).default(null),
  monthly_fee: Joi.number().min(0).allow(null).default(null),
  // What its classes cost for a school year when they are paid yearly, on top of the registration
  // fee; null when nothing is asked for them.
  class_year_fee: Joi.number().min(0).allow(null).default(null),
  is_active: Joi.boolean().default(true),
});

// The age group gender a student's gender belongs to: the stored values (students.gender), and
// the short and Arabic forms older data can hold.
const AGE_GROUP_GENDERS = {
  Male: 'male_only',
  Female: 'female_only',
  M: 'male_only',
  F: 'female_only',
  male: 'male_only',
  female: 'female_only',
  ذكر: 'male_only',
  أنثى: 'female_only',
};

/** Why an age group could not be read or saved, in Arabic. */
const failureMessage = (error) => arabicReason(error.isJoi ? invalidDataError(error) : error);

function registerAgeGroupHandlers() {
  ipcMain.handle('ageGroups:get', async () => {
    try {
      const results = await db.allQuery(
        'SELECT * FROM age_groups WHERE is_active = 1 ORDER BY min_age ASC',
      );
      return { success: true, ageGroups: results };
    } catch (error) {
      logError('Error in ageGroups:get IPC handler:', error);
      return { success: false, message: failureMessage(error) };
    }
  });

  ipcMain.handle('ageGroups:create', async (_event, ageGroupData) => {
    try {
      log('[DEBUG] ageGroups:create - Input data:', JSON.stringify(ageGroupData));

      let validatedData;
      try {
        validatedData = await ageGroupSchema.validateAsync(ageGroupData);
        log('[DEBUG] ageGroups:create - Validated data:', JSON.stringify(validatedData));
      } catch (validationError) {
        log('[DEBUG] ageGroups:create - Validation error:', validationError.message);
        throw validationError;
      }

      const uuid = randomUUID();
      log('[DEBUG] ageGroups:create - Generated UUID:', uuid);

      let result;
      try {
        result = await db.runQuery(
          `INSERT INTO age_groups (uuid, name, description, min_age, max_age, gender, payment_frequency, annual_fee, monthly_fee, class_year_fee, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            uuid,
            validatedData.name,
            validatedData.description || '',
            validatedData.min_age,
            validatedData.max_age || null,
            validatedData.gender,
            validatedData.payment_frequency,
            validatedData.annual_fee,
            validatedData.monthly_fee,
            validatedData.class_year_fee,
            validatedData.is_active ? 1 : 0,
          ],
        );
        log('[DEBUG] ageGroups:create - Insert result:', JSON.stringify(result));
      } catch (dbError) {
        log('[DEBUG] ageGroups:create - Database error:', dbError.message);
        throw dbError;
      }

      if (result.id) {
        log('[DEBUG] ageGroups:create - Success! ID:', result.id);
        return { success: true, message: 'تم إنشاء الفئة العمرية بنجاح.', ageGroupId: result.id };
      } else {
        throw new Error('تعذر إنشاء الفئة العمرية.');
      }
    } catch (error) {
      logError('Error in ageGroups:create IPC handler:', error);
      log('[DEBUG] ageGroups:create - Error details:', error.message, error.stack);
      return { success: false, message: failureMessage(error) };
    }
  });

  ipcMain.handle('ageGroups:update', async (_event, id, ageGroupData) => {
    try {
      const validatedData = await ageGroupSchema.validateAsync(ageGroupData);
      const previous = await db.getQuery(
        `SELECT payment_frequency, annual_fee, monthly_fee, class_year_fee
         FROM age_groups WHERE id = ?`,
        [id],
      );

      await db.runQuery(
        `UPDATE age_groups SET
         name = ?, description = ?, min_age = ?, max_age = ?,
         gender = ?, payment_frequency = ?, annual_fee = ?, monthly_fee = ?, class_year_fee = ?,
         is_active = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          validatedData.name,
          validatedData.description || '',
          validatedData.min_age,
          validatedData.max_age || null,
          validatedData.gender,
          validatedData.payment_frequency,
          validatedData.annual_fee,
          validatedData.monthly_fee,
          validatedData.class_year_fee,
          validatedData.is_active ? 1 : 0,
          id,
        ],
      );

      // What the group's students pay changed. New fees apply to what is billed next: the
      // registration fee, the class's year and the current month keep what they were billed, and
      // months billed in advance are billed again. A change of how the group pays (monthly or
      // yearly) bills them all again.
      if (
        previous &&
        (previous.payment_frequency !== validatedData.payment_frequency ||
          previous.annual_fee !== validatedData.annual_fee ||
          previous.monthly_fee !== validatedData.monthly_fee ||
          previous.class_year_fee !== validatedData.class_year_fee)
      ) {
        const paysDifferently = previous.payment_frequency !== validatedData.payment_frequency;
        await chargeSync.triggerChargeRegenerationForAgeGroup(id, {
          repriceBilledCharges: paysDifferently,
          rebillLaterMonths: true,
        });
      }

      return { success: true, message: 'تم تحديث الفئة العمرية بنجاح.' };
    } catch (error) {
      logError('Error in ageGroups:update IPC handler:', error);
      return { success: false, message: failureMessage(error) };
    }
  });

  ipcMain.handle('ageGroups:delete', async (_event, id) => {
    try {
      // A class keeps its age group id; with the group inactive its enrolment dialog would stop
      // filtering students by age and gender without saying so. Refuse while classes use it.
      const inUse = await db.getQuery(
        'SELECT COUNT(*) AS count FROM classes WHERE age_group_id = ? AND deleted_at IS NULL',
        [id],
      );
      if (inUse && inUse.count > 0) {
        return {
          success: false,
          message: `لا يمكن إلغاء تفعيل هذه الفئة العمرية لأن ${inUse.count} من الفصول تستعملها. غيّر الفئة العمرية لهذه الفصول أولاً.`,
        };
      }
      await db.runQuery('UPDATE age_groups SET is_active = 0 WHERE id = ?', [id]);
      return { success: true, message: 'تم إلغاء تفعيل الفئة العمرية بنجاح.' };
    } catch (error) {
      logError('Error in ageGroups:delete IPC handler:', error);
      return { success: false, message: failureMessage(error) };
    }
  });

  ipcMain.handle('ageGroups:matchStudent', async (_event, studentAge, studentGender) => {
    try {
      if (studentAge === null || studentAge === undefined) {
        return { success: false, message: 'عمر الطالب غير محدد' };
      }

      let sql = `
        SELECT id, uuid, name, description, min_age, max_age, gender
        FROM age_groups
        WHERE is_active = 1
        AND min_age <= ?
        AND (max_age IS NULL OR max_age >= ?)
        AND (gender = 'any' OR gender = ?)
        ORDER BY min_age ASC
      `;

      const mappedGender = AGE_GROUP_GENDERS[studentGender] || 'any';

      const results = await db.allQuery(sql, [studentAge, studentAge, mappedGender]);
      return { success: true, ageGroups: results || [] };
    } catch (error) {
      logError('Error in ageGroups:matchStudent IPC handler:', error);
      return { success: false, message: failureMessage(error) };
    }
  });

  ipcMain.handle(
    'ageGroups:validateStudentForClass',
    async (_event, studentAge, studentGender, classAgeGroupId) => {
      try {
        if (!classAgeGroupId) {
          return { success: false, message: 'معرف فئة الفصل غير محدد' };
        }

        if (studentAge === null || studentAge === undefined) {
          return { success: true, isValid: true, warning: 'عمر الطالب غير محدد، يرجى تحديثه' };
        }

        const ageGroup = await db.getQuery(
          `SELECT id, name, min_age, max_age, gender
         FROM age_groups
         WHERE id = ? AND is_active = 1`,
          [classAgeGroupId],
        );

        if (!ageGroup) {
          return { success: false, message: 'فئة الفصل غير موجودة' };
        }

        const ageInRange =
          studentAge >= ageGroup.min_age &&
          (ageGroup.max_age === null || studentAge <= ageGroup.max_age);

        if (!ageInRange) {
          return {
            success: true,
            isValid: false,
            message: `عمر الطالب (${studentAge}) خارج نطاق فئة الفصل (${ageGroup.min_age}-${ageGroup.max_age || '+'})`,
          };
        }

        const mappedGender = AGE_GROUP_GENDERS[studentGender] || 'any';

        const genderCompatible = ageGroup.gender === 'any' || ageGroup.gender === mappedGender;

        if (!genderCompatible) {
          return {
            success: true,
            isValid: false,
            message: `جنس الطالب (${mapGender(studentGender)}) غير متوافق مع فئة الفصل`,
          };
        }

        return { success: true, isValid: true, ageGroup };
      } catch (error) {
        logError('Error in ageGroups:validateStudentForClass IPC handler:', error);
        return { success: false, message: failureMessage(error) };
      }
    },
  );
}

module.exports = { registerAgeGroupHandlers };
