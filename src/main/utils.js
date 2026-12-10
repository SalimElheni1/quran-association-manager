const arabicReshaper = require('arabic-reshaper');
const rtl = require('rtl-arabic');

/**
 * Processes a string to be compatible with PDFKit's RTL rendering.
 * It reshapes Arabic characters and reverses the string for correct display.
 * @param {string | null | undefined} text The text to process.
 * @returns {string} The processed text.
 */
function processArabicText(text) {
  if (text === null || typeof text === 'undefined') return '';
  const reshapedText = arabicReshaper.convertArabic(String(text));
  return new rtl(reshapedText).convert();
}

/**
 * Rounds a currency value to 3 decimal places (Tunisian Dinars millimes)
 * with IEEE-754 epsilon guard against floating-point drift.
 * @param {number|string|null|undefined} val The amount to round.
 * @returns {number} The rounded numeric amount.
 */
function roundCurrency(val) {
  const num = typeof val === 'number' ? val : parseFloat(val);
  if (isNaN(num)) return 0;
  return Math.round((num + Number.EPSILON) * 1000) / 1000;
}

/**
 * An amount in whole millimes (1 TND = 1000 millimes). Money that is split or added up is
 * counted in millimes: integers leave no floating-point residue (45.5 - 15.15 - 15.15 - 15.2 is
 * 1.8e-15 in floating point, not 0).
 * @param {number|string|null|undefined} val The amount in TND.
 * @returns {number} An integer (0 for a missing or invalid amount).
 */
function toMillimes(val) {
  return Math.round(roundCurrency(val) * 1000) || 0;
}

/**
 * An amount in TND, with at most 3 decimals, from whole millimes.
 * @param {number} millimes
 * @returns {number}
 */
function fromMillimes(millimes) {
  return millimes / 1000;
}

/**
 * Whether an amount has no more than 3 decimals (a whole number of millimes), allowing for the
 * floating-point error of a value such as 0.1 + 0.2.
 * @param {number} val The amount in TND.
 * @returns {boolean}
 */
function isWholeMillimes(val) {
  const millimes = Number(val) * 1000;
  return Number.isFinite(millimes) && Math.abs(millimes - Math.round(millimes)) < 1e-6;
}

module.exports = {
  processArabicText,
  roundCurrency,
  toMillimes,
  fromMillimes,
  isWholeMillimes,
};
