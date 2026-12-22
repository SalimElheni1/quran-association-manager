/**
 * @fileoverview Writes a filled import file for development.
 */

const { excel } = require('../utils/excelLibrary');
const { generateExcelTemplate } = require('./excelTemplate');

async function generateDevExcelTemplate(outputPath) {
  const workbook = new (excel().Workbook)();
  const warningMessage =
    '⚠️ This is a development template. Do not use in production. Do not modify headers.';

  // Comprehensive dummy data
  const studentData = [
    {
      name: 'أحمد بن علي (طفل)',
      national_id: '111000111',
      gender: 'ذكر',
      date_of_birth: '2015-01-15',
      status: 'نشط',
      parent_name: 'علي',
    },
    {
      name: 'فاطمة بنت محمد (مراهقة)',
      national_id: '222000222',
      gender: 'أنثى',
      date_of_birth: '2008-03-20',
      status: 'نشط',
      school_name: 'مدرسة الأمل',
    },
    {
      name: 'خالد عبد الله (بالغ)',
      national_id: '333000333',
      gender: 'ذكر',
      date_of_birth: '1995-07-10',
      status: 'غير نشط',
      occupation: 'مهندس',
    },
    {
      name: 'عائشة عمر (بالغة)',
      national_id: '444000444',
      gender: 'أنثى',
      date_of_birth: '1999-11-05',
      status: 'نشط',
      educational_level: 'جامعي',
    },
  ];

  const teacherData = [
    {
      name: 'الأستاذ محمود',
      national_id: '999888777',
      specialization: 'تجويد',
      email: 'mahmoud@dev.com',
      availability: 'دوام كامل',
      gender: 'ذكر',
    },
    {
      name: 'الأستاذة سعاد',
      national_id: '888777666',
      specialization: 'حفظ',
      email: 'souad@dev.com',
      availability: 'صباحي فقط',
      gender: 'أنثى',
    },
  ];

  const userData = [
    {
      username: 'fin_manager',
      first_name: 'مدير',
      last_name: 'المالية',
      role: 'FinanceManager',
      employment_type: 'contract',
      start_date: '2023-01-01',
    },
    {
      username: 'session_sup',
      first_name: 'مشرف',
      last_name: 'الحصص',
      role: 'SessionSupervisor',
      employment_type: 'volunteer',
    },
  ];

  // Legacy donation/expense data not used in unified dev template

  const attendanceData = [
    {
      student_matricule: 'S-000001',
      class_name: 'فصل الصغار',
      date: '2024-09-06',
      status: 'حاضر',
    },
    {
      student_matricule: 'S-000002',
      class_name: 'حلقة التجويد للمبتدئين',
      date: '2024-09-06',
      status: 'غائب',
    },
    {
      student_matricule: 'S-000001',
      class_name: 'حلقة التجويد للمبتدئين',
      date: '2024-09-07',
      status: 'متأخر',
    }, // Student in multiple classes
  ];

  const groupData = [
    { name: 'مجموعة الحفظ الصباحية', description: 'لمراجعة الحفظ اليومي', category: 'نساء' },
    { name: 'مجموعة التجويد المسائية', description: 'لتحسين أحكام التلاوة', category: 'رجال' },
  ];

  const inventoryData = [
    {
      item_name: 'مصحف (نسخة ورقية) - مجموعة 1',
      category: 'مواد تعليمية',
      quantity: 50,
      unit_value: 15.0,
      acquisition_date: '2024-01-10',
      condition_status: 'جديد',
    },
    {
      item_name: 'سبورة بيضاء كبيرة - قاعة 1',
      category: 'أثاث مكتبي',
      quantity: 5,
      unit_value: 100.0,
      acquisition_date: '2024-02-01',
      condition_status: 'مستخدم',
    },
  ];

  const allSheetDefs = await generateExcelTemplate(null, true);
  const getCols = (name) => {
    const def = allSheetDefs.find((s) => s.name === name);
    if (!def) throw new Error(`Sheet definition not found for: ${name}`);
    return def.columns;
  };

  // Dev template sheets - match importConstants.js exactly
  const sheets = [
    { name: 'الطلاب', columns: getCols('الطلاب'), dummyData: studentData },
    { name: 'المعلمون', columns: getCols('المعلمون'), dummyData: teacherData },
    { name: 'المستخدمون', columns: getCols('المستخدمون'), dummyData: userData },
    { name: 'الفصول', columns: getCols('الفصول'), dummyData: [] },
    { name: 'العمليات المالية', columns: getCols('العمليات المالية'), dummyData: [] },
    { name: 'الحضور', columns: getCols('الحضور'), dummyData: attendanceData },
    { name: 'المجموعات', columns: getCols('المجموعات'), dummyData: groupData },
    { name: 'المخزون', columns: getCols('المخزون'), dummyData: inventoryData },
  ];

  for (const sheetInfo of sheets) {
    const worksheet = workbook.addWorksheet(sheetInfo.name);
    worksheet.views = [{ rightToLeft: true }];
    worksheet.columns = sheetInfo.columns;
    worksheet.getRow(1).font = { bold: true };
    worksheet.spliceRows(1, 0, [warningMessage]);
    const warningRow = worksheet.getRow(1);
    warningRow.font = { color: { argb: 'FFFF0000' }, bold: true, size: 14 };
    worksheet.mergeCells(1, 1, 1, sheetInfo.columns.length);
    worksheet.addRows(sheetInfo.dummyData);
  }

  await workbook.xlsx.writeFile(outputPath);
}

module.exports = {
  generateDevExcelTemplate,
};
