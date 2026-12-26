// tests/db/helpers/importSheet.js
// Imports rows the way the import window does: from an .xlsx file laid out like the app's
// template (a title row, the headers, then the data). Needs registerImportHandlers in the spec.

const path = require('path');
const ExcelJS = require('exceljs');

let fileCounter = 0;

/**
 * @param {object} ctx - from useRealDb / useFeeWorld
 * @param {string} sheetName
 * @param {...object} rows - `{ [header]: cell value }`; a header missing from a row is blank
 * @returns {Promise<{successCount: number, errorCount: number, errors: string[]}>}
 */
async function importRows(ctx, sheetName, ...rows) {
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(sheetName);
  sheet.addRow([sheetName]);
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(headers.map((header) => row[header] ?? null)));

  const file = path.join(ctx.dir, `sheet-${++fileCounter}.xlsx`);
  await book.xlsx.writeFile(file);
  const { data } = await ctx.invoke('import:excel', file, [sheetName]);
  return data;
}

module.exports = { importRows };
