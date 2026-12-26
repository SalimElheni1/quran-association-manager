let ExcelJS;

/** exceljs, loaded on first use: the export libraries take ~100 ms, too long for start-up. */
const excel = () => (ExcelJS ??= require('exceljs'));

module.exports = { excel };
