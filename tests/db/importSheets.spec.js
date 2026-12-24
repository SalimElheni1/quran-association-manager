// import:excel, sheet by sheet, against a real database: the template the app hands out is
// accepted as it is, a class is read the way a person writes it, and a row holding the number of
// an existing record changes that record only.
const path = require('path');
const { useRealDb } = require('./helpers/realDb');
const { importRows } = require('./helpers/importSheet');
const { addTeacher } = require('./helpers/fixtures');
const { generateExcelTemplate } = require('../../src/main/exportManager');
const { registerImportHandlers } = require('../../src/main/handlers/importHandlers');
const { registerTeacherHandlers } = require('../../src/main/handlers/teacherHandlers');

const ctx = useRealDb({ register: [registerImportHandlers, registerTeacherHandlers] });

beforeEach(() => ctx.resetDatabase());

const accepted = (count) => ({ successCount: count, errorCount: 0, errors: [] });
const refused = (message) => ({ successCount: 0, errorCount: 1, errors: [message] });

/** The numbers and errors of an import, without the rest of what it returns. */
const counts = ({ successCount, errorCount, errors }) => ({ successCount, errorCount, errors });
const imported = async (sheetName, ...rows) => counts(await importRows(ctx, sheetName, ...rows));

test('the example rows of the app’s own template are accepted, sheet after sheet', async () => {
  const file = path.join(ctx.dir, 'template.xlsx');
  await generateExcelTemplate(file, {});

  const results = {};
  // The class of the template belongs to one of its teachers.
  for (const sheet of [
    'المعلمون',
    'الطلاب',
    'المستخدمون',
    'الفصول',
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
    المجموعات: accepted(2),
    المخزون: accepted(2),
    'العمليات المالية': accepted(4),
  });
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
      refused('[الفصول] Row 3: لم يتم العثور على معلم بالاسم "لا أحد".'),
    );
    expect(await imported('الفصول', { ...classRow, 'معرف المعلم': matricule })).toEqual(
      refused(`[الفصول] Row 3: لم يتم العثور على معلم بالمعرف "${matricule}".`),
    );
    expect(await imported('الفصول', classRow)).toEqual(
      refused('[الفصول] Row 3: معرف المعلم أو اسم المعلم مطلوب.'),
    );
    expect(classes()).toEqual([]);
  });
});

describe('a row with the number of an existing record', () => {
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
  ];

  describe.each(cases)('«$sheet»', ({ sheet, first, correction, sql, before, after }) => {
    const stored = () => ctx.all(sql).map((row) => Object.values(row));

    test('changes the filled cells of that record and keeps the rest', async () => {
      expect(await imported(sheet, first)).toEqual(accepted(1));
      expect(stored()).toEqual([before]);

      const [matricule] = before;
      expect(await imported(sheet, { 'الرقم التعريفي': matricule, ...correction })).toEqual(
        accepted(1),
      );
      expect(stored()).toEqual([after]);
    });

    test('is refused when no record has that number', async () => {
      const result = await imported(sheet, { 'الرقم التعريفي': 'X-9999', ...first });

      expect(result).toMatchObject({ successCount: 0, errorCount: 1 });
      expect(result.errors[0]).toContain('"X-9999"');
      expect(stored()).toEqual([]);
    });
  });
});

test('the same student, teacher (by identity number) or group twice is refused the second time', async () => {
  const twice = async (sheet, row) => {
    const { successCount, errors } = await importRows(ctx, sheet, row, row);
    return [successCount, ...errors];
  };

  expect(await twice('الطلاب', { 'الاسم واللقب': 'مريم سالم' })).toEqual([
    1,
    '[الطلاب] Row 4: الطالب "مريم سالم" موجود بالفعل.',
  ]);
  expect(
    await twice('المعلمون', { 'الاسم واللقب': 'خالد حسين', 'رقم الهوية': '01234567' }),
  ).toEqual([1, '[المعلمون] Row 4: المعلم برقم الهوية "01234567" موجود بالفعل.']);
  expect(await twice('المجموعات', { 'اسم المجموعة': 'مجموعة الصباح', الفئة: 'رجال' })).toEqual([
    1,
    '[المجموعات] Row 4: المجموعة "مجموعة الصباح" موجودة بالفعل.',
  ]);
});
