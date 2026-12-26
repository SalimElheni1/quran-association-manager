/**
 * @fileoverview In-kind donations are goods, not money: what that changes for a transaction. No database.
 */

const { roundCurrency } = require('../../utils');

const IN_KIND_CATEGORY = 'التبرعات العينية';

// transactions.related_entity_type of an in-kind donation: related_entity_id is the inventory item
// it brought in.
const INVENTORY_ITEM = 'InventoryItem';

const isInKind = (transaction) => transaction?.category === IN_KIND_CATEGORY;

/**
 * An in-kind donation is goods, not money paid: it has no payment method, so neither the cash
 * limit nor the second signature applies to it (whatever method an older form still sends).
 * @param {object} transaction - transactions:add / transactions:update payload
 * @returns {object}
 */
function withoutPaymentIfInKind(transaction) {
  if (!isInKind(transaction)) return transaction;
  return { ...transaction, payment_method: null, check_number: null };
}

/** Amounts over 500 TND paid by cheque or transfer need a second signature. */
const requiresDualSignature = (transaction) =>
  !isInKind(transaction) && transaction.amount > 500 ? 1 : 0;

const IN_KIND_LOCKED_MESSAGE =
  'التبرع العيني مرتبط بصنف في الجرد: لا يمكن تعديل الصنف أو الكمية أو القيمة أو المبلغ أو الفئة من المداخيل. يُعدَّل الصنف من تبويب «الجرد».';

// The item an in-kind donation brought in, as its description stores it (JSON).
const IN_KIND_ITEM_FIELDS = [
  'item_name',
  'category',
  'quantity',
  'unit_value',
  'total_value',
  'condition',
];

/**
 * The item details stored as JSON in an in-kind donation's description, or null when the
 * description is plain text.
 * @param {string|null} description
 * @returns {object|null}
 */
function parseInKindDetails(description) {
  try {
    const details = JSON.parse(description);
    return details && typeof details === 'object' && !Array.isArray(details) ? details : null;
  } catch {
    return null;
  }
}

const CONDITION_LABELS = { New: 'جديد', Good: 'جيد', Fair: 'مقبول', Poor: 'رديء' };

/**
 * The donated item in words, as its receipt has it (describeInKindItem in the renderer), e.g.
 * «مصاحف (كتب): 20 × 30,000 د.ت، الحالة: جديد».
 * @param {object} details - parseInKindDetails() result
 * @returns {string}
 */
function describeInKindItem({ item_name: name, category, quantity, unit_value, condition }) {
  const unitValue = (Number(unit_value) || 0).toLocaleString('ar-TN', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
  const words = `${name || '-'}${category ? ` (${category})` : ''}: ${quantity ?? '-'} × ${unitValue} د.ت`;
  return condition ? `${words}، الحالة: ${CONDITION_LABELS[condition] || condition}` : words;
}

/**
 * Whether an edit changes what an in-kind donation shares with its inventory item (the item,
 * its quantity, value and the donation's amount) or makes a transaction in-kind or not. The
 * item is added with the donation and edited in the inventory, so the two would no longer match.
 * @param {object} oldTransaction - the stored transactions row
 * @param {object} newTransaction - the validated edit
 * @returns {boolean}
 */
function changesInKindItem(oldTransaction, newTransaction) {
  if (!isInKind(oldTransaction) && !isInKind(newTransaction)) return false;
  if (!isInKind(oldTransaction) || !isInKind(newTransaction)) return true;
  if (
    newTransaction.type !== oldTransaction.type ||
    roundCurrency(newTransaction.amount) !== roundCurrency(oldTransaction.amount)
  ) {
    return true;
  }
  const before = parseInKindDetails(oldTransaction.description);
  if (!before) return false; // a plain-text description holds no item details
  const after = parseInKindDetails(newTransaction.description);
  if (!after) return true;
  const text = (value) => (value === null || value === undefined ? '' : String(value).trim());
  return IN_KIND_ITEM_FIELDS.some((field) => text(before[field]) !== text(after[field]));
}

module.exports = {
  IN_KIND_CATEGORY,
  INVENTORY_ITEM,
  isInKind,
  CONDITION_LABELS,
  parseInKindDetails,
  describeInKindItem,
  withoutPaymentIfInKind,
  requiresDualSignature,
  IN_KIND_LOCKED_MESSAGE,
  changesInKindItem,
};
