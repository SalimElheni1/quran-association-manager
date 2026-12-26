/**
 * @fileoverview Reads the cells of an import sheet, whatever the column order, and the words it accepts.
 */

const { warn: logWarn } = require('../logger');
const { cellValue, importDay, importAmount } = require('../utils/importValues');
const { searchKey } = require('../utils/searchKey');

const getColumnIndex = (headerRow, headerText) => {
  let index = -1;
  headerRow.eachCell((cell, colNumber) => {
    if (cell.value && cell.value === headerText) {
      index = colNumber;
    }
  });
  return index;
};

// Safe helper to get a cell value from a data row by header text.
// Returns null when the header is not found instead of calling row.getCell(-1).
const getCellValueByHeader = (headerRow, dataRow, headerText) => {
  const idx = getColumnIndex(headerRow, headerText);
  if (!idx || idx < 1) return null;
  try {
    const cell = dataRow.getCell(idx);
    if (!cell) return null;
    // What Excel shows: the text of a hyperlink or of rich text, the result of a formula.
    return cellValue(cell.value);
  } catch (e) {
    // Defensive: if ExcelJS throws for any reason, return null so import can continue gracefully
    logWarn(`Failed to read cell for header "${headerText}": ${e.message}`);
    return null;
  }
};

// Normalize sheet names for tolerant matching (remove Arabic diacritics, normalize chars, trim)
const normalizeSheetName = (s) => {
  if (!s || typeof s !== 'string') return s;
  // NFKC normalization, remove common Arabic diacritics/tashkeel, collapse spaces
  const withoutDiacritics = s
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0610-\u061A\u06D6-\u06ED]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    // map Arabic alef/yaa/taa variants that commonly differ in input files
    .replaceAll('ى', 'ي')
    .replace(/أ|إ|آ/g, 'ا');
  return withoutDiacritics;
};

const findWorksheetTolerant = (workbook, sheetName) => {
  if (!workbook || !sheetName) return null;
  // exact first
  let ws = workbook.getWorksheet(sheetName);
  if (ws) return ws;

  const target = normalizeSheetName(sheetName);
  for (const candidate of workbook.worksheets) {
    if (normalizeSheetName(candidate.name) === target) return candidate;
  }

  // common Arabic plural/singular fallback (quick heuristic)
  if (sheetName === 'المعلمون' || sheetName === 'المعلمين') {
    ws = workbook.getWorksheet(sheetName === 'المعلمون' ? 'المعلمين' : 'المعلمون');
    if (ws) return ws;
  }

  return null;
};

// «الخزينة»: the account the income and expense forms book to.
const CASH_ACCOUNT_ID = 1;

const isBlank = (value) => value === null || value === undefined || String(value).trim() === '';

// The words of the columns whose values are codes in the database, with the code of each: first
// the word the forms show, then the others people and the app's exports write.
const GENDERS = { ذكر: 'Male', أنثى: 'Female' };
const STATUSES = { نشط: 'active', 'غير نشط': 'inactive' };
const CIVIL_STATUSES = {
  'أعزب/عزباء': 'Single',
  أعزب: 'Single',
  عزباء: 'Single',
  'متزوج/متزوجة': 'Married',
  متزوج: 'Married',
  متزوجة: 'Married',
  'مطلق/مطلقة': 'Divorced',
  مطلق: 'Divorced',
  مطلقة: 'Divorced',
  'أرمل/أرملة': 'Widowed',
  أرمل: 'Widowed',
  أرملة: 'Widowed',
};

/** What two ways of typing a word have in common («أنثى» and «انثى», male_only and "Male only"). */
const wordKey = (word) => searchKey(String(word).replaceAll('_', ' '));

/** The kinds of column readRow knows. Each reads a cell that is not blank; null refuses it. */
const text = (header) => ({
  header,
  // Excel turns what looks like a date into one, in a column of notes too.
  read: (value) => (value instanceof Date && importDay(value)) || String(value).trim(),
});
const day = (header) => ({
  header,
  read: importDay,
  expected: 'اكتبه سنة-شهر-يوم (2026-10-05) أو يوم/شهر/سنة (05/10/2026).',
});
const amount = (header) => ({ header, read: importAmount, expected: 'اكتب رقماً.' });
const count = (header) => ({
  header,
  read: (value) => {
    const number = importAmount(value);
    return Number.isInteger(number) && number >= 0 ? number : null;
  },
  expected: 'اكتب عدداً صحيحاً.',
});
/** A column of known words. The codes themselves are accepted too: some exports hold them. */
const word = (header, words) => {
  const codes = new Map();
  const shown = new Map(); // one word for each code is enough to say what is accepted
  for (const [label, code] of Object.entries(words)) {
    codes.set(wordKey(label), code);
    codes.set(wordKey(code), code);
    if (!shown.has(code)) shown.set(code, label);
  }
  return {
    header,
    read: (value) => codes.get(wordKey(value)) ?? null,
    expected: `الكلمات المقبولة: ${[...shown.values()].join('، ')}.`,
  };
};

/**
 * Reads the cells of a row by column.
 * @param {object} headerRow - ExcelJS row
 * @param {object} row - ExcelJS row
 * @param {Object<string, {header: string, read: function, expected?: string}>} columns - by field
 * @returns {{data: object, refusal?: string}} the values (null for a blank cell or a missing
 *   column), or why a cell cannot be read
 */
function readRow(headerRow, row, columns) {
  const data = {};
  for (const [field, { header, read, expected }] of Object.entries(columns)) {
    const raw = getCellValueByHeader(headerRow, row, header);
    data[field] = isBlank(raw) ? null : read(raw);
    if (!isBlank(raw) && data[field] === null) {
      const shown = raw instanceof Date ? 'تاريخ' : String(raw).trim();
      return { data, refusal: `«${shown}» غير مقبول في عمود «${header}». ${expected}` };
    }
  }
  return { data };
}

module.exports = {
  getColumnIndex,
  getCellValueByHeader,
  findWorksheetTolerant,
  CASH_ACCOUNT_ID,
  isBlank,
  readRow,
  text,
  day,
  amount,
  count,
  word,
  wordKey,
  GENDERS,
  STATUSES,
  CIVIL_STATUSES,
};
