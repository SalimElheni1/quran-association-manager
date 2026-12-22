/**
 * @fileoverview Imports one row of the sheet «المستخدمون».
 */

const { error: logError } = require('../logger');
const { withTransaction, runQuery, getQuery } = require('../../db/db');
const crypto = require('crypto');
const { generateMatricule } = require('../services/matriculeService');
const { getCellValueByHeader } = require('./cells');

// The roles a users sheet may give.
const IMPORTABLE_ROLES = ['Superadmin', 'Administrator', 'FinanceManager', 'SessionSupervisor'];

/** A random 10-character password for an imported account (shown once to the importer). */
function generateImportPassword() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(10), (byte) => alphabet[byte % alphabet.length]).join('');
}

async function processUserRow(row, headerRow) {
  try {
    const matricule = getCellValueByHeader(headerRow, row, 'الرقم التعريفي');

    // Get the role from the template (might be in English)
    const roleValue = getCellValueByHeader(headerRow, row, 'الدور');
    // Map common role names to database format if needed
    const roleMappings = {
      Superadmin: 'Superadmin',
      Administrator: 'Administrator',
      FinanceManager: 'FinanceManager',
      SessionSupervisor: 'SessionSupervisor',
      Manager: 'Administrator', // Fallback mapping for template
      مدير: 'Administrator',
      محاسب: 'FinanceManager',
    };

    const mappedRole = Object.hasOwn(roleMappings, roleValue) ? roleMappings[roleValue] : roleValue;

    const data = {
      username: getCellValueByHeader(headerRow, row, 'اسم المستخدم'),
      first_name: getCellValueByHeader(headerRow, row, 'الاسم الأول'),
      last_name: getCellValueByHeader(headerRow, row, 'اللقب'),
      employment_type: getCellValueByHeader(headerRow, row, 'نوع التوظيف'),
      date_of_birth: getCellValueByHeader(headerRow, row, 'تاريخ الميلاد'),
      national_id: getCellValueByHeader(headerRow, row, 'رقم الهوية'),
      email: getCellValueByHeader(headerRow, row, 'البريد الإلكتروني'),
      phone_number: getCellValueByHeader(headerRow, row, 'رقم الهاتف'),
      occupation: getCellValueByHeader(headerRow, row, 'المهنة'),
      civil_status: getCellValueByHeader(headerRow, row, 'الحالة الاجتماعية'),
      start_date: getCellValueByHeader(headerRow, row, 'تاريخ البدء'),
      end_date: getCellValueByHeader(headerRow, row, 'تاريخ الانتهاء'),
      status: getCellValueByHeader(headerRow, row, 'الحالة'),
      notes: getCellValueByHeader(headerRow, row, 'ملاحظات'),
    };

    if (
      !data.username ||
      !data.first_name ||
      !data.last_name ||
      !mappedRole ||
      !data.employment_type
    ) {
      return {
        success: false,
        message: 'اسم المستخدم، الاسم الأول، اللقب، الدور، ونوع التوظيف هي حقول مطلوبة.',
      };
    }

    if (!IMPORTABLE_ROLES.includes(mappedRole)) {
      return { success: false, message: `الدور "${roleValue}" غير معروف.` };
    }

    if (matricule) {
      // Update existing record - need to handle user roles
      const existingUser = await getQuery('SELECT id FROM users WHERE matricule = ?', [matricule]);
      if (!existingUser) {
        return { success: false, message: `المستخدم بالرقم التعريفي "${matricule}" غير موجود.` };
      }

      // Same rule as users:update: the last active Superadmin keeps the role and stays active.
      const {
        isLastActiveSuperadmin,
        LAST_SUPERADMIN_MESSAGE,
      } = require('../services/superadminRule');
      const losesSuperadmin =
        mappedRole !== 'Superadmin' || (data.status && data.status !== 'active');
      if (losesSuperadmin && (await isLastActiveSuperadmin(existingUser.id))) {
        return { success: false, message: LAST_SUPERADMIN_MESSAGE };
      }

      return await withTransaction(async () => {
        // Update basic user data
        const fields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);
        if (fields.length > 0) {
          const setClauses = fields.map((field) => `${field} = ?`).join(', ');
          const values = [...fields.map((k) => data[k]), matricule];
          await runQuery(`UPDATE users SET ${setClauses} WHERE matricule = ?`, values);
        }

        // Update roles - remove existing and add new
        await runQuery('DELETE FROM user_roles WHERE user_id = ?', [existingUser.id]);

        // Get role ID and assign
        const roleRecord = await getQuery('SELECT id FROM roles WHERE name = ?', [mappedRole]);
        if (roleRecord) {
          await runQuery('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [
            existingUser.id,
            roleRecord.id,
          ]);
        }

        return { success: true };
      });
    }

    // Insert new record
    const existingUser = await getQuery('SELECT id FROM users WHERE username = ?', [data.username]);
    if (existingUser) {
      return { success: false, message: `المستخدم "${data.username}" موجود بالفعل.` };
    }

    const password = generateImportPassword();
    const newMatricule = await generateMatricule('user');

    return await withTransaction(async () => {
      // Insert main user record
      const allFields = Object.keys(data).filter((k) => data[k] !== null && data[k] !== undefined);
      const userFields = [...allFields, 'matricule', 'password'];
      const placeholders = userFields.map(() => '?').join(', ');
      const values = [
        ...allFields.map((k) => data[k]),
        newMatricule,
        require('bcryptjs').hashSync(password, 10),
      ];

      const result = await runQuery(
        `INSERT INTO users (${userFields.join(', ')}) VALUES (${placeholders})`,
        values,
      );

      // Assign role
      const roleRecord = await getQuery('SELECT id FROM roles WHERE name = ?', [mappedRole]);
      if (!roleRecord) {
        throw new Error(`Role "${mappedRole}" not found.`);
      }
      await runQuery('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [
        result.id,
        roleRecord.id,
      ]);

      return { success: true, newUser: { username: data.username, password } };
    });
  } catch (error) {
    logError('Error processing user row:', error);
    return { success: false, message: `حدث خطأ غير متوقع: ${error.message}` };
  }
}

module.exports = {
  processUserRow,
};
