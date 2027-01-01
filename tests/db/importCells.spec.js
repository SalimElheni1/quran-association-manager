// What import:excel makes of a cell, from real Excel files: dates and numbers the way Excel holds
// them, words the way people and the app itself write them, and a refusal in Arabic for the rest.
const { useFeeWorld } = require('./helpers/feeWorld');
const { importRows } = require('./helpers/importSheet');
const { registerImportHandlers } = require('../../src/main/handlers/importHandlers');

const ctx = useFeeWorld();

beforeAll(() => registerImportHandlers());

beforeEach(() => {
  ctx.today(2026, 10, 5);
  // What the class and attendance sheets refer to.
  ctx.run("INSERT INTO teachers (name, matricule) VALUES ('معلم', 'T-0901')");
  ctx.run("INSERT INTO classes (name, status) VALUES ('فصل أ', 'active')");
  ctx.run("INSERT INTO students (name, matricule, status) VALUES ('طالب', 'S-0901', 'active')");
});

// A complete row of each sheet, and the table it goes to.
const SHEETS = {
  الطلاب: { row: { 'الاسم واللقب': 'مريم' }, table: 'students' },
  المعلمون: { row: { 'الاسم واللقب': 'سالم' }, table: 'teachers' },
  الفصول: { row: { 'اسم الفصل': 'فصل ب', 'معرف المعلم': 'T-0901' }, table: 'classes' },
  المخزون: {
    row: { 'اسم العنصر': 'مصحف', الفئة: 'كتب', الكمية: 5, 'قيمة الوحدة': 10 },
    table: 'inventory_items',
  },
  الحضور: {
    row: {
      'الرقم التعريفي للطالب': 'S-0901',
      'اسم الفصل': 'فصل أ',
      التاريخ: '2026-10-05',
      الحالة: 'حاضر',
    },
    table: 'attendance',
  },
  المستخدمون: {
    row: {
      'اسم المستخدم': 'salma',
      'الاسم الأول': 'سلمى',
      اللقب: 'التونسي',
      الدور: 'محاسب',
      'نوع التوظيف': 'متطوع',
    },
    table: 'users',
  },
};

const importRow = (sheet, cells) => importRows(ctx, sheet, { ...SHEETS[sheet].row, ...cells });

/** The record made from a row with these cells, which must be accepted. */
async function imported(sheet, cells) {
  const { errors } = await importRow(sheet, cells);
  expect(errors).toEqual([]);
  return ctx.get(`SELECT * FROM ${SHEETS[sheet].table} ORDER BY rowid DESC LIMIT 1`);
}

/** Checks that a row with this cell is refused, saying why. */
async function expectRefusal(sheet, header, typed, expected) {
  const { successCount, errors } = await importRow(sheet, { [header]: typed });
  expect({ successCount, errors }).toEqual({
    successCount: 0,
    errors: [`[${sheet}] السطر 3: «${typed}» غير مقبول في عمود «${header}». ${expected}`],
  });
}

describe('dates', () => {
  const dateCell = new Date(Date.UTC(2015, 4, 10));

  test.each([
    ['الطلاب', 'تاريخ الميلاد', 'date_of_birth'],
    ['المعلمون', 'تاريخ الميلاد', 'date_of_birth'],
    ['الفصول', 'تاريخ البدء', 'start_date'],
    ['المخزون', 'تاريخ الاقتناء', 'acquisition_date'],
    ['الحضور', 'التاريخ', 'date'],
    ['المستخدمون', 'تاريخ البدء', 'start_date'],
  ])('«%s»: a date typed in Excel is stored as its day', async (sheet, header, column) => {
    expect((await imported(sheet, { [header]: dateCell }))[column]).toBe('2015-05-10');
  });

  test.each([['10/05/2015'], ['2015-05-10'], ['10-5-2015']])('«%s» as text', async (typed) => {
    const student = await imported('الطلاب', { 'تاريخ الميلاد': typed });
    expect(student.date_of_birth).toBe('2015-05-10');
  });

  test('anything else is refused, with the forms that are accepted', () =>
    expectRefusal(
      'الطلاب',
      'تاريخ الميلاد',
      'ماي 2015',
      'اكتبه سنة-شهر-يوم (2026-10-05) أو يوم/شهر/سنة (05/10/2026).',
    ));

  test('a date Excel made of a note is kept as its day', async () => {
    expect((await imported('الطلاب', { ملاحظات: dateCell })).notes).toBe('2015-05-10');
  });
});

describe('numbers', () => {
  // What Excel shows in both cells is 30 or «سالم التونسي».
  test('a formula and partly formatted text are read as what Excel shows', async () => {
    const item = await imported('المخزون', {
      'قيمة الوحدة': { formula: '300/10', result: 30 },
    });
    const student = await imported('الطلاب', {
      'الاسم واللقب': {
        richText: [{ text: 'سالم ', font: { bold: true } }, { text: 'التونسي' }],
      },
    });

    expect(item).toMatchObject({ quantity: 5, unit_value: 30, total_value: 150 });
    expect(student.name).toBe('سالم التونسي');
  });

  test('a phone or an identity number typed as a number keeps its digits', async () => {
    const numbers = { 'رقم الهاتف': 22123456, 'رقم الهوية': 12345678 };
    const student = await imported('الطلاب', numbers);
    const teacher = await imported('المعلمون', numbers);
    const user = await imported('المستخدمون', numbers);

    expect(student).toMatchObject({ contact_info: '22123456', national_id: '12345678' });
    expect(teacher).toMatchObject({ contact_info: '22123456', national_id: '12345678' });
    expect(user).toMatchObject({ phone_number: '22123456', national_id: '12345678' });

    // The student form checks the 8 digits at every save.
    const fields = Object.fromEntries(
      Object.entries(student).filter(([, value]) => value !== null),
    );
    await ctx.invoke('students:update', student.id, { ...fields, classIds: [] });
  });

  test('a quantity typed as text is added to the stock, and refused when it is not a number', async () => {
    await importRow('المخزون', { الكمية: 10 });
    expect(await imported('المخزون', { الكمية: '5' })).toMatchObject({
      quantity: 15,
      total_value: 150,
    });

    await expectRefusal('المخزون', 'الكمية', 'خمسة', 'اكتب عدداً صحيحاً.');
  });
});

describe('words', () => {
  test.each([
    // As people type them.
    ['الطلاب', 'الحالة', 'نشط ', { status: 'active' }],
    ['الطلاب', 'الجنس', 'انثى', { gender: 'Female' }],
    // As the forms, the template or the exports show them.
    ['الطلاب', 'فئة الرسوم', 'معفى', { fee_category: 'EXEMPT' }],
    ['الطلاب', 'الحالة الاجتماعية (راشد)', 'متزوجة', { civil_status: 'Married' }],
    ['الحضور', 'الحالة', 'متأخر', { status: 'late' }],
    ['الفصول', 'الحالة', 'منتهي', { status: 'completed' }],
    ['الفصول', 'الجنس', 'الكل', { gender: 'all' }],
    ['المستخدمون', 'نوع التوظيف', 'بعقد', { employment_type: 'contract' }],
    ['المستخدمون', 'الحالة', 'غير نشط', { status: 'inactive' }],
    ['المستخدمون', 'الحالة الاجتماعية', 'أعزب/عزباء', { civil_status: 'Single' }],
    // As the database holds them.
    ['الطلاب', 'فئة الرسوم', 'SPONSORED', { fee_category: 'SPONSORED' }],
    ['الفصول', 'الحالة', 'completed', { status: 'completed' }],
  ])('«%s», %s: «%s» is known', async (sheet, header, typed, stored) => {
    expect(await imported(sheet, { [header]: typed })).toMatchObject(stored);
  });

  test.each([
    ['مدير النظام', 'Superadmin'],
    ['الهيئة المديرة', 'Administrator'],
    ['مسؤول مالي', 'FinanceManager'],
    ['مشرف حصص', 'SessionSupervisor'],
  ])('the role «%s» of the users screen', async (typed, role) => {
    const { id } = await imported('المستخدمون', { الدور: typed });
    const roles = ctx.all(
      'SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?',
      [id],
    );
    expect(roles).toEqual([{ name: role }]);
  });

  test.each([
    ['الطلاب', 'الجنس', 'بنت', 'ذكر، أنثى'],
    ['الطلاب', 'فئة الرسوم', 'يتيم', 'يستطيع الدفع، مكفول، معفى من الرسوم'],
    ['الفصول', 'الحالة', 'مفتوح', 'قيد الانتظار، نشط، منتهي'],
    ['الفصول', 'الجنس', 'شباب', 'رجال، نساء، أطفال، مختلط'],
    ['الحضور', 'الحالة', 'مريض', 'حاضر، غائب، متأخر'],
  ])(
    '«%s», %s: «%s» is refused, with the words that are accepted',
    async (sheet, header, typed, words) =>
      expectRefusal(sheet, header, typed, `الكلمات المقبولة: ${words}.`),
  );
});

describe('the schedule of a class', () => {
  const HEADER = 'الجدول الزمني';
  const schedule = async (typed) =>
    JSON.parse((await imported('الفصول', { [HEADER]: typed })).schedule);

  test.each([
    ['in words', 'الإثنين 08:00-10:00; الأربعاء 9:00 - 11:00'],
    ['without the hamza, on two lines', 'الاثنين 08:00-10:00\nالاربعاء 9:00-11:00'],
    ['as the classes page shows it', 'الإثنين: 08:00-10:00 | الأربعاء: 9:00-11:00'],
    ['in English', 'Monday 08:00-10:00; wednesday 9:00-11:00'],
    [
      'as the database holds it',
      '[{"day":"Monday","time":"08:00-10:00"},{"day":"Wednesday","time":"9:00-11:00"}]',
    ],
  ])('%s', async (_how, typed) => {
    expect(await schedule(typed)).toEqual([
      { day: 'Monday', time: '08:00-10:00' },
      { day: 'Wednesday', time: '9:00-11:00' },
    ]);
  });

  test('with the prayer times the class form offers', async () => {
    expect(await schedule('السبت بعد صلاة العصر; الأحد بعد صلاة المغرب')).toEqual([
      { day: 'Saturday', time: 'بعد صلاة العصر' },
      { day: 'Sunday', time: 'بعد صلاة المغرب' },
    ]);
  });

  // The class form could not show it.
  test.each([
    ['السبت من 8 إلى 10'],
    ['الإثنين 08:00-10:00; الأربعاء صباحاً'],
    ['كل يوم 08:00-10:00'],
    ['[{"day":"Lundi","time":"08:00-10:00"}]'],
    ['[8, 10]'],
  ])('«%s» is refused whole', async (typed) =>
    expectRefusal('الفصول', HEADER, typed, 'اكتبه مثل: الإثنين 08:00-10:00; السبت بعد صلاة العصر.'),
  );
});
