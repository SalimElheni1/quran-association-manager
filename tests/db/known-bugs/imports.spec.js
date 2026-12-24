// Bugs found by the release 1.5.0 review (docs/dev/review-2026-12-release-1.5.0.md), not fixed
// yet. Each test describes the right behaviour and is marked `test.failing`: Jest reports it as
// failed once the bug is fixed. Then change `test.failing` to `test` and move it to the spec of
// its feature.
const path = require('path');
const { dialog } = require('electron');
const { useFeeWorld } = require('../helpers/feeWorld');
const { importRows: importSheetRows } = require('../helpers/importSheet');
const { registerAttendanceHandlers } = require('../../../src/main/handlers/attendanceHandlers');
const { registerImportHandlers } = require('../../../src/main/handlers/importHandlers');
const { registerInventoryHandlers } = require('../../../src/main/handlers/inventoryHandlers');
const { registerTeacherHandlers } = require('../../../src/main/handlers/teacherHandlers');
const { registerUserHandlers } = require('../../../src/main/handlers/userHandlers');

const ctx = useFeeWorld();

beforeAll(() => {
  registerAttendanceHandlers();
  registerImportHandlers();
  registerInventoryHandlers();
  registerTeacherHandlers();
  registerUserHandlers();
});

beforeEach(() => {
  ctx.today(2026, 10, 5);
  ctx.expectErrorLogs();
  // What the class and attendance sheets refer to.
  ctx.run("INSERT INTO teachers (name, matricule) VALUES ('معلم', 'T-0901')");
  ctx.run(
    `INSERT INTO classes (name, status, teacher_id)
     VALUES ('فصل أ', 'active', (SELECT id FROM teachers WHERE matricule = 'T-0901'))`,
  );
  ctx.run("INSERT INTO students (name, matricule, status) VALUES ('طالب', 'S-0901', 'active')");
});

const importRows = (sheetName, ...rows) => importSheetRows(ctx, sheetName, ...rows);

// A date typed in Excel: the cell holds a date, not text.
const dateCell = new Date(Date.UTC(2015, 4, 10));

describe('finding 13: a cell that holds a real Excel date', () => {
  test.failing.each([
    ['الطلاب', { 'الاسم واللقب': 'مريم', 'تاريخ الميلاد': dateCell }, 'students.date_of_birth'],
    ['المعلمون', { 'الاسم واللقب': 'سالم', 'تاريخ الميلاد': dateCell }, 'teachers.date_of_birth'],
    [
      'الفصول',
      { 'اسم الفصل': 'فصل ب', 'معرف المعلم': 'T-0901', 'تاريخ البدء': dateCell },
      'classes.start_date',
    ],
    [
      'المخزون',
      {
        'اسم العنصر': 'مصحف',
        الفئة: 'كتب',
        الكمية: 5,
        'قيمة الوحدة': 10,
        'تاريخ الاقتناء': dateCell,
      },
      'inventory_items.acquisition_date',
    ],
    [
      'الحضور',
      {
        'الرقم التعريفي للطالب': 'S-0901',
        'اسم الفصل': 'فصل أ',
        التاريخ: dateCell,
        الحالة: 'حاضر',
      },
      'attendance.date',
    ],
    [
      'المستخدمون',
      {
        'اسم المستخدم': 'salma',
        'الاسم الأول': 'سلمى',
        اللقب: 'التونسي',
        الدور: 'محاسب',
        'نوع التوظيف': 'volunteer',
        'تاريخ البدء': dateCell,
      },
      'users.start_date',
    ],
  ])('is imported from the sheet «%s»', async (sheetName, row, stored) => {
    const result = await importRows(sheetName, row);
    expect(result.errors).toEqual([]);

    const [table, column] = stored.split('.');
    expect(ctx.get(`SELECT ${column} AS date FROM ${table} ORDER BY rowid DESC LIMIT 1`)).toEqual({
      date: '2015-05-10',
    });
  });
});

describe('finding 13: a cell that holds a formula or partly formatted text', () => {
  // What Excel shows in both cells is 30 or «سالم التونسي».
  test.failing('is read as the value Excel shows', async () => {
    const formula = await importRows('المخزون', {
      'اسم العنصر': 'كراسي',
      الفئة: 'أثاث',
      الكمية: 10,
      'قيمة الوحدة': { formula: '300/10', result: 30 },
    });
    const formatted = await importRows('الطلاب', {
      'الاسم واللقب': {
        richText: [{ text: 'سالم ', font: { bold: true } }, { text: 'التونسي' }],
      },
    });

    expect([...formula.errors, ...formatted.errors]).toEqual([]);
    expect(ctx.get('SELECT unit_value FROM inventory_items')).toEqual({ unit_value: 30 });
    expect(ctx.get('SELECT name FROM students ORDER BY id DESC LIMIT 1')).toEqual({
      name: 'سالم التونسي',
    });
  });
});

describe('finding 14: a phone or an identity number that Excel holds as a number', () => {
  test.failing('is stored as typed, for students, teachers and users', async () => {
    const numbers = { 'رقم الهاتف': 22123456, 'رقم الهوية': 12345678 };
    await importRows('الطلاب', { 'الاسم واللقب': 'مريم', ...numbers });
    await importRows('المعلمون', { 'الاسم واللقب': 'سالم', ...numbers });
    await importRows('المستخدمون', {
      'اسم المستخدم': 'salma',
      'الاسم الأول': 'سلمى',
      اللقب: 'التونسي',
      الدور: 'محاسب',
      'نوع التوظيف': 'volunteer',
      ...numbers,
    });

    const asTyped = { phone: '22123456', cin: '12345678' };
    const last = (table, phone) =>
      ctx.get(
        `SELECT ${phone} AS phone, national_id AS cin FROM ${table} ORDER BY id DESC LIMIT 1`,
      );
    expect({
      student: last('students', 'contact_info'),
      teacher: last('teachers', 'contact_info'),
      user: last('users', 'phone_number'),
    }).toEqual({ student: asTyped, teacher: asTyped, user: asTyped });
  });

  test.failing('does not stop the student from being saved afterwards', async () => {
    await importRows('الطلاب', {
      'الاسم واللقب': 'مريم',
      الجنس: 'أنثى',
      'تاريخ الميلاد': '2015-05-10',
      'رقم الهاتف': 22123456,
    });
    const { id } = ctx.get("SELECT id FROM students WHERE name = 'مريم'");
    const student = await ctx.invoke('students:getById', id);
    const fields = Object.fromEntries(
      Object.entries(student).filter(
        ([key, value]) => value !== null && !['classes', 'surahs', 'hizbs'].includes(key),
      ),
    );

    const saved = await ctx.invoke('students:update', id, { ...fields, classIds: [] }).then(
      () => 'saved',
      (error) => error.message,
    );
    expect(saved).toBe('saved');
  });
});

test.failing('finding 15: a quantity typed as text is added to the stock', async () => {
  const item = { 'اسم العنصر': 'مصحف', الفئة: 'كتب', 'قيمة الوحدة': 15 };
  await importRows('المخزون', { ...item, الكمية: 10 });
  await importRows('المخزون', { ...item, الكمية: '5' });

  expect(ctx.get('SELECT quantity, total_value FROM inventory_items')).toEqual({
    quantity: 15,
    total_value: 225,
  });
});

describe('finding 24: words and dates the import does not expect', () => {
  const imported = () => ctx.get("SELECT * FROM students WHERE name = 'مريم'");

  test.failing('a space after the status does not make a new status', async () => {
    await importRows('الطلاب', { 'الاسم واللقب': 'مريم', الحالة: 'نشط ' });
    expect(imported().status).toBe('active');
  });

  test.failing('«معفى», the word the fees screen shows, makes the student exempt', async () => {
    await importRows('الطلاب', { 'الاسم واللقب': 'مريم', 'فئة الرسوم': 'معفى' });
    expect(imported()?.fee_category).toBe('EXEMPT');
  });

  test.failing('«متأخر», the word the attendance page shows, is recorded as late', async () => {
    const row = { 'الرقم التعريفي للطالب': 'S-0901', 'اسم الفصل': 'فصل أ' };
    await importRows('الحضور', { ...row, التاريخ: '2026-10-05', الحالة: 'متأخر' });
    expect(ctx.all('SELECT status FROM attendance')).toEqual([{ status: 'late' }]);
  });

  test.failing('an unknown gender is not stored', async () => {
    await importRows('الطلاب', { 'الاسم واللقب': 'مريم', الجنس: 'بنت' });
    expect(['Female', null, undefined]).toContain(imported()?.gender);
  });

  test.failing('a date typed as day/month/year is not stored as typed', async () => {
    await importRows('الطلاب', { 'الاسم واللقب': 'مريم', 'تاريخ الميلاد': '05/10/2012' });
    expect(['2012-10-05', null, undefined]).toContain(imported()?.date_of_birth);
  });
});

test.failing('finding 25: the attendance page gives its import template', async () => {
  jest
    .spyOn(dialog, 'showSaveDialog')
    .mockResolvedValue({ canceled: false, filePath: path.join(ctx.dir, 'attendance.xlsx') });

  const result = await ctx.invoke('generate-import-template', { sheetName: 'الحضور' });

  dialog.showSaveDialog.mockRestore();
  expect(result).toEqual({ success: true });
});

test.failing('finding 31: an imported student is billed like one added by hand', async () => {
  ctx.branchFees(0, 40);
  const byHand = await ctx.addStudent({ name: 'أحمد' });
  await importRows('الطلاب', { 'الاسم واللقب': 'مريم', الجنس: 'أنثى', الحالة: 'نشط' });
  const { id } = ctx.get("SELECT id FROM students WHERE name = 'مريم'");

  expect(ctx.billedMonths(byHand)).toEqual(['2026-2027-10']);
  expect(ctx.billedMonths(id)).toEqual(['2026-2027-10']);
});

// The template has a column for the record's number in these two sheets as well, but the import
// does not read it there.
describe('finding 33: a corrected row that holds the number of its record', () => {
  test.failing('does not record the money a second time', async () => {
    const donation = {
      النوع: 'مدخول',
      الفئة: 'التبرعات النقدية',
      'نوع الوصل': 'تبرع',
      المبلغ: 100,
      التاريخ: '2026-10-05',
      'طريقة الدفع': 'نقدي',
    };
    await importRows('العمليات المالية', donation);
    const { matricule } = ctx.get('SELECT matricule FROM transactions');

    await importRows('العمليات المالية', {
      'الرقم التسلسلي': matricule,
      ...donation,
      الوصف: 'تبرع لشراء المصاحف',
    });

    expect(ctx.accountBalance()).toBe(100);
  });

  test.failing('does not add the quantity to the stock again', async () => {
    const item = { 'اسم العنصر': 'كراسي', الفئة: 'أثاث', الكمية: 10, 'قيمة الوحدة': 30 };
    await importRows('المخزون', item);
    const { matricule } = ctx.get('SELECT matricule FROM inventory_items');

    await importRows('المخزون', { 'الرقم التعريفي': matricule, ...item, 'قيمة الوحدة': 35 });

    expect(ctx.get('SELECT quantity FROM inventory_items')).toEqual({ quantity: 10 });
  });
});
