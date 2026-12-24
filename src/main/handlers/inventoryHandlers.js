const { ipcMain } = require('electron');
const { allQuery, runQuery, getQuery, withTransaction } = require('../../db/db');
const { error: logError } = require('../logger');
const { generateMatricule } = require('../services/matriculeService');
const { requireRoles } = require('../authMiddleware');
const { deletedFilter, softDeleteRow, restoreRow } = require('../softDelete');
const { getUserIdForEvent } = require('../sessionManager');
const { searchCondition } = require('../utils/searchKey');
const { INVENTORY_ITEM } = require('../services/finance/inKindRules');
const { handleAddTransaction } = require('./financialHandlers');

// --- Generic Error Handler ---
function createHandler(handler) {
  return async (event, ...args) => {
    try {
      return await handler(event, ...args);
    } catch (err) {
      logError(`Error in handler ${handler.name}:`, err.message);
      // Re-throw the error to be caught by the renderer process
      throw new Error(err.message || 'An unexpected error occurred in the main process.');
    }
  };
}

// --- Inventory Handlers ---
async function handleGetInventoryItems(_, filters = {}) {
  const { search, category, page, limit } = filters;

  let sql = `SELECT * FROM inventory_items WHERE ${deletedFilter(filters)}`;
  const params = [];

  if (search) {
    const found = searchCondition(['item_name', 'category', 'location', 'matricule'], search);
    sql += ` AND ${found.sql}`;
    params.push(...found.params);
  }

  if (category && category !== 'الكل') {
    sql += ' AND category = ?';
    params.push(category);
  }

  // Check if pagination is requested
  const hasPagination = page !== undefined && limit !== undefined;

  if (hasPagination) {
    // Get total count for pagination
    const countSql = `SELECT COUNT(*) as total FROM (${sql}) as filtered_inventory`;
    const countResult = await getQuery(countSql, params);
    const totalCount = countResult?.total || 0;

    sql += ' ORDER BY item_name ASC';

    // Apply pagination
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 25;
    const offset = (pageNum - 1) * limitNum;

    sql += ' LIMIT ? OFFSET ?';
    params.push(limitNum, offset);

    const items = await allQuery(sql, params);

    return {
      items,
      total: totalCount,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(totalCount / limitNum),
    };
  } else {
    // Return direct array for backwards compatibility
    sql += ' ORDER BY item_name ASC';
    return allQuery(sql, params);
  }
}

async function handleCheckItemUniqueness() {
  // Allow duplicates for item names as multiple donations/purchases can have same item name
  return { isUnique: true };
}

async function handleAddInventoryItem(_, item) {
  const {
    item_name,
    category,
    quantity,
    unit_value,
    acquisition_date,
    acquisition_source,
    condition_status,
    location,
    notes,
  } = item;

  const matricule = await generateMatricule('inventory');
  const total_value = (Number(quantity) || 0) * (Number(unit_value) || 0);

  const sql = `
    INSERT INTO inventory_items (
      matricule, item_name, category, quantity, unit_value, total_value,
      acquisition_date, acquisition_source, condition_status, location, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const result = await runQuery(sql, [
    matricule,
    item_name,
    category,
    quantity,
    unit_value,
    total_value,
    acquisition_date,
    acquisition_source,
    condition_status,
    location,
    notes,
  ]);

  return getQuery('SELECT * FROM inventory_items WHERE id = ?', [result.id]);
}

async function handleUpdateInventoryItem(_, item) {
  const {
    id,
    item_name,
    category,
    quantity,
    unit_value,
    acquisition_date,
    acquisition_source,
    condition_status,
    location,
    notes,
  } = item;

  const total_value = (Number(quantity) || 0) * (Number(unit_value) || 0);

  const sql = `
    UPDATE inventory_items SET
      item_name = ?, category = ?, quantity = ?, unit_value = ?, total_value = ?,
      acquisition_date = ?, acquisition_source = ?, condition_status = ?, location = ?,
      notes = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `;
  await runQuery(sql, [
    item_name,
    category,
    quantity,
    unit_value,
    total_value,
    acquisition_date,
    acquisition_source,
    condition_status,
    location,
    notes,
    id,
  ]);

  return getQuery('SELECT * FROM inventory_items WHERE id = ?', [id]);
}

// Soft delete: the item leaves the stock lists but stays for history and a restore.
async function handleDeleteInventoryItem(event, itemId) {
  await softDeleteRow('inventory_items', itemId, getUserIdForEvent(event));
  return { id: itemId };
}

async function handleRestoreInventoryItem(_, itemId) {
  await restoreRow('inventory_items', itemId);
  return { id: itemId };
}

/**
 * An in-kind donation: the item that came in and the income linked to it, both or neither.
 * @param {object} donation
 * @param {object} donation.transaction The income (transactions:add's payload, type INCOME).
 * @param {object} donation.item The inventory item (inventory:add's payload).
 */
async function handleAddInKindDonation(event, { transaction, item }) {
  return withTransaction(async () => {
    const inventoryItem = await handleAddInventoryItem(event, item);
    const income = await handleAddTransaction(event, {
      ...transaction,
      type: 'INCOME',
      related_entity_type: INVENTORY_ITEM,
      related_entity_id: inventoryItem.id,
    });
    return { transaction: income, item: inventoryItem };
  });
}

function registerInventoryHandlers() {
  ipcMain.handle('inventory:get', createHandler(handleGetInventoryItems));
  ipcMain.handle('inventory:check-uniqueness', createHandler(handleCheckItemUniqueness));
  ipcMain.handle(
    'inventory:add',
    requireRoles(['Superadmin', 'Administrator'])(createHandler(handleAddInventoryItem)),
  );
  ipcMain.handle(
    'inventory:update',
    requireRoles(['Superadmin', 'Administrator'])(createHandler(handleUpdateInventoryItem)),
  );
  ipcMain.handle(
    'inventory:delete',
    requireRoles(['Superadmin', 'Administrator'])(createHandler(handleDeleteInventoryItem)),
  );
  ipcMain.handle(
    'inventory:restore',
    requireRoles(['Superadmin', 'Administrator'])(createHandler(handleRestoreInventoryItem)),
  );
  ipcMain.handle(
    'inventory:add-in-kind',
    requireRoles(['Superadmin', 'Administrator'])(createHandler(handleAddInKindDonation)),
  );
}

module.exports = {
  registerInventoryHandlers,
  handleGetInventoryItems,
};
