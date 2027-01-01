const { dialog } = require('electron');
// exceljs is loaded on the first export, not at start-up.
let ExcelJS;
const excel = () => (ExcelJS ??= require('exceljs'));
const db = require('../../db/db');
const { error: logError } = require('../logger');
const { toLocalISODate } = require('../utils/dates');
const { arabicReason } = require('../utils/arabicMessages');

function formatDateDDMMYYYY(dateStr) {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}

const { itemValues } = require('./reportFigures');

// Unit values and values in dinars with their millimes.
const MONEY_FORMAT = '#,##0.000';

/**
 * The rows of the inventory ledger: the items in stock, with their unit value as stored (not
 * rounded to the dinar) and their stored value.
 * @returns {Promise<Array<{category: string, name: string, acquisitionDate: string|null,
 *   unitValue: number, quantity: number, value: number, notes: string|null}>>}
 */
async function getInventoryLedgerRows() {
  const inventory = await db.allQuery(
    'SELECT * FROM inventory_items WHERE deleted_at IS NULL ORDER BY category, item_name',
  );
  return inventory.map((item) => {
    const { quantity, unitValue, totalValue } = itemValues(item);
    return {
      category: item.category || 'غير مصنف',
      name: item.item_name || '-',
      acquisitionDate: item.acquisition_date || null,
      unitValue,
      quantity,
      value: totalValue,
      notes: item.notes || null,
    };
  });
}

async function generateInventoryLedger() {
  try {
    const inventory = await getInventoryLedgerRows();

    const { filePath } = await dialog.showSaveDialog({
      title: 'حفظ سجل الجرد',
      defaultPath: `سجل-الجرد-${toLocalISODate()}.xlsx`,
      filters: [{ name: 'ملفات Excel', extensions: ['xlsx'] }],
    });

    if (!filePath) return { cancelled: true };

    const workbook = new (excel().Workbook)();
    const worksheet = workbook.addWorksheet('سجل الجرد');
    worksheet.pageSetup = {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    };
    worksheet.views = [{ rightToLeft: true }];

    // Headers
    const headerRow = worksheet.addRow([
      'الأصول الملموسة',
      'التسمية',
      'تاريخ الإقتناء',
      'تكلفة الوحدة',
      'الكمية',
      'القيمة',
      'الملاحظات',
    ]);
    headerRow.font = { name: 'Traditional Arabic', size: 12, bold: true };
    headerRow.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    // Freeze panes
    worksheet.views = [{ state: 'frozen', xSplit: 0, ySplit: 1, rightToLeft: true }];

    // Group by category
    const grouped = {};
    inventory.forEach((item) => {
      if (!grouped[item.category]) grouped[item.category] = [];
      grouped[item.category].push(item);
    });

    // Data rows
    Object.keys(grouped).forEach((category) => {
      const items = grouped[category];
      const startRow = worksheet.lastRow.number + 1;

      items.forEach((item, idx) => {
        const row = worksheet.addRow([
          idx === 0 ? category : '',
          item.name,
          formatDateDDMMYYYY(item.acquisitionDate),
          item.unitValue,
          item.quantity,
          item.value,
          item.notes || '-',
        ]);

        row.font = { name: 'Traditional Arabic', size: 12 };
        row.eachCell((cell, colNum) => {
          cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' },
          };

          if (colNum === 1) {
            cell.font = { name: 'Traditional Arabic', size: 12, bold: true };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          } else if (colNum === 2 || colNum === 7) {
            cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
          } else if (colNum === 3) {
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          } else if (colNum >= 4 && colNum <= 6) {
            // The quantity is a count; the unit value and the value are money.
            cell.numFmt = colNum === 5 ? '#,##0' : MONEY_FORMAT;
            cell.alignment = { horizontal: 'right', vertical: 'middle' };
          }
        });
      });

      // Merge category cells
      if (items.length > 1) {
        worksheet.mergeCells(startRow, 1, startRow + items.length - 1, 1);
      }
    });

    // Column widths
    worksheet.columns = [
      { width: 20 },
      { width: 30 },
      { width: 15 },
      { width: 15 },
      { width: 10 },
      { width: 15 },
      { width: 30 },
    ];

    await workbook.xlsx.writeFile(filePath);
    return { success: true, filePath };
  } catch (error) {
    logError('Error generating inventory ledger:', error);
    throw new Error(`فشل في إنشاء سجل الجرد: ${arabicReason(error)}`);
  }
}

module.exports = { generateInventoryLedger, getInventoryLedgerRows };
