// An in-kind donation is an income whose description holds the donated item as JSON
// ({ item_name, category, quantity, unit_value, condition, total_value }).

export const IN_KIND_CATEGORY = 'التبرعات العينية';

export const CONDITION_LABELS = { New: 'جديد', Good: 'جيد', Fair: 'مقبول', Poor: 'رديء' };

/**
 * The item details an in-kind donation stores as JSON in its description.
 * @param {string|null|undefined} description
 * @returns {object|null} null when the description is plain text
 */
export function parseInKindDetails(description) {
  try {
    const details = JSON.parse(description);
    return details && typeof details === 'object' && !Array.isArray(details) ? details : null;
  } catch {
    return null;
  }
}

/**
 * The donated item in words, e.g. «مصاحف (كتب): 20 × 30,000 د.ت، الحالة: جديد».
 * @param {object} details - parseInKindDetails() result
 * @param {(value: number) => string} formatAmount
 * @returns {string}
 */
export function describeInKindItem(details, formatAmount) {
  const category = details.category ? ` (${details.category})` : '';
  const value = `${details.quantity ?? '-'} × ${formatAmount(Number(details.unit_value) || 0)} د.ت`;
  const condition = details.condition
    ? `، الحالة: ${CONDITION_LABELS[details.condition] || details.condition}`
    : '';
  return `${details.item_name || '-'}${category}: ${value}${condition}`;
}
