/**
 * @fileoverview Writes the Excel import template.
 */

const { excel } = require('../utils/excelLibrary');
const { templateSheets } = require('./templateSheets');

async function generateExcelTemplate(outputPath, options = {}) {
  const { sheetName: singleSheetName, returnDefsOnly = false, importType } = options;
  const workbook = new (excel().Workbook)();
  const warningMessage =
    '⚠️ الرجاء عدم تعديل عناوين الأعمدة أو هيكل الملف، قم فقط بإضافة بيانات الصفوف.';

  const sheets = templateSheets();

  if (returnDefsOnly) {
    return sheets;
  }

  const sheetsToGenerate = singleSheetName
    ? sheets.filter(
        (s) =>
          s.name === singleSheetName ||
          (s.name === 'المعلمون' && singleSheetName === 'المعلمين') ||
          (s.name === 'المستخدمون' && singleSheetName === 'المستخدمين'),
      )
    : sheets;

  if (sheetsToGenerate.length === 0) {
    throw new Error(`No sheet definition found for: ${singleSheetName}`);
  }

  for (const sheetInfo of sheetsToGenerate) {
    const worksheet = workbook.addWorksheet(sheetInfo.name);
    worksheet.views = [{ rightToLeft: true }];

    // Set columns first, which creates the header row
    worksheet.columns = sheetInfo.columns;

    // Add a comment to the matricule header to explain its use
    if (sheetInfo.columns.some((c) => c.key === 'matricule')) {
      worksheet.getCell('A2').note =
        'اتركه فارغًا للسجلات الجديدة. سيقوم النظام بإنشاء رقم تعريفي تلقائيًا.\n\nاستخدم هذا الحقل فقط للإشارة إلى السجلات الموجودة لتحديثها.';
    }

    worksheet.getRow(2).font = { bold: true }; // Header row is now row 2

    // Insert the warning message as the new first row
    worksheet.spliceRows(1, 0, [warningMessage]);

    // Style the new warning row
    const warningRow = worksheet.getRow(1);
    warningRow.font = { color: { argb: 'FFFF0000' }, bold: true, size: 14 };
    warningRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    warningRow.height = 30;
    worksheet.mergeCells(1, 1, 1, sheetInfo.columns.length);

    // Add dummy data (filter if needed based on importType for financial sheets)
    let dummyDataToAdd = sheetInfo.dummyData;
    if (sheetInfo.dummyData && importType && sheetInfo.name === 'العمليات المالية') {
      if (importType === 'المداخيل') {
        // Show only income examples (مدخول)
        dummyDataToAdd = sheetInfo.dummyData.filter((item) => item.type === 'مدخول');
      } else if (importType === 'المصاريف') {
        // Show only expense examples (مصروف)
        dummyDataToAdd = sheetInfo.dummyData.filter((item) => item.type === 'مصروف');
      } else if (importType === 'رسوم الطلاب') {
        // For student fees, show a mix of payment-related examples or create specific ones
        dummyDataToAdd = sheetInfo.dummyData.filter(
          (item) =>
            item.related_person_name &&
            (item.type === 'مدخول' || item.description.includes('رسوم')),
        );
      }
    }

    if (dummyDataToAdd) {
      worksheet.addRows(dummyDataToAdd);
    }
  }

  // No cross-sheet validations needed for simplified import system

  if (outputPath) {
    await workbook.xlsx.writeFile(outputPath);
  }
}

module.exports = {
  generateExcelTemplate,
};
