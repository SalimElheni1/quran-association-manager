/**
 * @fileoverview Financial Export Handlers - Generate Excel reports
 * @author Salim Elhani
 */

const { ipcMain, dialog } = require('electron');
// exceljs is loaded on the first export, not at start-up.
let ExcelJS;
const excel = () => (ExcelJS ??= require('exceljs'));
const db = require('../../db/db');
const { error: logError } = require('../logger');
const { requireRoles } = require('../authMiddleware');
const { toLocalISODate } = require('../utils/dates');
const { arabicReason } = require('../utils/arabicMessages');

// ============================================
// HELPER FUNCTIONS
// ============================================

const { CONDITION_LABELS } = require('./finance/inKindRules');
const { periodFigures, reportLabel, itemValues, IN_KIND_CATEGORY } = require('./reportFigures');
const { roundCurrency } = require('../utils');

/** An amount as the reports print it: dinars with their millimes. */
const money = (value) => (Number.isFinite(value) ? value.toFixed(3) : '-');

/**
 * Totals of transactions per report line (see reportLabel), largest first.
 * @param {Array<{category: string, receipt_type: string|null, total: number}>} rows
 * @returns {Array<{label: string, total: number}>}
 */
function totalsByLabel(rows) {
  const totals = new Map();
  for (const row of rows) {
    const label = reportLabel(row);
    totals.set(label, roundCurrency((totals.get(label) || 0) + (Number(row.total) || 0)));
  }
  return [...totals].map(([label, total]) => ({ label, total })).sort((a, b) => b.total - a.total);
}

/**
 * The figures of the financial summary of a period: income and expenses per line, as on the
 * dashboard, their totals, the part of the income that is in-kind donations and the cash
 * (without them) at the start and end of the period.
 * @param {{startDate: string, endDate: string}} period
 */
async function getFinancialSummaryData({ startDate, endDate }) {
  const byLine = (type) =>
    db.allQuery(
      `SELECT category, receipt_type, SUM(amount) AS total
       FROM transactions
       WHERE transaction_date BETWEEN ? AND ? AND type = ? AND voided_at IS NULL
       GROUP BY category, receipt_type`,
      [startDate, endDate, type],
    );
  return {
    income: totalsByLabel(await byLine('INCOME')),
    expenses: totalsByLabel(await byLine('EXPENSE')),
    ...(await periodFigures(startDate, endDate)),
  };
}

/**
 * The details of an in-kind donation: what its description holds (JSON written by the inventory
 * tab or the income form), with numbers as numbers; a description that is not JSON is the
 * item's name.
 * @param {object} donation - an in-kind donation transaction
 */
function inKindDetails(donation) {
  let details = null;
  try {
    details = JSON.parse(donation.description);
  } catch {
    details = null;
  }
  if (!details || typeof details !== 'object') {
    return {
      name: donation.description || '-',
      category: '-',
      quantity: null,
      unitValue: null,
      totalValue: roundCurrency(Number(donation.amount) || 0),
      condition: null,
    };
  }
  const { quantity, unitValue, totalValue } = itemValues(details);
  return {
    name: details.item_name || '-',
    category: details.category || '-',
    quantity,
    unitValue,
    totalValue,
    condition: details.condition || null,
  };
}

/**
 * The inventory register's figures: the items in stock and the in-kind donations of the period.
 * @param {{startDate: string, endDate: string}} period
 */
async function getInventoryRegisterData({ startDate, endDate }) {
  const inventory = await db.allQuery(
    'SELECT * FROM inventory_items WHERE deleted_at IS NULL ORDER BY category, item_name',
  );
  const donations = await db.allQuery(
    `SELECT * FROM transactions
     WHERE category = ? AND voided_at IS NULL AND transaction_date BETWEEN ? AND ?
     ORDER BY transaction_date DESC, id DESC`,
    [IN_KIND_CATEGORY, startDate, endDate],
  );
  const items = inventory.map((item) => ({
    name: item.item_name,
    category: item.category,
    ...itemValues(item),
    condition: item.condition_status,
    acquisitionDate: item.acquisition_date,
    source: item.acquisition_source,
    notes: item.notes,
  }));
  return {
    items,
    totalValue: roundCurrency(items.reduce((sum, item) => sum + item.totalValue, 0)),
    donations: donations.map((donation) => ({
      ...inKindDetails(donation),
      date: donation.transaction_date,
      donor: donation.related_person_name || null,
    })),
  };
}

/**
 * Format date to Arabic
 */
function formatDateArabic(dateStr) {
  const date = new Date(dateStr);
  return date.toLocaleDateString('ar-TN');
}

/**
 * Apply RTL and Arabic styling to worksheet
 */
function applyArabicStyling(worksheet) {
  worksheet.views = [{ rightToLeft: true }];
  worksheet.eachRow((row) => {
    row.eachCell((cell) => {
      // What the report set on a cell (bold, size, centring, wrapping) stays.
      cell.alignment = { horizontal: 'right', vertical: 'middle', ...cell.alignment };
      cell.font = { name: 'Traditional Arabic', size: 12, ...cell.font };
    });
  });
}

// ============================================
// REPORT 2: INVENTORY REGISTER (سجل الجرد)
// ============================================

async function generateInventoryRegister(event, { period }) {
  try {
    const { startDate, endDate } = period;

    // Get settings
    const nationalName = await db.getQuery(
      "SELECT value FROM settings WHERE key = 'national_association_name'",
    );
    const branchName = await db.getQuery(
      "SELECT value FROM settings WHERE key = 'local_branch_name'",
    );
    const orgName = nationalName?.value || 'الرابطة الوطنية للقرآن الكريم';
    const branch = branchName?.value || 'الفرع المحلي';

    const {
      items: inventory,
      donations: inKindDonations,
      totalValue,
    } = await getInventoryRegisterData({ startDate, endDate });

    const reportDate = toLocalISODate();
    const { filePath } = await dialog.showSaveDialog({
      title: 'حفظ سجل الجرد',
      defaultPath: `سجل-الجرد-${reportDate}.xlsx`,
      filters: [{ name: 'ملفات Excel', extensions: ['xlsx'] }],
    });

    if (!filePath) return { cancelled: true };

    const workbook = new (excel().Workbook)();
    const worksheet = workbook.addWorksheet('سجل الجرد');

    // Header - Organization name
    worksheet.mergeCells('A1:J1');
    worksheet.getCell('A1').value = orgName;
    worksheet.getCell('A1').font = { size: 14, bold: true };
    worksheet.getCell('A1').alignment = { horizontal: 'center' };

    // Branch name
    worksheet.mergeCells('A2:J2');
    worksheet.getCell('A2').value = branch;
    worksheet.getCell('A2').font = { size: 12 };
    worksheet.getCell('A2').alignment = { horizontal: 'center' };

    // Title
    worksheet.mergeCells('A3:J3');
    worksheet.getCell('A3').value = 'سجل جرد العقارات والمنقولات';
    worksheet.getCell('A3').font = { size: 16, bold: true };
    worksheet.getCell('A3').alignment = { horizontal: 'center' };

    worksheet.addRow([]);

    // Column headers
    const headerRow = worksheet.addRow([
      'الرقم',
      'اسم الصنف',
      'الفئة',
      'الكمية',
      'قيمة الوحدة',
      'القيمة الإجمالية',
      'الحالة',
      'تاريخ الاقتناء',
      'المصدر',
      'ملاحظات',
    ]);
    headerRow.font = { bold: true };
    headerRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    // Inventory items
    inventory.forEach((item, index) => {
      const row = worksheet.addRow([
        index + 1,
        item.name,
        item.category,
        item.quantity,
        money(item.unitValue),
        money(item.totalValue),
        CONDITION_LABELS[item.condition] || item.condition || '-',
        item.acquisitionDate ? formatDateArabic(item.acquisitionDate) : '-',
        item.source || '-',
        item.notes || '-',
      ]);

      row.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };
      });
    });

    // In-kind donations section
    if (inKindDonations.length > 0) {
      worksheet.addRow([]);
      const donationHeaderRow = worksheet.addRow(['التبرعات العينية خلال الفترة:']);
      donationHeaderRow.font = { bold: true, size: 12 };

      // Every donation of the period is listed, also one whose details are not readable.
      inKindDonations.forEach((donation) => {
        const row = worksheet.addRow([
          '',
          donation.name,
          donation.category,
          donation.quantity ?? '-',
          donation.unitValue === null ? '-' : money(donation.unitValue),
          money(donation.totalValue),
          CONDITION_LABELS[donation.condition] || donation.condition || '-',
          formatDateArabic(donation.date),
          'تبرع',
          donation.donor || '-',
        ]);
        row.eachCell((cell) => {
          cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' },
          };
        });
      });
    }

    // Total
    worksheet.addRow([]);
    const totalRow = worksheet.addRow([
      '',
      '',
      '',
      '',
      'القيمة الإجمالية:',
      money(totalValue),
      'د.ت',
    ]);
    totalRow.font = { bold: true };

    worksheet.columns = [
      { width: 8 },
      { width: 25 },
      { width: 15 },
      { width: 10 },
      { width: 12 },
      { width: 15 },
      { width: 12 },
      { width: 15 },
      { width: 15 },
      { width: 25 },
    ];

    applyArabicStyling(worksheet);
    await workbook.xlsx.writeFile(filePath);

    return { success: true, filePath };
  } catch (error) {
    logError('Error generating inventory register:', error);
    throw new Error(`فشل في إنشاء سجل الجرد: ${arabicReason(error)}`);
  }
}

// ============================================
// REPORT 3: FINANCIAL SUMMARY (التقرير المالي)
// ============================================

async function generateFinancialSummary(event, { period }) {
  try {
    const { startDate, endDate } = period;

    // Get settings
    const nationalName = await db.getQuery(
      "SELECT value FROM settings WHERE key = 'national_association_name'",
    );
    const branchName = await db.getQuery(
      "SELECT value FROM settings WHERE key = 'local_branch_name'",
    );
    const orgName = nationalName?.value || 'الرابطة الوطنية للقرآن الكريم';
    const branch = branchName?.value || 'الفرع المحلي';

    const { income, expenses, totalIncome, totalExpenses, inKindIncome, openingCash, closingCash } =
      await getFinancialSummaryData({ startDate, endDate });

    const { filePath } = await dialog.showSaveDialog({
      title: 'حفظ التقرير المالي',
      defaultPath: `التقرير-المالي-${startDate}-${endDate}.xlsx`,
      filters: [{ name: 'ملفات Excel', extensions: ['xlsx'] }],
    });

    if (!filePath) return { cancelled: true };

    const workbook = new (excel().Workbook)();
    const worksheet = workbook.addWorksheet('التقرير المالي');

    // Header - Organization name
    worksheet.mergeCells('A1:C1');
    worksheet.getCell('A1').value = orgName;
    worksheet.getCell('A1').font = { size: 14, bold: true };
    worksheet.getCell('A1').alignment = { horizontal: 'center' };

    // Branch name
    worksheet.mergeCells('A2:C2');
    worksheet.getCell('A2').value = branch;
    worksheet.getCell('A2').font = { size: 12 };
    worksheet.getCell('A2').alignment = { horizontal: 'center' };

    // Title
    worksheet.mergeCells('A3:C3');
    worksheet.getCell('A3').value = 'التقرير المالي';
    worksheet.getCell('A3').font = { size: 16, bold: true };
    worksheet.getCell('A3').alignment = { horizontal: 'center' };

    // Period
    worksheet.mergeCells('A4:C4');
    worksheet.getCell('A4').value =
      `للفترة الممتدة بين ${formatDateArabic(startDate)} و ${formatDateArabic(endDate)}`;
    worksheet.getCell('A4').font = { size: 11 };
    worksheet.getCell('A4').alignment = { horizontal: 'center' };

    // Summary section with box
    worksheet.addRow([]);
    const summaryStartRow = worksheet.lastRow.number + 1;

    worksheet.addRow([
      'السيولة بتاريخ ' + formatDateArabic(startDate),
      money(openingCash) + ' د.ت',
    ]);
    worksheet.addRow(['مجموع المداخيل', money(totalIncome) + ' د.ت']);
    // Donated goods are income but not cash: say how much of the income they are.
    if (inKindIncome > 0) {
      worksheet.addRow(['منها تبرعات عينية (لا تدخل في السيولة)', money(inKindIncome) + ' د.ت']);
    }
    worksheet.addRow(['مجموع المصاريف', money(totalExpenses) + ' د.ت']);
    const endBalanceRow = worksheet.addRow([
      'السيولة بتاريخ ' + formatDateArabic(endDate),
      money(closingCash) + ' د.ت',
    ]);
    endBalanceRow.font = { bold: true };

    // Add borders to summary section
    for (let i = summaryStartRow; i <= worksheet.lastRow.number; i++) {
      worksheet.getRow(i).eachCell((cell) => {
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };
      });
    }

    // Details section
    worksheet.addRow([]);
    const detailsHeader = worksheet.addRow(['التفصيل:']);
    detailsHeader.font = { bold: true, size: 13 };

    // Income section
    worksheet.addRow([]);
    const incomeHeader = worksheet.addRow(['المداخيل:']);
    incomeHeader.font = { bold: true, size: 12 };

    // Build income description text
    const incomeTexts = income.map((item) => `${item.label} (${money(item.total)} د.ت)`);
    const incomeDescription = worksheet.addRow([incomeTexts.join('، ')]);
    worksheet.mergeCells(incomeDescription.number, 1, incomeDescription.number, 3);
    incomeDescription.getCell(1).alignment = { wrapText: true, vertical: 'top' };
    incomeDescription.height = Math.max(30, incomeTexts.length * 15);

    // Expense section with table
    worksheet.addRow([]);
    const expenseHeader = worksheet.addRow(['المصاريف:']);
    expenseHeader.font = { bold: true, size: 12 };

    // Expense table header
    const expenseTableHeader = worksheet.addRow(['البيان', 'المبلغ']);
    expenseTableHeader.font = { bold: true };
    expenseTableHeader.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    // Expense rows
    expenses.forEach((item) => {
      const row = worksheet.addRow([item.label, money(item.total) + ' د.ت']);
      row.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };
      });
    });

    // Column widths
    worksheet.columns = [{ width: 40 }, { width: 20 }, { width: 15 }];

    applyArabicStyling(worksheet);
    await workbook.xlsx.writeFile(filePath);

    return { success: true, filePath };
  } catch (error) {
    logError('Error generating financial summary:', error);
    throw new Error(`فشل في إنشاء التقرير المالي: ${arabicReason(error)}`);
  }
}

// ============================================
// REGISTER HANDLERS
// ============================================

function registerFinancialExportHandlers() {
  // Note: 'financial-export:cash-ledger' is registered directly in index.js
  // (from cashLedgerExport.js) to avoid a duplicate ipcMain.handle registration.

  ipcMain.handle(
    'financial-export:inventory-register',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(generateInventoryRegister),
  );

  ipcMain.handle(
    'financial-export:financial-summary',
    requireRoles(['Superadmin', 'Administrator', 'FinanceManager'])(generateFinancialSummary),
  );
}

module.exports = {
  registerFinancialExportHandlers,
  getFinancialSummaryData,
  getInventoryRegisterData,
};
