// Amounts are Tunisian dinars, kept to the millime: every finance screen shows 3 decimals.
const TND_DIGITS = 3;

const formatters = new Map();

function formatterFor(digits) {
  if (!formatters.has(digits)) {
    formatters.set(
      digits,
      new Intl.NumberFormat('ar-TN', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
    );
  }
  return formatters.get(digits);
}

/**
 * An amount in dinars as the finance screens show it, without the currency sign.
 * @param {number|string|null|undefined} amount
 * @param {number} [digits] - Decimals; 3 (millimes) unless the value is a count.
 * @returns {string}
 */
export function formatTND(amount, digits = TND_DIGITS) {
  const value = Number(amount);
  return formatterFor(digits).format(Number.isFinite(value) ? value : 0);
}
