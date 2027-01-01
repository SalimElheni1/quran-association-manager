/**
 * @fileoverview Imports one row of the inventory sheet.
 */

const { error: logError } = require('../logger');
const { arabicReason } = require('../utils/arabicMessages');
const { runQuery, getQuery } = require('../../db/db');
const { generateMatricule } = require('../services/matriculeService');
const { roundCurrency } = require('../utils');
const { readRow, text, day, amount, count, word } = require('./cells');

const COLUMNS = {
  matricule: text('الرقم التعريفي'),
  item_name: text('اسم العنصر'),
  category: text('الفئة'),
  quantity: count('الكمية'),
  unit_value: amount('قيمة الوحدة'),
  acquisition_date: day('تاريخ الاقتناء'),
  acquisition_source: text('مصدر الاقتناء'),
  condition_status: word('الحالة', { جديد: 'New', جيد: 'Good', مقبول: 'Fair', رديء: 'Poor' }),
  location: text('موقع التخزين'),
  notes: text('ملاحظات'),
};

async function processInventoryRow(row, headerRow) {
  try {
    const { data: cells, refusal } = readRow(headerRow, row, COLUMNS);
    if (refusal) return { success: false, message: refusal };
    const { matricule, ...data } = cells;

    if (
      !data.item_name ||
      !data.category ||
      data.quantity === null ||
      data.quantity === undefined ||
      !data.unit_value
    ) {
      return { success: false, message: 'اسم العنصر، الفئة، الكمية، وقيمة الوحدة مطلوبة.' };
    }

    // A row with the number of its item corrects that item, like the other sheets.
    if (matricule) {
      const item = await getQuery(
        'SELECT id FROM inventory_items WHERE matricule = ? AND deleted_at IS NULL',
        [matricule],
      );
      if (!item) {
        return { success: false, message: `العنصر بالرقم التعريفي "${matricule}" غير موجود.` };
      }
      const changed = { ...data, total_value: roundCurrency(data.quantity * data.unit_value) };
      const names = Object.keys(changed).filter((field) => changed[field] !== null);
      await runQuery(
        `UPDATE inventory_items SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`,
        [...names.map((name) => changed[name]), item.id],
      );
      return { success: true };
    }

    // Check if item already exists - if so, update quantity instead of rejecting
    const existingItem = await getQuery(
      'SELECT id, quantity, unit_value FROM inventory_items WHERE item_name = ? COLLATE NOCASE AND deleted_at IS NULL',
      [data.item_name],
    );
    if (existingItem) {
      // Update existing item: add to quantity and recalculate total_value
      const newQuantity = existingItem.quantity + data.quantity;
      const newTotalValue = newQuantity * existingItem.unit_value;
      await runQuery('UPDATE inventory_items SET quantity = ?, total_value = ? WHERE id = ?', [
        newQuantity,
        newTotalValue,
        existingItem.id,
      ]);
      return {
        success: true,
        message: `تم تحديث كمية "${data.item_name}" إلى ${newQuantity} وقيمة إجمالية ${newTotalValue.toFixed(2)}.`,
      };
    }

    const total_value = data.quantity * data.unit_value;
    const newMatricule = await generateMatricule('inventory');

    const allData = {
      ...data,
      matricule: newMatricule,
      total_value,
    };

    const allFields = Object.keys(allData).filter(
      (k) => allData[k] !== null && allData[k] !== undefined,
    );
    const placeholders = allFields.map(() => '?').join(', ');
    const values = allFields.map((k) => allData[k]);

    await runQuery(
      `INSERT INTO inventory_items (${allFields.join(', ')}) VALUES (${placeholders})`,
      values,
    );
    return { success: true };
  } catch (error) {
    logError('Error processing inventory row:', error);
    return { success: false, message: arabicReason(error) };
  }
}

module.exports = {
  processInventoryRow,
};
