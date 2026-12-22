/**
 * @fileoverview Imports one row of the inventory sheet.
 */

const { error: logError } = require('../logger');
const { runQuery, getQuery } = require('../../db/db');
const { generateMatricule } = require('../services/matriculeService');
const { getCellValueByHeader } = require('./cells');

async function processInventoryRow(row, headerRow) {
  try {
    const conditionMap = {
      جديد: 'New',
      جيد: 'Good',
      مقبول: 'Fair',
      رديء: 'Poor',
    };

    const data = {
      item_name: getCellValueByHeader(headerRow, row, 'اسم العنصر'),
      category: getCellValueByHeader(headerRow, row, 'الفئة'),
      quantity: getCellValueByHeader(headerRow, row, 'الكمية'),
      unit_value: getCellValueByHeader(headerRow, row, 'قيمة الوحدة'),
      acquisition_date: getCellValueByHeader(headerRow, row, 'تاريخ الاقتناء'),
      acquisition_source: getCellValueByHeader(headerRow, row, 'مصدر الاقتناء'),
      condition_status: getCellValueByHeader(headerRow, row, 'الحالة'),
      location: getCellValueByHeader(headerRow, row, 'موقع التخزين'),
      notes: getCellValueByHeader(headerRow, row, 'ملاحظات'),
    };

    if (
      !data.item_name ||
      !data.category ||
      data.quantity === null ||
      data.quantity === undefined ||
      !data.unit_value
    ) {
      return { success: false, message: 'اسم العنصر، الفئة، الكمية، وقيمة الوحدة مطلوبة.' };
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

    if (data.condition_status && conditionMap[data.condition_status]) {
      data.condition_status = conditionMap[data.condition_status];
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
    return { success: false, message: `حدث خطأ غير متوقع: ${error.message}` };
  }
}

module.exports = {
  processInventoryRow,
};
