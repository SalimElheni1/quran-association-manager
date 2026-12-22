/**
 * @fileoverview Reads and runs the SQL script of a backup: which statements are allowed, and older layouts.
 */

const { log, error: logError, warn: logWarn } = require('../logger');
const { getDb, allQuery } = require('../../db/db');
const { BackupFileError } = require('./backupFileError');

// The only statements a backup may run: rows going into a table this database already has
// (the schema comes from the app, never from the file). Leading comment lines are allowed.
const BACKUP_ROW_STATEMENT =
  /^(?:--[^\n]*\n\s*)*(?:REPLACE|INSERT(?:\s+OR\s+(?:REPLACE|IGNORE))?)\s+INTO\s+["']?([A-Za-z_]\w*)["']?\s*\(/i;

// Tables a backup never writes into: the migration log decides which migrations still run.
const NON_RESTORABLE_TABLES = new Set(['migrations']);

async function executeSqlScriptSafely(sqlScript) {
  // Get current database tables and their columns
  const tables = await allQuery(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
  );
  const existingTables = new Set(
    tables.map((t) => t.name).filter((name) => !NON_RESTORABLE_TABLES.has(name)),
  );

  // Get column info for each table
  const tableColumns = {};
  for (const table of tables) {
    const columns = await allQuery(`PRAGMA table_info("${table.name}")`);
    tableColumns[table.name] = new Set(columns.map((c) => c.name));
  }

  // Split SQL script into individual statements, respecting string literals,
  // quoted identifiers and comments (semicolons inside strings/comments must
  // not break statements)
  const statements = splitSqlList(sqlScript, ';');

  const validStatements = [];
  const skippedTables = new Set();
  const fixedStatements = [];
  let skippedStatements = 0;
  // What the backup brings, for the fix-ups after the import.
  const tablesWithRows = new Set();
  const legacyUserRoles = [];

  for (const statement of statements) {
    // Anything that is not a row insert (CREATE, DROP, ATTACH, PRAGMA, triggers...) is skipped:
    // a backup file must not be able to change the schema or reach outside the database.
    const match = statement.match(BACKUP_ROW_STATEMENT);
    // Only "(columns) VALUES (...)" rows are restored, not INSERT ... SELECT, which could copy
    // data around the database.
    const columnsMatch = match && statement.match(/\(([^)]+)\)\s*VALUES/i);
    if (!columnsMatch) {
      skippedStatements++;
      continue;
    }
    const tableName = match[1];
    if (!existingTables.has(tableName)) {
      skippedTables.add(tableName);
      continue;
    }

    const columns = splitSqlList(columnsMatch[1], ',').map((col) =>
      col.trim().replace(/^"|"$/g, ''),
    );
    const currentColumns = tableColumns[tableName];
    tablesWithRows.add(tableName);
    if (tableName === 'users' && !currentColumns.has('role')) {
      legacyUserRoles.push(...readLegacyUserRoles(statement, columns));
    }

    // Check if all columns exist
    const invalidColumns = columns.filter((col) => !currentColumns.has(col));

    if (invalidColumns.length > 0) {
      // Fix the statement by removing invalid columns
      const fixed = fixStatementColumns(statement, columns, invalidColumns);
      if (fixed) {
        validStatements.push(fixed);
        fixedStatements.push(`${tableName}: removed columns [${invalidColumns.join(', ')}]`);
      }
      continue;
    }

    validStatements.push(statement);
  }

  if (skippedStatements > 0) {
    log(`Skipped ${skippedStatements} backup statement(s) that do not insert rows.`);
  }
  if (skippedTables.size > 0) {
    logWarn(`Skipped data for non-existent tables: ${Array.from(skippedTables).join(', ')}`);
  }
  if (fixedStatements.length > 0) {
    log(`Fixed column mismatches: ${fixedStatements.join('; ')}`);
  }

  // One statement at a time: prepare() refuses text that holds a second statement. The split
  // above does not read SQL exactly as SQLite does (block comments, [bracketed] names), so a
  // crafted file could otherwise hide a CREATE TRIGGER or a DROP behind a row.
  const database = getDb();
  for (const statement of validStatements) {
    let prepared;
    try {
      prepared = database.prepare(statement);
    } catch (error) {
      // "The supplied SQL string contains more than one statement" (a RangeError; compared by
      // name, the native module's errors come from another realm).
      if (error && error.name === 'RangeError') throw new BackupFileError(INVALID_BACKUP_MESSAGE);
      throw error;
    }
    prepared.run();
  }
  return { tablesWithRows, legacyUserRoles };
}

// Splits a SQL fragment on a delimiter, ignoring delimiters that appear inside
// single-quoted strings ('', '' escaped), double-quoted identifiers ("" escaped)
// or -- line comments.
function splitSqlList(text, delimiter) {
  const parts = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inComment = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inComment) {
      current += char;
      if (char === '\n') inComment = false;
      continue;
    }
    if (inSingle) {
      current += char;
      if (char === "'") {
        if (text[i + 1] === "'") {
          current += text[i + 1];
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      current += char;
      if (char === '"') {
        if (text[i + 1] === '"') {
          current += text[i + 1];
          i++;
        } else {
          inDouble = false;
        }
      }
      continue;
    }
    if (char === '-' && text[i + 1] === '-') {
      inComment = true;
      current += char;
      continue;
    }
    if (char === "'") {
      inSingle = true;
      current += char;
      continue;
    }
    if (char === '"') {
      inDouble = true;
      current += char;
      continue;
    }
    if (char === delimiter) {
      const part = current.trim();
      if (part.length > 0) parts.push(part);
      current = '';
      continue;
    }
    current += char;
  }

  const lastPart = current.trim();
  if (lastPart.length > 0) parts.push(lastPart);

  return parts;
}

// Parses the VALUES section of an INSERT/REPLACE statement into an array of
// rows, each row being an array of raw value tokens. Handles multi-row inserts
// (VALUES (...), (...)), parentheses and commas inside string literals, and
// escaped quotes ('').
function parseValuesRows(valuesSection) {
  const rows = [];
  let currentRow = [];
  let currentValue = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < valuesSection.length; i++) {
    const char = valuesSection[i];
    if (inSingle) {
      currentValue += char;
      if (char === "'") {
        if (valuesSection[i + 1] === "'") {
          currentValue += valuesSection[i + 1];
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      currentValue += char;
      if (char === '"') {
        if (valuesSection[i + 1] === '"') {
          currentValue += valuesSection[i + 1];
          i++;
        } else {
          inDouble = false;
        }
      }
      continue;
    }
    if (char === '-' && valuesSection[i + 1] === '-') {
      while (i < valuesSection.length && valuesSection[i] !== '\n') i++;
      continue;
    }
    if (char === "'") {
      inSingle = true;
      currentValue += char;
      continue;
    }
    if (char === '"') {
      inDouble = true;
      currentValue += char;
      continue;
    }
    if (char === '(') {
      if (depth === 0) {
        depth = 1;
      } else {
        depth++;
        currentValue += char;
      }
      continue;
    }
    if (char === ')') {
      if (depth === 1) {
        depth = 0;
        currentRow.push(currentValue.trim());
        currentValue = '';
      } else if (depth > 1) {
        depth--;
        currentValue += char;
      }
      continue;
    }
    if (char === ',' && depth === 1) {
      currentRow.push(currentValue.trim());
      currentValue = '';
      continue;
    }
    if (char === ',' && depth === 0) {
      if (currentRow.length > 0) {
        rows.push(currentRow);
        currentRow = [];
      }
      continue;
    }
    currentValue += char;
  }

  if (currentRow.length > 0) rows.push(currentRow);

  return rows;
}

// The one role per user that backups made before user_roles existed carried in users.role, and
// the role each one is today.
const LEGACY_USER_ROLES = {
  Superadmin: 'Superadmin',
  Admin: 'Administrator',
  Manager: 'Administrator',
  Administrator: 'Administrator',
  FinanceManager: 'FinanceManager',
  SessionSupervisor: 'SessionSupervisor',
};

/** A SQL literal from a VALUES list as a JS value ('it''s' -> it's, NULL -> null). */
function sqlLiteralValue(token) {
  const text = String(token).trim();
  if (/^NULL$/i.test(text)) return null;
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  return text;
}

/**
 * The legacy users.role value of each row of a users insert, by user id.
 * @returns {Array<{id: number, role: string}>}
 */
function readLegacyUserRoles(statement, columns) {
  const idIndex = columns.indexOf('id');
  const roleIndex = columns.indexOf('role');
  if (idIndex === -1 || roleIndex === -1) return [];
  const valuesIndex = statement.search(/\bVALUES\b/i);
  if (valuesIndex === -1) return [];
  return parseValuesRows(statement.slice(valuesIndex + 6))
    .map((values) => ({
      id: Number(sqlLiteralValue(values[idIndex])),
      role: sqlLiteralValue(values[roleIndex]),
    }))
    .filter((row) => Number.isInteger(row.id) && row.role);
}

function fixStatementColumns(statement, columns, invalidColumns) {
  try {
    // Strip leading comment lines before matching the command
    const cleanStatement = statement.replace(/^(--[^\n]*\n\s*)+/, '');
    const command = cleanStatement.match(
      /^(INSERT\s+OR\s+(?:IGNORE|REPLACE)|REPLACE|INSERT)/i,
    )?.[0];
    const tableMatch = cleanStatement.match(
      /(?:REPLACE|INSERT)\s+(?:OR\s+(?:IGNORE|REPLACE)\s+)?INTO\s+["']?([^\s"'(\s]+)["']?/i,
    );
    if (!command || !tableMatch) return null;
    const tableName = tableMatch[1];

    const validIndices = [];
    const validColumns = [];
    columns.forEach((col, idx) => {
      if (!invalidColumns.includes(col)) {
        validIndices.push(idx);
        validColumns.push(`"${col}"`);
      }
    });

    const valuesIndex = cleanStatement.search(/\bVALUES\b/i);
    if (valuesIndex === -1) return null;
    const valuesSection = cleanStatement.slice(valuesIndex + 6);

    const rows = parseValuesRows(valuesSection);
    if (rows.length === 0) return null;

    const fixedRows = rows.map((values) => {
      const validValues = validIndices.map((idx) => (idx < values.length ? values[idx] : 'NULL'));
      return `(${validValues.join(', ')})`;
    });

    return `${command} INTO "${tableName}" (${validColumns.join(', ')}) VALUES ${fixedRows.join(', ')}`;
  } catch (error) {
    logError('Failed to fix statement:', error);
    return null;
  }
}

const INVALID_BACKUP_MESSAGE = 'ملف النسخ الاحتياطي غير صالح أو تالف.';

module.exports = {
  executeSqlScriptSafely,
  splitSqlList,
  parseValuesRows,
  LEGACY_USER_ROLES,
  fixStatementColumns,
  INVALID_BACKUP_MESSAGE,
};
