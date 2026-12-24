/**
 * @fileoverview The inventory item an in-kind donation brought in, and taking it back out of the
 * stock when the donation is voided.
 */

const db = require('../../../db/db');
const { roundCurrency } = require('../../utils');
const { softDeleteRow } = require('../../softDelete');
const { INVENTORY_ITEM, parseInKindDetails } = require('./inKindRules');

// A donation recorded before donations were linked to their item (up to 1.4) was saved with it by
// one click: this far apart at most.
const SAVED_TOGETHER_SECONDS = 60;

/**
 * The item a donation brought in, deleted or not: the one it is linked to or, without a link, the
 * item of the same name that was saved with it and that no other donation is linked to.
 * @param {object} donation - the transactions row
 * @param {object|null} details - parseInKindDetails() of its description
 * @returns {Promise<object|undefined>} the inventory_items row
 */
async function findDonatedItem(donation, details) {
  if (donation.related_entity_type === INVENTORY_ITEM) {
    return db.getQuery('SELECT * FROM inventory_items WHERE id = ?', [donation.related_entity_id]);
  }
  if (!details?.item_name) return undefined;
  const secondsApart = "ABS(strftime('%s', i.created_at) - strftime('%s', ?))";
  return db.getQuery(
    `SELECT i.* FROM inventory_items i
     WHERE i.item_name = ? AND ${secondsApart} <= ?
       AND NOT EXISTS (
         SELECT 1 FROM transactions t
         WHERE t.related_entity_type = ? AND t.related_entity_id = i.id
       )
     ORDER BY ${secondsApart}, i.id LIMIT 1`,
    [
      details.item_name,
      donation.created_at,
      SAVED_TOGETHER_SECONDS,
      INVENTORY_ITEM,
      donation.created_at,
    ],
  );
}

/**
 * Takes the quantity a donation brought in out of its item, which leaves the stock when nothing is
 * left. More may have been added to the item since, or some of it handed out: only the donated
 * quantity goes, and never more than there is. The caller holds the transaction that voids it.
 * @param {object} donation - the transactions row of an in-kind donation
 * @param {number|null} userId - who voids it
 * @returns {Promise<{found: boolean, itemName: string|null, taken: number, left: number}>} `found`
 *   is false when the donation has no item in the inventory; `taken` is 0 when the item had been
 *   deleted before.
 */
async function takeDonatedItemOut(donation, userId) {
  const details = parseInKindDetails(donation.description);
  const item = await findDonatedItem(donation, details);
  if (!item) return { found: false, itemName: details?.item_name ?? null, taken: 0, left: 0 };
  if (item.deleted_at) return { found: true, itemName: item.item_name, taken: 0, left: 0 };

  const donated = Number(details?.quantity) || item.quantity;
  const left = Math.max(item.quantity - donated, 0);
  if (left > 0) {
    await db.runQuery(
      `UPDATE inventory_items SET quantity = ?, total_value = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [left, roundCurrency(left * (item.unit_value || 0)), item.id],
    );
  } else {
    await softDeleteRow('inventory_items', item.id, userId);
  }
  return { found: true, itemName: item.item_name, taken: item.quantity - left, left };
}

module.exports = { takeDonatedItemOut };
