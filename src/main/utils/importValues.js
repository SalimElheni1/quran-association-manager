// Values of an imported Excel cell, read the way people type them in Tunisia: dates as a date
// cell, YYYY-MM-DD or DD/MM/YYYY, amounts with a decimal comma or point.

const { roundCurrency } = require('../utils');

/**
 * The plain value of an ExcelJS cell value: the text of a hyperlink or of rich text, the result
 * of a formula, the code of an error cell ('#N/A'), or the value itself.
 * @param {*} value
 * @returns {*}
 */
function cellValue(value) {
  if (value === null || value === undefined || value instanceof Date) return value ?? null;
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
    if ('result' in value) return cellValue(value.result);
    if ('text' in value) return cellValue(value.text);
    if ('error' in value) return String(value.error);
  }
  return value;
}

/** 'YYYY-MM-DD' when year, month and day make a real calendar day, otherwise null. */
function calendarDay(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * The day an imported date cell holds, as 'YYYY-MM-DD': a date cell (ExcelJS reads it as a UTC
 * Date), or text in the form YYYY-MM-DD or DD/MM/YYYY (also with '-' or '.'), a time after it
 * being ignored.
 * @param {*} value
 * @returns {string|null} null when it is not a date
 */
function importDay(value) {
  const plain = cellValue(value);
  if (plain instanceof Date) {
    return isNaN(plain.getTime()) ? null : plain.toISOString().slice(0, 10);
  }
  if (typeof plain !== 'string') return null;
  const text = plain.trim();
  const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  if (yearFirst)
    return calendarDay(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
  const dayFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:\s.*)?$/.exec(text);
  if (dayFirst) return calendarDay(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]));
  return null;
}

/**
 * The amount an imported cell holds, in dinars rounded to the millime: a number cell, or text
 * with a decimal comma ('12,500') or point, spaces between thousands allowed. When text has both
 * separators the last one is the decimal one ('1.234,500' or '1,234.500').
 * @param {*} value
 * @returns {number|null} null when it is not a number (the sign is kept)
 */
function importAmount(value) {
  const plain = cellValue(value);
  if (typeof plain === 'number') return Number.isFinite(plain) ? roundCurrency(plain) : null;
  if (typeof plain !== 'string') return null;
  // \s also matches the no-break spaces spreadsheets put between thousands.
  let text = plain.replace(/\s/g, '');
  const lastComma = text.lastIndexOf(',');
  const lastPoint = text.lastIndexOf('.');
  if (lastComma !== -1 && lastPoint !== -1) {
    const thousands = lastComma > lastPoint ? /\./g : /,/g;
    text = text.replace(thousands, '');
  }
  if ((text.match(/[,.]/g) || []).length > 1) return null;
  text = text.replace(',', '.');
  if (!/^[-+]?\d+(\.\d+)?$/.test(text)) return null;
  return roundCurrency(Number(text));
}

module.exports = { cellValue, importDay, importAmount };
