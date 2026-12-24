// Bugs found by the release 1.5.0 review (docs/dev/review-2026-12-release-1.5.0.md), not fixed
// yet. Each test describes the right behaviour and is marked `test.failing`: Jest reports it as
// failed once the bug is fixed. Then change `test.failing` to `test` and move it to the spec of
// its feature.
const path = require('path');
const ExcelJS = require('exceljs');
const { dialog } = require('electron');
const { useFeeWorld } = require('../helpers/feeWorld');
const { registerAttendanceHandlers } = require('../../../src/main/handlers/attendanceHandlers');
const { registerAuthHandlers } = require('../../../src/main/handlers/authHandlers');
const { registerUserHandlers } = require('../../../src/main/handlers/userHandlers');
const { fetchExportData } = require('../../../src/main/exportManager');
const {
  registerFinancialExportHandlers,
} = require('../../../src/main/services/financialExportService');

const ctx = useFeeWorld();

beforeAll(() => {
  registerAttendanceHandlers();
  registerAuthHandlers(async () => {});
  registerFinancialExportHandlers();
  registerUserHandlers();
});

beforeEach(() => ctx.today(2026, 10, 5));

test.failing(
  'finding 8: correcting one student of an old day keeps the others’ attendance',
  async () => {
    const { classId } = await ctx.groupWithClass();
    const add = (name) => ctx.addStudent({ name, classIds: [classId] });
    const left = await add('انقطع');
    const moved = await add('انتقل');
    const deleted = await add('حُذف');
    const corrected = await add('يُصحَّح');
    const day = { classId, date: '2026-10-05' };
    const everyone = [left, moved, deleted, corrected];
    await ctx.invoke('attendance:save', {
      ...day,
      records: Object.fromEntries(everyone.map((id) => [id, 'present'])),
    });

    ctx.today(2026, 11, 20);
    ctx.run("UPDATE students SET status = 'inactive' WHERE id = ?", [left]);
    await ctx.invoke('classes:updateEnrollments', {
      classId,
      studentIds: [left, deleted, corrected],
    });
    await ctx.invoke('students:delete', deleted);

    // What the attendance page does: it sends the students it lists, with their status of the day.
    const listed = await ctx.invoke('attendance:getStudentsForClass', classId);
    const saved = await ctx.invoke('attendance:getForDate', day);
    const records = Object.fromEntries(listed.map(({ id }) => [id, saved[id] || 'present']));
    await ctx.invoke('attendance:save', { ...day, records: { ...records, [corrected]: 'absent' } });

    const status = Object.fromEntries(
      ctx
        .all('SELECT student_id, status FROM attendance WHERE date = ?', [day.date])
        .map((row) => [row.student_id, row.status]),
    );
    expect(status).toEqual({
      [left]: 'present',
      [moved]: 'present',
      [deleted]: 'present',
      [corrected]: 'absent',
    });
  },
);

test.failing(
  'finding 20: a user name the first-run setup accepts can save its profile',
  async () => {
    ctx.expectErrorLogs();
    // The setup takes letters, digits and «_».
    ctx.run("UPDATE users SET username = 'admin_1' WHERE id = ?", [ctx.user.id]);
    const { profile } = await ctx.invoke('auth:getProfile');

    const result = await ctx.invoke('auth:updateProfile', {
      profileData: {
        ...profile,
        first_name: 'منى',
        last_name: 'التونسي',
        national_id: '12345678',
        phone_number: '22123456',
      },
    });

    expect(result).toEqual(expect.objectContaining({ success: true }));
  },
);

describe('finding 30: the students search', () => {
  const find = async (searchTerm) => {
    const { students } = await ctx.invoke('students:get', { searchTerm, page: 1, limit: 25 });
    return students.map((student) => student.name);
  };

  // Staff rarely type the hamza, the final ta marbuta or the vowels.
  test.failing.each([
    ['احمد', 'أحمد بن علي'],
    ['فاطمه', 'فاطمة الزهراء'],
    ['هدي', 'هدى التونسي'],
    ['محمد', 'مُحمّد الصغير'],
    ['سالم ', 'سالم'],
  ])('«%s» finds «%s»', async (typed, name) => {
    await ctx.addStudent({ name });
    expect(await find(typed)).toEqual([name]);
  });

  test.failing('«%» is a character like any other', async () => {
    await ctx.addStudent({ name: 'سالم' });
    expect(await find('%')).toEqual([]);
  });
});

describe('refunded payments', () => {
  /** A payment of 40 that stays and one of 600 that is given back. */
  async function payAndRefund() {
    ctx.branchFees(600, 40);
    const student = await ctx.addStudent();
    await ctx.pay(student, 40, { receipt_number: '1' });
    const refunded = await ctx.pay(student, 600, {
      payment_method: 'TRANSFER',
      receipt_number: '2',
    });
    await ctx.invoke('student-fees:refundPayment', { paymentId: refunded.id });
  }

  test.failing('finding 21: the fees export adds up to the money that was kept', async () => {
    await payAndRefund();

    const rows = await fetchExportData({
      type: 'student-fees',
      fields: ['amount', 'receipt_number'],
      options: {},
    });

    expect(rows.reduce((total, row) => total + Number(row.amount), 0)).toBe(40);
  });

  test.failing('finding 23: the description of a refund can be edited', async () => {
    ctx.expectErrorLogs();
    await payAndRefund();
    const [refund] = await ctx.invoke('transactions:get', { type: 'EXPENSE' });

    const result = await ctx
      .invoke('transactions:update', refund.id, {
        ...refund,
        description: 'استرجاع بطلب من الولي',
      })
      .then(
        (transaction) => transaction.description,
        (error) => error.message,
      );

    expect(result).toBe('استرجاع بطلب من الولي');
  });
});

test.failing('finding 32: the Excel financial summary keeps the layout it is given', async () => {
  jest.useRealTimers();
  const file = path.join(ctx.dir, 'summary.xlsx');
  jest.spyOn(dialog, 'showSaveDialog').mockResolvedValueOnce({ filePath: file });
  await ctx.invoke('financial-export:financial-summary', {
    period: { startDate: '2026-10-01', endDate: '2026-10-31' },
  });
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const sheet = book.worksheets[0];
  const below = (label) => {
    let found;
    sheet.eachRow((row, number) => {
      if (row.getCell(1).value === label) found = number + 1;
    });
    return sheet.getCell(found, 1);
  };

  // The title is large, bold and centred, and the line that lists every income wraps: without
  // that, the page shows only its beginning.
  expect(sheet.getCell('A3').font).toMatchObject({ size: 16, bold: true });
  expect(sheet.getCell('A3').alignment).toMatchObject({ horizontal: 'center' });
  expect(below('المداخيل:').alignment).toMatchObject({ wrapText: true });
});
