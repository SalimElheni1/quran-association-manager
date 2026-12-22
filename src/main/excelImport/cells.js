/**
 * @fileoverview Reads the cells of an import sheet, whatever the column order, and the words it accepts.
 */

const { warn: logWarn } = require('../logger');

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
    // Handle hyperlinks which have a .text property
    return cell.value?.text || cell.value;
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
    .replace(/ى/g, 'ي')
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

const GENDER_MAP_AR_TO_EN = { ذكر: 'Male', أنثى: 'Female' };

module.exports = {
  getColumnIndex,
  getCellValueByHeader,
  findWorksheetTolerant,
  CASH_ACCOUNT_ID,
  isBlank,
  GENDER_MAP_AR_TO_EN,
};
