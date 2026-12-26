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

/**
 * What cancelling a transaction will take out of the inventory, for its confirmation.
 * @param {object|null} transaction
 * @returns {string} empty unless it is an in-kind donation that holds its item's details
 */
export function describeItemToLeave(transaction) {
  const details =
    transaction?.category === IN_KIND_CATEGORY ? parseInKindDetails(transaction.description) : null;
  if (!details?.item_name) return '';
  return `يخرج معه من الجرد ما دخل بهذا التبرع: ${details.item_name} (الكمية: ${details.quantity ?? '-'}).`;
}

/**
 * What a cancelled donation took out of the inventory, in words.
 * @param {{found: boolean, itemName: string, taken: number, left: number}|undefined} stock - from
 *   transactions:delete
 * @returns {string} empty when nothing left it
 */
export function describeItemThatLeft(stock) {
  if (!stock?.taken) return '';
  return stock.left > 0
    ? `نقصت كمية الصنف «${stock.itemName}» في الجرد بـ ${stock.taken}، وبقي منه ${stock.left}.`
    : `خرج الصنف «${stock.itemName}» من الجرد (الكمية: ${stock.taken}).`;
}

export const ITEM_NOT_FOUND_MESSAGE =
  'لم يُعثر على صنف هذا التبرع في الجرد. إذا كان مسجلاً فيه، فعدّل كميته أو احذفه من تبويب «الجرد».';
