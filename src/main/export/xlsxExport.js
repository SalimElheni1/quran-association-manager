/**
 * @fileoverview Writes an export as an Excel file.
 */

const { excel } = require('../utils/excelLibrary');
const { localizeData } = require('./localizeData');

async function generateXlsx(columns, data, outputPath, sheetName = 'Exported Data') {
  const localizedData = localizeData(data);
  const workbook = new (excel().Workbook)();
  const worksheet = workbook.addWorksheet(sheetName);
  worksheet.views = [{ rightToLeft: true }];

  // Define table structure first
  worksheet.columns = columns.map((col) => ({ ...col, width: 25 }));
  // Add data rows
  worksheet.addRows(localizedData);
  // Style the header row of the table
  worksheet.getRow(1).font = { bold: true };

  // --- Insert Title Above the Table (no logos for XLSX exports) ---
  // We'll insert a single title row merged across the table columns.
  const titleMap = {
    students: 'تقرير الطلاب',
    teachers: 'تقرير المعلمين',
    admins: 'تقرير المستخدمين',
    attendance: 'تقرير الحضور',
  };
  // Try to infer export type from the first column's key (caller provides report title in later step)
  const exportTypeGuess = (columns && columns[0] && columns[0].key) || '';
  const arabicTitle = titleMap[exportTypeGuess] || '';
  // Insert one empty row then the title row then another spacer row so headers shift down by 2
  worksheet.insertRow(1, []);
  worksheet.insertRow(2, [arabicTitle]);
  worksheet.mergeCells(2, 1, 2, columns.length);
  const titleCell = worksheet.getCell(2, 1);
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.font = { bold: true, size: 16 };
  worksheet.insertRow(3, []);

  // XLSX exports intentionally omit logo resolution helpers to keep sheets focused on data.

  // Note: XLSX exports intentionally omit logos to keep sheets clean and focused on data.

  // Adjust the original table header row style, which has shifted down because of our inserted rows
  // Header row will now be row 4 (two inserted + title + spacer)
  worksheet.getRow(4).font = { bold: true };

  await workbook.xlsx.writeFile(outputPath);
}

module.exports = {
  generateXlsx,
};
