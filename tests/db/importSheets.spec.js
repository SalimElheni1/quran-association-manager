// import:excel, sheet by sheet, against a real database: the template the app hands out is
// accepted as it is, a class is read the way a person writes it, and a row holding the number of
// an existing record changes that record only.
const path = require('path');
const ExcelJS = require('exceljs');
const { dialog } = require('electron');
const { useFeeWorld } = require('./helpers/feeWorld');
const { importRows } = require('./helpers/importSheet');
const { addTeacher } = require('./helpers/fixtures');
const { generateExcelTemplate } = require('../../src/main/exportManager');
const { registerImportHandlers } = require('../../src/main/handlers/importHandlers');
const { registerTeacherHandlers } = require('../../src/main/handlers/teacherHandlers');

const ctx = useFeeWorld();

beforeAll(() => {
  registerImportHandlers();
  registerTeacherHandlers();
});

beforeEach(() => ctx.today(2026, 10, 5));

const accepted = (count) => ({ successCount: count, errorCount: 0, errors: [] });
const refused = (message) => ({ successCount: 0, errorCount: 1, errors: [message] });

/** The numbers and errors of an import, without the rest of what it returns. */
const counts = ({ successCount, errorCount, errors }) => ({ successCount, errorCount, errors });
const imported = async (sheetName, ...rows) => counts(await importRows(ctx, sheetName, ...rows));

test('the example rows of the app’s own template are accepted, sheet after sheet', async () => {
  const file = path.join(ctx.dir, 'template.xlsx');
  await generateExcelTemplate(file, {});

  const results = {};
  // The class of the template belongs to one of its teachers, and the attendance is its students'.
  for (const sheet of [
    'المعلمون',
    'الطلاب',
    'المستخدمون',
    'الفصول',
    'الحضور',
    'المجموعات',
    'المخزون',
    'العمليات المالية',
  ]) {
    results[sheet] = counts((await ctx.invoke('import:excel', file, [sheet])).data);
  }

  expect(results).toEqual({
    المعلمون: accepted(2),
    الطلاب: accepted(5),
    المستخدمون: accepted(2),
    الفصول: accepted(1),
    الحضور: accepted(2),
    المجموعات: accepted(2),
    المخزون: accepted(2),
    'العمليات المالية': accepted(4),
  });
});

test('the template names an income as the income screen does', async () => {
  const file = path.join(ctx.dir, 'template.xlsx');
  await generateExcelTemplate(file, {});

  await ctx.invoke('import:excel', file, ['العمليات المالية']);

  const { transactions } = await ctx.invoke('transactions:get', { type: 'INCOME', page: 1 });
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const [, headers, ...rows] = book.getWorksheet('العمليات المالية').getSheetValues().slice(1);
  const written = rows
    .filter((row) => row[headers.indexOf('النوع')] === 'مدخول')
    .map((row) => ['الفئة', 'نوع المدخول'].map((header) => row[headers.indexOf(header)]));
  expect(written).toHaveLength(2);
  expect(transactions.map((t) => [t.listed_category, t.income_type]).sort()).toEqual(
    written.sort(),
  );
});

// The attendance page asks for its own sheet, which the template of everything has too.
test('the attendance page gives a template with its sheet only', async () => {
  const filePath = path.join(ctx.dir, 'attendance.xlsx');
  jest.spyOn(dialog, 'showSaveDialog').mockResolvedValueOnce({ canceled: false, filePath });

  expect(await ctx.invoke('generate-import-template', { sheetName: 'الحضور' })).toEqual({
    success: true,
  });

  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(filePath);
  expect(book.worksheets.map((sheet) => sheet.name)).toEqual(['الحضور']);
});

describe('the classes sheet', () => {
  // The template's columns: the teacher's number may be left blank when the name is given.
  const classRow = {
    'اسم الفصل': 'حلقة الصباح',
    'معرف المعلم': null,
    'نوع الفصل': 'تحفيظ',
    'الجدول الزمني': 'الإثنين 08:00-10:00; الأربعاء 9:00 - 11:00',
    'تاريخ البدء': '2026-09-01',
    'تاريخ الانتهاء': '2027-06-30',
    السعة: 30,
    الجنس: 'رجال',
    الحالة: 'نشط',
  };
  const classes = () => ctx.all('SELECT * FROM classes');

  test('a class is stored with its teacher, its schedule and the values the app uses', async () => {
    const teacherId = await addTeacher(ctx, { name: 'خالد حسين' });

    expect(await imported('الفصول', { ...classRow, 'اسم المعلم': 'خالد حسين' })).toEqual(
      accepted(1),
    );

    const [stored] = classes();
    expect(stored).toMatchObject({
      name: 'حلقة الصباح',
      class_type: 'تحفيظ',
      teacher_id: teacherId,
      start_date: '2026-09-01',
      end_date: '2027-06-30',
      capacity: 30,
      gender: 'men',
      status: 'active',
    });
    expect(JSON.parse(stored.schedule)).toEqual([
      { day: 'Monday', time: '08:00-10:00' },
      { day: 'Wednesday', time: '9:00-11:00' },
    ]);
  });

  test('the teacher’s number finds the teacher, even when two share a name', async () => {
    await addTeacher(ctx, { name: 'خالد حسين' });
    const second = await addTeacher(ctx, { name: 'خالد حسين' });
    const { matricule } = ctx.get('SELECT matricule FROM teachers WHERE id = ?', [second]);

    await imported('الفصول', { ...classRow, 'معرف المعلم': matricule });

    expect(classes()).toMatchObject([{ teacher_id: second }]);
  });

  test('a teacher who is unknown or deleted, or no teacher at all, is refused', async () => {
    const gone = await addTeacher(ctx, { name: 'معلم سابق' });
    const { matricule } = ctx.get('SELECT matricule FROM teachers WHERE id = ?', [gone]);
    await ctx.invoke('teachers:delete', gone);

    expect(await imported('الفصول', { ...classRow, 'اسم المعلم': 'لا أحد' })).toEqual(
      refused('[الفصول] السطر 3: لم يتم العثور على معلم بالاسم "لا أحد".'),
    );
    expect(await imported('الفصول', { ...classRow, 'معرف المعلم': matricule })).toEqual(
      refused(`[الفصول] السطر 3: لم يتم العثور على معلم بالمعرف "${matricule}".`),
    );
    expect(await imported('الفصول', classRow)).toEqual(
      refused('[الفصول] السطر 3: معرف المعلم أو اسم المعلم مطلوب.'),
    );
    expect(classes()).toEqual([]);
  });
});

describe('a row with the number of an existing record', () => {
  const item = { 'اسم العنصر': 'كراسي', الفئة: 'أثاث', 'قيمة الوحدة': 30 };
  const donation = {
    النوع: 'مدخول',
    الفئة: 'نقدي',
    'نوع المدخول': 'تبرع',
    المبلغ: 100,
    التاريخ: '2026-10-05',
    'طريقة الدفع': 'نقدي',
  };
  // One record of each sheet, a correction of it, and the columns that show both.
  const cases = [
    {
      sheet: 'الطلاب',
      first: { 'الاسم واللقب': 'مريم سالم', الجنس: 'أنثى', العنوان: 'حي السلام' },
      correction: { 'الاسم واللقب': 'مريم بن سالم', الحالة: 'غير نشط' },
      sql: 'SELECT matricule, name, gender, address, status FROM students',
      before: ['S-0001', 'مريم سالم', 'Female', 'حي السلام', 'active'],
      after: ['S-0001', 'مريم بن سالم', 'Female', 'حي السلام', 'inactive'],
    },
    {
      sheet: 'المعلمون',
      first: { 'الاسم واللقب': 'خالد حسين', الجنس: 'ذكر', 'رقم الهوية': '01234567' },
      correction: { 'الاسم واللقب': 'خالد بن حسين', التخصص: 'تجويد' },
      sql: 'SELECT matricule, name, gender, national_id, specialization FROM teachers',
      before: ['T-0001', 'خالد حسين', 'Male', '01234567', null],
      after: ['T-0001', 'خالد بن حسين', 'Male', '01234567', 'تجويد'],
    },
    {
      sheet: 'المجموعات',
      first: { 'اسم المجموعة': 'مجموعة الصباح', الوصف: 'مراجعة', الفئة: 'رجال' },
      correction: { 'اسم المجموعة': 'مجموعة المساء', الفئة: 'رجال' },
      sql: 'SELECT matricule, name, description FROM groups',
      before: ['G-0001', 'مجموعة الصباح', 'مراجعة'],
      after: ['G-0001', 'مجموعة المساء', 'مراجعة'],
    },
    {
      sheet: 'المخزون',
      first: { ...item, الكمية: 10, 'موقع التخزين': 'القاعة' },
      correction: { ...item, الكمية: 12, 'قيمة الوحدة': 35 },
      sql: 'SELECT matricule, quantity, unit_value, total_value, location FROM inventory_items',
      before: ['INV-0001', 10, 30, 300, 'القاعة'],
      after: ['INV-0001', 12, 35, 420, 'القاعة'],
    },
    {
      sheet: 'العمليات المالية',
      number: 'الرقم التسلسلي',
      first: { ...donation, 'رقم الوصل': 'V-1' },
      correction: { ...donation, المبلغ: 80, الوصف: 'تبرع لشراء المصاحف' },
      sql: `SELECT t.matricule, t.amount, t.description, t.voucher_number, a.current_balance
            FROM transactions t JOIN accounts a ON a.id = t.account_id`,
      before: ['I-2026-001', 100, null, 'V-1', 100],
      after: ['I-2026-001', 80, 'تبرع لشراء المصاحف', 'V-1', 80],
    },
  ];

  describe.each(cases)('«$sheet»', ({ sheet, first, correction, sql, before, after, number }) => {
    const numbered = (matricule) => ({ [number || 'الرقم التعريفي']: matricule });
    const stored = () => ctx.all(sql).map((row) => Object.values(row));

    test('changes the filled cells of that record and keeps the rest', async () => {
      expect(await imported(sheet, first)).toEqual(accepted(1));
      expect(stored()).toEqual([before]);

      const [matricule] = before;
      expect(await imported(sheet, { ...numbered(matricule), ...correction })).toEqual(accepted(1));
      expect(stored()).toEqual([after]);
    });

    test('is refused when no record has that number', async () => {
      const result = await imported(sheet, { ...numbered('X-9999'), ...first });

      expect(result).toMatchObject({ successCount: 0, errorCount: 1 });
      expect(result.errors[0]).toContain('"X-9999"');
      expect(stored()).toEqual([]);
    });
  });

  test('a corrected transaction follows the rules of the income and expense screens', async () => {
    const sheet = 'العمليات المالية';
    await imported(sheet, { ...donation, 'رقم الوصل': 'V-1' }, { ...donation, 'رقم الوصل': 'V-2' });
    const corrected = (cells) =>
      imported(sheet, { 'الرقم التسلسلي': 'I-2026-002', ...donation, ...cells });

    expect(await corrected({ 'رقم الوصل': 'V-1' })).toEqual(
      refused(`[${sheet}] السطر 3: رقم الوصل موجود مسبقاً. الرجاء استخدام رقم آخر`),
    );
    expect((await corrected({ المبلغ: 600 })).errors[0]).toContain('500');
    ctx.run("UPDATE transactions SET voided_at = '2026-10-06' WHERE matricule = 'I-2026-002'");
    expect(await corrected({ المبلغ: 90 })).toEqual(
      refused(`[${sheet}] السطر 3: لا يمكن تعديل عملية ملغاة.`),
    );
    expect(ctx.accountBalance()).toBe(200);
  });
});

describe('the fees of the students sheet', () => {
  const billed = () =>
    ctx
      .all(
        `SELECT s.name, c.billing_month, c.amount FROM student_fee_charges c
         JOIN students s ON s.id = c.student_id ORDER BY s.name, c.billing_month`,
      )
      .map((row) => Object.values(row));
  const PAYS = { 'الاسم واللقب': 'مريم' };

  beforeEach(() => ctx.branchFees(60, 40));

  test('an imported student is billed at once, like one added by hand', async () => {
    await ctx.addStudent({ name: 'أحمد' });
    await imported('الطلاب', PAYS, { 'الاسم واللقب': 'هدى', 'فئة الرسوم': 'معفى' });

    expect(billed()).toEqual([
      ['أحمد', null, 60],
      ['أحمد', '2026-2027-10', 40],
      ['مريم', null, 60],
      ['مريم', '2026-2027-10', 40],
    ]);
  });

  test('a corrected phone number bills nothing again, another fee category does', async () => {
    await imported('الطلاب', PAYS);
    ctx.branchFees(60, 50); // applies from the next month

    await imported('الطلاب', { 'الرقم التعريفي': 'S-0001', ...PAYS, 'رقم الهاتف': 22123456 });
    expect(billed()).toEqual([
      ['مريم', null, 60],
      ['مريم', '2026-2027-10', 40],
    ]);

    await imported('الطلاب', { 'الرقم التعريفي': 'S-0001', ...PAYS, 'فئة الرسوم': 'معفى' });
    expect(billed()).toEqual([]);
  });
});

test('the same student, teacher (by identity number) or group twice is refused the second time', async () => {
  const twice = async (sheet, row) => {
    const { successCount, errors } = await importRows(ctx, sheet, row, row);
    return [successCount, ...errors];
  };

  expect(await twice('الطلاب', { 'الاسم واللقب': 'مريم سالم' })).toEqual([
    1,
    '[الطلاب] السطر 4: الطالب "مريم سالم" موجود بالفعل.',
  ]);
  expect(
    await twice('المعلمون', { 'الاسم واللقب': 'خالد حسين', 'رقم الهوية': '01234567' }),
  ).toEqual([1, '[المعلمون] السطر 4: المعلم برقم الهوية "01234567" موجود بالفعل.']);
  expect(await twice('المجموعات', { 'اسم المجموعة': 'مجموعة الصباح', الفئة: 'رجال' })).toEqual([
    1,
    '[المجموعات] السطر 4: المجموعة "مجموعة الصباح" موجودة بالفعل.',
  ]);
});
