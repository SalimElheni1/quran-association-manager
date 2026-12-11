const { getQuery } = require('../../db/db');
const { error: logError } = require('../logger');

/**
 * Generates a new, unique matricule for a given entity type.
 * @param {('student'|'teacher'|'user'|'inventory'|'group')} entityType The type of entity.
 * @returns {Promise<string>} A promise that resolves to the new matricule (e.g., 'S-000001').
 */
async function generateMatricule(entityType) {
  let prefix = '';
  let tableName = '';

  switch (entityType) {
    case 'student':
      prefix = 'S-';
      tableName = 'students';
      break;
    case 'teacher':
      prefix = 'T-';
      tableName = 'teachers';
      break;
    case 'user':
      prefix = 'U-';
      tableName = 'users';
      break;
    case 'inventory':
      prefix = 'INV-';
      tableName = 'inventory_items';
      break;
    case 'group':
      prefix = 'G-';
      tableName = 'groups';
      break;
    default:
      throw new Error(`Invalid entity type for matricule generation: ${entityType}`);
  }

  // This query extracts the numeric part of the matricule, casts it to an integer,
  // finds the maximum value, and handles the case where no matricules exist yet (returning 0).
  const substrIndex = prefix.length + 1;
  const sql = `SELECT COALESCE(MAX(CAST(SUBSTR(matricule, ${substrIndex}) AS INTEGER)), 0) as max_id FROM ${tableName} WHERE matricule LIKE ?`;
  const params = [`${prefix}%`];

  try {
    const result = await getQuery(sql, params);
    const nextId = (result.max_id || 0) + 1;

    // Pad with leading zeros to 4 digits to ensure consistent length (e.g., 0001, 0010, 0100)
    const paddedId = nextId.toString().padStart(4, '0');

    return `${prefix}${paddedId}`;
  } catch (error) {
    logError(`Failed to generate matricule for ${entityType}:`, error);
    throw new Error('فشل في إنشاء الرقم التعريفي.');
  }
}

/**
 * The year a transaction is numbered in: that of its stored day ('YYYY-MM-DD'). A Date counts by
 * its UTC day, as the handlers store it.
 * @param {string|Date} transactionDate
 * @returns {string}
 */
function transactionYear(transactionDate) {
  if (transactionDate instanceof Date && !isNaN(transactionDate)) {
    return String(transactionDate.getUTCFullYear());
  }
  const match = /^(\d{4})-\d{2}-\d{2}/.exec(String(transactionDate ?? '').trim());
  if (!match) throw new Error('التاريخ غير صالح');
  return match[1];
}

/**
 * The next number of a transaction: I-YYYY-NNN for an income, E-YYYY-NNN for an expense. It
 * follows the highest number the year's series already has, compared as numbers, whatever the
 * type of the row holding it now (an income corrected into an expense keeps its I- number) and
 * whatever order the rows were written in. Voided rows keep their number, so it is not reused.
 * Call it inside the transaction that inserts the row.
 * @param {('INCOME'|'EXPENSE')} type
 * @param {string|Date} transactionDate - the stored day, 'YYYY-MM-DD'
 * @returns {Promise<string>}
 */
async function generateTransactionMatricule(type, transactionDate) {
  const prefix = `${type === 'INCOME' ? 'I' : 'E'}-${transactionYear(transactionDate)}-`;
  const result = await getQuery(
    `SELECT COALESCE(MAX(CAST(SUBSTR(matricule, ?) AS INTEGER)), 0) AS last_number
     FROM transactions WHERE matricule LIKE ?`,
    [prefix.length + 1, `${prefix}%`],
  );
  const next = (result?.last_number || 0) + 1;
  return `${prefix}${String(next).padStart(3, '0')}`;
}

module.exports = {
  generateMatricule,
  generateTransactionMatricule,
};
