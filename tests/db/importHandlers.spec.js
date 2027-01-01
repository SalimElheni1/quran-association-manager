// import:excel against a real database and real Excel files: a sheet is only imported by a user
// holding the roles of the channel that writes its records, the users sheet cannot hand out
// unknown roles or take the last Superadmin's role away, and the transactions sheet is recorded
// with the rules of the income and expense screens.
const path = require('path');
const ExcelJS = require('exceljs');
const { useRealDb } = require('./helpers/realDb');
const { registerFinancialHandlers } = require('../../src/main/handlers/financialHandlers');
const { registerImportHandlers } = require('../../src/main/handlers/importHandlers');
const sessionManager = require('../../src/main/sessionManager');

const ctx = useRealDb({ register: [registerImportHandlers, registerFinancialHandlers] });

const USER_HEADERS = [
  'اسم المستخدم',
  'الاسم الأول',
  'اللقب',
  'الدور',
  'نوع التوظيف',
  'الرقم التعريفي',
];
const STUDENT_HEADERS = ['الاسم واللقب', 'الجنس'];

let fileCounter = 0;

/** Writes an .xlsx with one sheet: a title row, the header row, then the data rows. */
async function workbook(sheetName, headers, rows) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(sheetName);
  sheet.addRow([sheetName]);
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(headers.map((header) => row[header] ?? null)));
  const file = path.join(ctx.dir, `import-${++fileCounter}.xlsx`);
  await book.xlsx.writeFile(file);
  return file;
}

const userCount = () => ctx.get('SELECT count(*) AS n FROM users').n;
const rolesOf = (userId) =>
  ctx
    .all(
      'SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?',
      [userId],
    )
    .map((r) => r.name)
    .sort();

beforeEach(async () => {
  await ctx.resetDatabase();
  ctx.run("UPDATE users SET status = 'active' WHERE id = ?", [ctx.user.id]);
});

describe('import:excel: each sheet needs the roles of its own write channel', () => {
  const newSuperadmin = {
    'اسم المستخدم': 'intruder',
    'الاسم الأول': 'Intruder',
    اللقب: 'X',
    الدور: 'Superadmin',
    'نوع التوظيف': 'volunteer',
  };

  test('a FinanceManager cannot import users (no account is created)', async () => {
    const file = await workbook('المستخدمون', USER_HEADERS, [newSuperadmin]);
    const before = userCount();

    const result = await ctx.invokeAs(['FinanceManager'], 'import:excel', file, ['المستخدمون']);

    expect(result).toEqual({ success: false, message: 'ليست لديك صلاحية استيراد: المستخدمون.' });
    expect(userCount()).toBe(before);
  });

  test('an Administrator cannot import users either', async () => {
    const file = await workbook('المستخدمون', USER_HEADERS, [newSuperadmin]);

    const result = await ctx.invokeAs(['Administrator'], 'import:excel', file, ['المستخدمين']);

    expect(result.success).toBe(false);
    expect(ctx.get("SELECT id FROM users WHERE username = 'intruder'")).toBeUndefined();
  });

  test('a FinanceManager cannot import students', async () => {
    const file = await workbook('الطلاب', STUDENT_HEADERS, [{ 'الاسم واللقب': 'طالب مستورد' }]);

    const result = await ctx.invokeAs(['FinanceManager'], 'import:excel', file, ['الطلاب']);

    expect(result).toEqual({ success: false, message: 'ليست لديك صلاحية استيراد: الطلاب.' });
    expect(ctx.get('SELECT count(*) AS n FROM students').n).toBe(0);
  });

  test('an Administrator imports students', async () => {
    const file = await workbook('الطلاب', STUDENT_HEADERS, [{ 'الاسم واللقب': 'طالب مستورد' }]);

    const result = await ctx.invokeAs(['Administrator'], 'import:excel', file, ['الطلاب']);

    expect(result.success).toBe(true);
    expect(result.data.successCount).toBe(1);
    expect(ctx.get('SELECT name FROM students').name).toBe('طالب مستورد');
  });

  test('a call without a sheet list imports nothing', async () => {
    const file = await workbook('الطلاب', STUDENT_HEADERS, [{ 'الاسم واللقب': 'طالب' }]);

    const result = await ctx.invoke('import:excel', file, []);

    expect(result.success).toBe(false);
    expect(ctx.get('SELECT count(*) AS n FROM students').n).toBe(0);
  });
});

describe('import:excel: the users sheet (Superadmin)', () => {
  test('creates the account with a random 10-character password', async () => {
    const file = await workbook('المستخدمون', USER_HEADERS, [
      {
        'اسم المستخدم': 'amina',
        'الاسم الأول': 'Amina',
        اللقب: 'B',
        الدور: 'محاسب',
        'نوع التوظيف': 'volunteer',
      },
    ]);

    const result = await ctx.invoke('import:excel', file, ['المستخدمون']);

    expect(result.data.errors).toEqual([]);
    const [created] = result.data.newUsers;
    expect(created.username).toBe('amina');
    expect(created.password).toMatch(/^[a-zA-Z2-9]{10}$/);
    const user = ctx.get("SELECT id FROM users WHERE username = 'amina'");
    expect(rolesOf(user.id)).toEqual(['FinanceManager']);
  });

  test('refuses an unknown role and leaves the existing roles alone', async () => {
    const matricule = ctx.get('SELECT matricule FROM users WHERE id = ?', [ctx.user.id]).matricule;
    ctx.run(
      "INSERT INTO users (username, password, first_name, last_name, matricule) VALUES ('sami', 'x', 'Sami', 'K', 'U-0900')",
    );
    const sami = ctx.get("SELECT id FROM users WHERE username = 'sami'");
    ctx.run(
      "INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = 'SessionSupervisor'",
      [sami.id],
    );
    const file = await workbook('المستخدمون', USER_HEADERS, [
      {
        'اسم المستخدم': 'sami',
        'الاسم الأول': 'Sami',
        اللقب: 'K',
        الدور: 'Owner',
        'نوع التوظيف': 'volunteer',
        'الرقم التعريفي': 'U-0900',
      },
    ]);

    const result = await ctx.invoke('import:excel', file, ['المستخدمون']);

    expect(result.data.errors).toEqual(['[المستخدمون] السطر 3: الدور "Owner" غير معروف.']);
    expect(rolesOf(sami.id)).toEqual(['SessionSupervisor']);
    expect(matricule).toBeTruthy();
  });

  test("cannot take the last active Superadmin's role away", async () => {
    const { matricule } = ctx.get('SELECT matricule FROM users WHERE id = ?', [ctx.user.id]);
    const file = await workbook('المستخدمون', USER_HEADERS, [
      {
        'اسم المستخدم': 'test-admin',
        'الاسم الأول': 'Super',
        اللقب: 'Admin',
        الدور: 'Administrator',
        'نوع التوظيف': 'volunteer',
        'الرقم التعريفي': matricule,
      },
    ]);

    const result = await ctx.invoke('import:excel', file, ['المستخدمون']);

    expect(result.data.successCount).toBe(0);
    expect(result.data.errors[0]).toContain('آخر مدير نظام');
    expect(rolesOf(ctx.user.id)).toEqual(['Superadmin']);
  });
});

describe('import:excel: the transactions sheet', () => {
  const TRANSACTION_HEADERS = [
    'النوع',
    'الفئة',
    'نوع المدخول',
    'المبلغ',
    'التاريخ',
    'الوصف',
    'طريقة الدفع',
    'رقم الشيك',
    'رقم الوصل',
    'اسم الشخص',
  ];

  test('an imported income is numbered after the highest number of the year, whatever the type of the row holding it', async () => {
    // I-2026-002 was an income corrected into an expense: it keeps its number.
    ctx.run(
      `INSERT INTO transactions
         (matricule, type, category, amount, transaction_date, payment_method, voucher_number, account_id)
       VALUES ('I-2026-001', 'INCOME', 'التبرعات النقدية', 10, '2026-10-01', 'CASH', 'V-1', 1),
              ('I-2026-002', 'EXPENSE', 'نفقات متنوعة', 10, '2026-10-01', 'CASH', 'V-2', 1)`,
    );
    const file = await workbook('العمليات المالية', TRANSACTION_HEADERS, [
      {
        النوع: 'مدخول',
        الفئة: 'نقدي',
        'نوع المدخول': 'تبرع',
        المبلغ: 50,
        التاريخ: '2026-10-05',
        'طريقة الدفع': 'نقدي',
        'رقم الوصل': 'IMP-1',
      },
    ]);

    const result = await ctx.invoke('import:excel', file, ['العمليات المالية']);

    expect(result.data).toMatchObject({ successCount: 1, errors: [] });
    expect(ctx.get("SELECT matricule FROM transactions WHERE voucher_number = 'IMP-1'")).toEqual({
      matricule: 'I-2026-003',
    });
  });

  // A FinanceManager other than the test user, importing from its own window.
  async function importAsFinanceManager(file) {
    const { lastInsertRowid } = ctx.run(
      `INSERT INTO users (username, password, first_name, last_name, matricule)
       VALUES ('finance', 'not-a-real-hash', 'مسؤول', 'المالية', 'U-0002')`,
    );
    const userId = Number(lastInsertRowid);
    const sender = { id: 9001 };
    sessionManager.createSession(
      sender,
      { id: userId, username: 'finance', roles: ['FinanceManager'] },
      null,
    );
    const importExcel = require('electron').__handlers.get('import:excel');
    const result = await importExcel({ sender }, file, ['العمليات المالية']);
    return { userId, result };
  }

  const imported = () =>
    ctx.all(
      `SELECT voucher_number, type, amount, typeof(amount) AS amount_type, transaction_date,
              payment_method, category, receipt_type, requires_dual_signature, created_by_user_id
       FROM transactions ORDER BY id`,
    );
  const balance = () =>
    ctx.get('SELECT current_balance FROM accounts WHERE id = 1').current_balance;

  test('each row is read the way it was typed and recorded with the rules of the income and expense screens', async () => {
    const income = { النوع: 'مدخول', الفئة: 'نقدي', 'طريقة الدفع': 'نقدي' };
    const expense = { النوع: 'مصروف', الفئة: 'نفقات متنوعة', 'طريقة الدفع': 'نقدي' };
    const donation = { ...income, 'نوع المدخول': 'تبرع' };
    const file = await workbook('العمليات المالية', TRANSACTION_HEADERS, [
      // Row 3: a date cell, as Excel stores a typed date.
      { ...donation, المبلغ: 100, التاريخ: new Date(Date.UTC(2026, 9, 5)), 'رقم الوصل': 'IMP-1' },
      // Row 4: a date typed day/month/year.
      { ...expense, المبلغ: 20, التاريخ: '31/10/2026', 'رقم الوصل': 'IMP-2' },
      // Row 5: an amount typed with a decimal comma.
      { ...expense, المبلغ: '12,500', التاريخ: '2026-10-09', 'رقم الوصل': 'IMP-3' },
      // Rows 6 and 7: no voucher number: a receipt number for the income, a payment one for the expense.
      { ...donation, المبلغ: 50, التاريخ: '2026-10-05' },
      { ...expense, المبلغ: 30, التاريخ: '2026-10-06', 'طريقة الدفع': 'تحويل' },
      // Row 8: another income type the form offers.
      {
        ...donation,
        'نوع المدخول': 'انخراط',
        المبلغ: 10,
        التاريخ: '2026-10-07',
        'رقم الوصل': 'IMP-4',
      },
      // Row 9: an in-kind donation has no payment method and no income type.
      {
        النوع: 'مدخول',
        الفئة: 'عيني',
        'نوع المدخول': 'تبرع',
        المبلغ: 900,
        التاريخ: '2026-10-08',
        الوصف: 'ثلاثون مصحفاً',
        'رقم الوصل': 'IMP-5',
      },
      // Rows 10 to 17 are refused.
      { ...donation, المبلغ: -15, التاريخ: '2026-10-08', 'رقم الوصل': 'IMP-6' },
      { ...donation, المبلغ: 600, التاريخ: '2026-10-08', 'رقم الوصل': 'IMP-7' },
      {
        ...donation,
        'نوع المدخول': 'زكاة',
        المبلغ: 10,
        التاريخ: '2026-10-08',
        'رقم الوصل': 'IMP-8',
      },
      {
        ...expense,
        الفئة: 'التبرعات النقدية',
        المبلغ: 10,
        التاريخ: '2026-10-08',
        'رقم الوصل': 'IMP-9',
      },
      { ...donation, المبلغ: 10, التاريخ: '2026-13-40', 'رقم الوصل': 'IMP-10' },
      {
        ...donation,
        المبلغ: 700,
        التاريخ: '2026-10-08',
        'طريقة الدفع': 'شيك',
        'رقم الوصل': 'IMP-11',
      },
      { ...income, المبلغ: 10, التاريخ: '2026-10-08', 'رقم الوصل': 'IMP-12' },
      { ...donation, الفئة: 'هبات', المبلغ: 10, التاريخ: '2026-10-08', 'رقم الوصل': 'IMP-13' },
    ]);

    const { userId, result } = await importAsFinanceManager(file);

    expect(result.success).toBe(true);
    expect(result.data.successCount).toBe(7);
    expect(result.data.errors).toEqual([
      expect.stringMatching(/^\[العمليات المالية\] السطر 10: .*المبلغ يجب أن يكون موجباً/),
      expect.stringMatching(/^\[العمليات المالية\] السطر 11: .*المبالغ التي تتجاوز 500 دينار/),
      expect.stringMatching(/^\[العمليات المالية\] السطر 12: نوع المدخول غير صالح.*انخراط/),
      expect.stringMatching(/^\[العمليات المالية\] السطر 13: الفئة "التبرعات النقدية" غير موجودة/),
      expect.stringMatching(/^\[العمليات المالية\] السطر 14: التاريخ «2026-13-40» غير صالح/),
      expect.stringMatching(/^\[العمليات المالية\] السطر 15: .*رقم الشيك مطلوب/),
      expect.stringMatching(/^\[العمليات المالية\] السطر 16: نوع المدخول مطلوب/),
      expect.stringMatching(/^\[العمليات المالية\] السطر 17: الفئة "هبات" .*: نقدي, عيني$/),
    ]);

    const by = (field, value) => ({ [field]: value, created_by_user_id: userId });
    expect(imported()).toEqual([
      expect.objectContaining({ ...by('voucher_number', 'IMP-1'), transaction_date: '2026-10-05' }),
      expect.objectContaining({ ...by('voucher_number', 'IMP-2'), transaction_date: '2026-10-31' }),
      expect.objectContaining({ ...by('amount', 12.5), amount_type: 'real' }),
      expect.objectContaining({ ...by('voucher_number', 'R-2026-0001'), type: 'INCOME' }),
      expect.objectContaining({ ...by('voucher_number', 'P-2026-0001'), type: 'EXPENSE' }),
      expect.objectContaining({ ...by('voucher_number', 'IMP-4'), receipt_type: 'انخراط' }),
      expect.objectContaining({
        ...by('voucher_number', 'IMP-5'),
        category: 'التبرعات العينية',
        receipt_type: null,
        payment_method: null,
        requires_dual_signature: 0,
      }),
    ]);
    expect(balance()).toBe(997.5);
  });

  test('every income type of the form is accepted, and the dashboard counts each on its own', async () => {
    const types = ['تبرع', 'انخراط', 'ترسيم شهري', 'نشاط'];
    const file = await workbook(
      'العمليات المالية',
      TRANSACTION_HEADERS,
      types.map((type, index) => ({
        النوع: 'مدخول',
        الفئة: 'نقدي',
        'نوع المدخول': type,
        المبلغ: 10 * (index + 1),
        التاريخ: '2026-10-05',
        'طريقة الدفع': 'نقدي',
        'رقم الوصل': `TYPE-${index}`,
      })),
    );

    const { result } = await importAsFinanceManager(file);

    expect(result.data).toMatchObject({ successCount: 4, errors: [] });
    const summary = await ctx.invoke('financial:get-summary', {
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    });
    const lines = Object.fromEntries(summary.incomeByCategory.map((l) => [l.category, l.total]));
    expect(lines).toEqual({ تبرع: 10, انخراط: 20, 'ترسيم شهري': 30, نشاط: 40 });
  });

  test('a file made with the template of 1.4.3 is read as before', async () => {
    const income = { النوع: 'مدخول', التاريخ: '2026-10-05', 'طريقة الدفع': 'نقدي', المبلغ: 10 };
    const file = await workbook(
      'العمليات المالية',
      ['النوع', 'الفئة', 'نوع الوصل', 'المبلغ', 'التاريخ', 'طريقة الدفع'],
      [
        { ...income, الفئة: 'التبرعات النقدية', 'نوع الوصل': 'انخراط' },
        { ...income, الفئة: 'التبرعات العينية' },
        { ...income, الفئة: 'مداخيل أخرى' },
        { ...income, الفئة: 'التبرعات النقدية' },
      ],
    );

    const result = await ctx.invoke('import:excel', file, ['العمليات المالية']);

    expect(result.data.errors).toEqual([
      expect.stringMatching(/^\[العمليات المالية\] السطر 6: نوع المدخول مطلوب/),
    ]);
    expect(imported()).toEqual([
      expect.objectContaining({ category: 'التبرعات النقدية', receipt_type: 'انخراط' }),
      expect.objectContaining({ category: 'التبرعات العينية', receipt_type: null }),
      expect.objectContaining({ category: 'مداخيل أخرى', receipt_type: null }),
    ]);
  });

  test('a sheet without the optional columns is imported', async () => {
    const file = await workbook(
      'العمليات المالية',
      ['النوع', 'الفئة', 'المبلغ', 'التاريخ', 'طريقة الدفع'],
      [
        {
          النوع: 'مدخول',
          الفئة: 'نقدي',
          المبلغ: 70,
          التاريخ: '2026-10-05',
          'طريقة الدفع': 'نقدي',
        },
        {
          النوع: 'مصروف',
          الفئة: 'نفقات متنوعة',
          المبلغ: 20,
          التاريخ: '2026-10-06',
          'طريقة الدفع': 'شيك',
        },
      ],
    );

    const result = await ctx.invoke('import:excel', file, ['العمليات المالية']);

    expect(result.data.errors).toEqual([
      expect.stringMatching(/^\[العمليات المالية\] السطر 4: .*رقم الشيك مطلوب/),
    ]);
    expect(imported()).toEqual([
      expect.objectContaining({ voucher_number: 'R-2026-0001', amount: 70, receipt_type: null }),
    ]);
  });
});
