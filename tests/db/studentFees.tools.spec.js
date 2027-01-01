// The fee tools of the fees screen: «إعادة ضبط الرسوم» brings this academic year's unpaid charges
// in line with the fee settings without deleting what it cannot bill again, «توليد الرسوم» bills
// everything or nothing and only then says it succeeded, saving new fees (or a restore) bills what
// it can and says when that is not everything, and every charge generator takes the academic year as
// "YYYY-YYYY" (two consecutive years) or empty for the current one, refusing anything else. From the
// window, only the current year can be billed.

const { useFeeWorld } = require('./helpers/feeWorld');
const {
  checkAndGenerateChargesForAllStudents,
  generateAnnualFeeCharges,
  generateMonthlyFeeCharges,
} = require('../../src/main/services/fees/chargeGeneration');
const { wrapHandle, getPolicy } = require('../../src/main/ipcSecurity');
const { DATABASE_MESSAGE } = require('../../src/main/utils/arabicMessages');
const sessionManager = require('../../src/main/sessionManager');

const ctx = useFeeWorld();

const INVALID_YEAR =
  'السنة الدراسية غير صالحة: اكتبها بالشكل 2025-2026 (سنتان متتاليتان)، أو اتركها فارغة للسنة الحالية.';
const NOT_CURRENT_YEAR = 'لا تُولَّد الرسوم إلا للسنة الدراسية الحالية (2026-2027).';
const INVALID_MONTH = 'الشهر غير صالح: يجب أن يكون عدداً صحيحاً من 1 إلى 12.';
const INVALID_INPUT = 'بيانات غير صالحة.';

// Calls a channel the way the window does: through the IPC guard (session, roles, argument
// schema), as a Finance Manager.
let nextSenderId = 900;
async function invokeThroughGuard(channel, ...args) {
  const { __handlers } = require('electron');
  const event = { sender: { id: ++nextSenderId, getURL: () => 'http://localhost:3000' } };
  sessionManager.createSession(
    event.sender,
    { id: ctx.user.id, username: 'finance', roles: ['FinanceManager'] },
    null,
  );
  return wrapHandle(channel, __handlers.get(channel), getPolicy(channel))(event, ...args);
}

const owed = (studentId) =>
  ctx.get(
    `SELECT ROUND(COALESCE(SUM(amount - amount_paid), 0), 3) AS owed FROM student_fee_charges
     WHERE student_id = ? AND fee_type != 'CREDIT' AND cancelled_at IS NULL`,
    [studentId],
  ).owed;

const chargeRows = (studentId) =>
  ctx.all(
    `SELECT id, fee_type, academic_year, billing_month, amount, amount_paid, status, cancelled_at
     FROM student_fee_charges WHERE student_id = ? ORDER BY id`,
    [studentId],
  );

// Billed September (on joining) then October to December as each month starts.
async function studentBilledSeptemberToDecember() {
  ctx.today(2026, 9, 5);
  ctx.branchFees(100, 30);
  const { classId } = await ctx.groupWithClass();
  const studentId = await ctx.addStudent({ classIds: [classId] });
  for (const month of [10, 11, 12]) {
    ctx.today(2026, month, 3);
    await ctx.invoke('student-fees:refreshStudentCharges', { studentId });
  }
  return studentId;
}

describe('«إعادة ضبط الرسوم» (student-fees:resetCharges)', () => {
  test('keeps the unpaid months already billed this year', async () => {
    const studentId = await studentBilledSeptemberToDecember();
    const before = chargeRows(studentId);
    expect(ctx.billedMonths(studentId)).toEqual([
      '2026-2027-09',
      '2026-2027-10',
      '2026-2027-11',
      '2026-2027-12',
    ]);

    const result = await ctx.invokeAs(['FinanceManager'], 'student-fees:resetCharges');

    expect(result).toMatchObject({
      success: true,
      academicYear: '2026-2027',
      createdCount: 0,
      updatedCount: 0,
    });
    expect(chargeRows(studentId)).toEqual(before);
    expect(owed(studentId)).toBe(220);
  });

  test('leaves earlier years’ arrears and the charges of inactive and deleted students alone', async () => {
    ctx.today(2026, 6, 5);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const stays = await ctx.addStudent({ classIds: [classId] });
    const leaves = await ctx.addStudent({ classIds: [classId] });
    const deleted = await ctx.addStudent({ classIds: [classId] });
    ctx.run("UPDATE students SET status = 'inactive' WHERE id = ?", [leaves]);
    await ctx.invoke('students:delete', deleted);
    ctx.today(2026, 12, 3);
    await ctx.invoke('student-fees:refreshStudentCharges', { studentId: stays });
    const before = [stays, leaves, deleted].map(chargeRows);

    await ctx.invoke('student-fees:resetCharges');

    expect([stays, leaves, deleted].map(chargeRows)).toEqual(before);
    expect(owed(stays)).toBe(260);
    expect(owed(leaves)).toBe(130);
    const listed = await ctx.invoke('student-fees:getAll', '2026-2027');
    expect(listed.find((s) => s.id === stays).previousYearsBalance).toBe(130);
  });

  test('bills a missing annual charge and re-bills unpaid charges at the current fees, never paid ones', async () => {
    ctx.today(2026, 10, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const unpaid = await ctx.addStudent({ classIds: [classId] });
    const paid = await ctx.addStudent({ classIds: [classId] });
    const partlyPaid = await ctx.addStudent({ classIds: [classId] });
    // Exempt when added (never billed), paying since: no charge at all yet.
    const neverBilled = await ctx.addStudent({ classIds: [classId], fee_category: 'EXEMPT' });
    ctx.run("UPDATE students SET fee_category = 'CAN_PAY' WHERE id = ?", [neverBilled]);
    await ctx.pay(paid, 130);
    await ctx.pay(partlyPaid, 50); // the annual charge, partly
    ctx.branchFees(120, 35);

    const result = await ctx.invoke('student-fees:resetCharges');

    const amounts = (id) => ctx.charges(id).map((c) => [c.fee_type, c.amount, c.status]);
    expect(amounts(unpaid)).toEqual([
      ['ANNUAL', 120, 'UNPAID'],
      ['MONTHLY', 35, 'UNPAID'],
    ]);
    expect(amounts(paid)).toEqual([
      ['ANNUAL', 100, 'PAID'],
      ['MONTHLY', 30, 'PAID'],
    ]);
    expect(amounts(partlyPaid)).toEqual([
      ['ANNUAL', 100, 'PARTIALLY_PAID'],
      ['MONTHLY', 35, 'UNPAID'],
    ]);
    expect(amounts(neverBilled)).toEqual([
      ['ANNUAL', 120, 'UNPAID'],
      ['MONTHLY', 35, 'UNPAID'],
    ]);
    expect(result).toMatchObject({ success: true, createdCount: 2, updatedCount: 3 });
  });

  test('a second run changes nothing', async () => {
    ctx.today(2026, 10, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const studentId = await ctx.addStudent({ classIds: [classId] });
    ctx.branchFees(100, 35);
    await ctx.invoke('student-fees:resetCharges');
    const afterFirst = chargeRows(studentId);

    const second = await ctx.invoke('student-fees:resetCharges');

    expect(second).toMatchObject({ createdCount: 0, updatedCount: 0, duplicatesRemoved: 0 });
    expect(chargeRows(studentId)).toEqual(afterFirst);
  });

  test('removes an unpaid charge billed twice, keeping the paid or the first one', async () => {
    ctx.today(2026, 10, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const studentId = await ctx.addStudent({ classIds: [classId] });
    // A database from before the unique indexes: the same month billed twice.
    ctx.run('DROP INDEX uq_fee_charges_monthly');
    const insertMonth = (billingMonth, amountPaid, status) =>
      ctx.run(
        `INSERT INTO student_fee_charges
           (student_id, charge_date, fee_type, amount, amount_paid, status, academic_year, billing_month)
         VALUES (?, '2026-10-01', 'MONTHLY', 30, ?, ?, '2026-2027', ?)`,
        [studentId, amountPaid, status, billingMonth],
      ).lastInsertRowid;
    insertMonth('2026-2027-10', 0, 'UNPAID');
    const unpaidSeptember = insertMonth('2026-2027-09', 0, 'UNPAID');
    const paidSeptember = insertMonth('2026-2027-09', 30, 'PAID');
    const [firstOctober] = ctx.all(
      "SELECT id FROM student_fee_charges WHERE billing_month = '2026-2027-10' ORDER BY id",
    );

    const result = await ctx.invoke('student-fees:resetCharges');

    expect(result.duplicatesRemoved).toBe(2);
    const months = ctx.all(
      "SELECT id, billing_month FROM student_fee_charges WHERE fee_type = 'MONTHLY' ORDER BY billing_month",
    );
    expect(months).toEqual([
      { id: paidSeptember, billing_month: '2026-2027-09' },
      { id: firstOctober.id, billing_month: '2026-2027-10' },
    ]);
    expect(months.map((m) => m.id)).not.toContain(unpaidSeptember);
  });

  test('takes no academic year: the window cannot ask for another year or for all of them', async () => {
    const studentId = await studentBilledSeptemberToDecember();
    const before = chargeRows(studentId);

    for (const year of ['ALL', '2025-2026', '', null]) {
      expect(
        await ctx.rejectionMessage(invokeThroughGuard('student-fees:resetCharges', year)),
      ).toBe(INVALID_INPUT);
    }
    expect(chargeRows(studentId)).toEqual(before);

    const result = await invokeThroughGuard('student-fees:resetCharges');
    expect(result).toMatchObject({ success: true, academicYear: '2026-2027' });
    expect(chargeRows(studentId)).toEqual(before);
  });
});

const billedKinds = (students) => students.map((id) => ctx.charges(id).map((c) => c.fee_type));

// They joined before any fee was set, so nothing is billed yet.
async function threeStudentsNotBilled() {
  ctx.today(2026, 10, 5);
  const students = [await ctx.addStudent(), await ctx.addStudent(), await ctx.addStudent()];
  expect(billedKinds(students)).toEqual([[], [], []]);
  return students;
}

// The database refuses one kind of charge to one student, after another was billed.
const refuseCharge = (studentId, feeType) =>
  ctx.run(`CREATE TRIGGER refuse_charge BEFORE INSERT ON student_fee_charges
           WHEN NEW.student_id = ${Number(studentId)} AND NEW.fee_type = '${feeType}'
           BEGIN SELECT RAISE(ABORT, 'refused by the test'); END`);
const acceptChargesAgain = () => ctx.run('DROP TRIGGER refuse_charge');

describe('«توليد الرسوم» (student-fees:generateAllCharges)', () => {
  const ALL_CREATED = { success: true, message: 'تم إنشاء جميع الرسوم بنجاح' };
  const generateAll = () =>
    invokeThroughGuard('student-fees:generateAllCharges', '2026-2027', false);

  test('a month that fails undoes the whole run and is reported, not called a success', async () => {
    ctx.expectErrorLogs();
    const students = await threeStudentsNotBilled();
    ctx.branchFees(100, 30);
    refuseCharge(students[1], 'MONTHLY');

    expect(await ctx.rejectionMessage(generateAll())).toBe(DATABASE_MESSAGE);
    expect(billedKinds(students)).toEqual([[], [], []]);

    // Once the cause is gone, the same button bills everyone.
    acceptChargesAgain();
    expect(await generateAll()).toEqual(ALL_CREATED);
    const both = ['ANNUAL', 'MONTHLY'];
    expect(billedKinds(students)).toEqual([both, both, both]);
  });

  test('with no fee set it says so: nothing was created', async () => {
    const students = await threeStudentsNotBilled();

    expect(await generateAll()).toEqual({
      success: false,
      message: 'لم يتم تحديد الرسوم في الإعدادات.',
    });
    expect(billedKinds(students)).toEqual([[], [], []]);
  });

  test.each([
    ['registration fee', 100, 0, ['ANNUAL']],
    ['monthly fee', 0, 30, ['MONTHLY']],
  ])('with only a %s set, billing it is a success', async (_label, annual, monthly, billed) => {
    const students = await threeStudentsNotBilled();
    ctx.branchFees(annual, monthly);

    expect(await generateAll()).toEqual(ALL_CREATED);
    expect(billedKinds(students)).toEqual([billed, billed, billed]);
  });

  test.each([
    [
      'student-fees:generateMonthlyCharges',
      { academicYear: '2026-2027', month: 10 },
      'فشل في إنشاء الرسوم الشهرية',
    ],
    [
      'student-fees:refreshAllStudentCharges',
      { academicYear: '2026-2027' },
      'فشل في تحديث رسوم جميع الطلاب',
    ],
  ])('%s reports a failed month too, and keeps nothing of it', async (channel, data, message) => {
    ctx.expectErrorLogs();
    const students = await threeStudentsNotBilled();
    ctx.branchFees(100, 30);
    refuseCharge(students[1], 'MONTHLY');

    expect(await ctx.rejectionMessage(invokeThroughGuard(channel, data))).toBe(message);
    expect(billedKinds(students)).toEqual([[], [], []]);
  });
});

describe('billing everyone after new fees are saved, or after a restore', () => {
  const both = ['ANNUAL', 'MONTHLY'];

  test.each([
    ['ANNUAL', [both, ['MONTHLY'], ['MONTHLY']]],
    ['MONTHLY', [both, ['ANNUAL'], ['ANNUAL']]],
  ])('a refused %s charge is reported, and the rest stays billed', async (feeType, billed) => {
    ctx.expectErrorLogs();
    const students = await threeStudentsNotBilled();
    ctx.branchFees(100, 30);
    refuseCharge(students[1], feeType);

    expect(await checkAndGenerateChargesForAllStudents()).toEqual({
      success: false,
      message: DATABASE_MESSAGE,
    });
    expect(billedKinds(students)).toEqual(billed);

    // Once the cause is gone, the next run bills only what is missing.
    acceptChargesAgain();
    expect(await checkAndGenerateChargesForAllStudents()).toEqual({
      success: true,
      studentsProcessed: 3,
    });
    expect(billedKinds(students).map((kinds) => kinds.sort())).toEqual([both, both, both]);
  });
});

describe('the academic year of the charge generators', () => {
  async function decemberStudent() {
    ctx.today(2026, 12, 3);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    return { classId, studentId: await ctx.addStudent({ classIds: [classId] }) };
  }

  test('an empty year means the current academic year: nobody is billed twice', async () => {
    const { classId, studentId } = await decemberStudent();
    // Paying, but not billed yet.
    const notBilled = await ctx.addStudent({ classIds: [classId], fee_category: 'EXEMPT' });
    ctx.run("UPDATE students SET fee_category = 'CAN_PAY' WHERE id = ?", [notBilled]);

    await ctx.invokeAs(['FinanceManager'], 'student-fees:generateAllCharges', '', false);
    await ctx.invoke('student-fees:generateAllCharges', null, false);
    await ctx.invoke('student-fees:generateAnnualCharges', '');
    await ctx.invoke('student-fees:refreshStudentCharges', { studentId, academicYear: '' });

    for (const id of [studentId, notBilled]) {
      expect(ctx.charges(id).map((c) => [c.fee_type, c.academic_year, c.billing_month])).toEqual([
        ['ANNUAL', '2026-2027', null],
        ['MONTHLY', '2026-2027', '2026-2027-12'],
      ]);
    }
    expect(
      ctx.get(
        "SELECT COUNT(*) AS n FROM student_fee_charges WHERE academic_year IS NULL OR academic_year != '2026-2027'",
      ).n,
    ).toBe(0);
  });

  test.each(['2026', '2026-2028', '2026/2027', '2027-2026', 'ALL', ' 2026-2027', '26-27'])(
    'a year typed as %j is refused with a clear message and bills nothing',
    async (year) => {
      ctx.expectErrorLogs();
      const { studentId } = await decemberStudent();
      const before = chargeRows(studentId);

      const calls = [
        ctx.invoke('student-fees:generateAllCharges', year, false),
        ctx.invoke('student-fees:generateAnnualCharges', year),
        ctx.invoke('student-fees:generateMonthlyCharges', { academicYear: year, month: 12 }),
        ctx.invoke('student-fees:refreshStudentCharges', { studentId, academicYear: year }),
        ctx.invoke('student-fees:refreshAllStudentCharges', { academicYear: year }),
        generateAnnualFeeCharges(year),
        generateMonthlyFeeCharges(year, 12),
      ];
      for (const call of calls) {
        expect(await ctx.rejectionMessage(call)).toBe(INVALID_YEAR);
      }

      expect(chargeRows(studentId)).toEqual(before);
    },
  );

  // The current year moves on by itself at its start month: billing another one from the
  // window would charge today's students for a year they were never billed for.
  test.each(['2025-2026', '2024-2025', '2027-2028'])(
    'another academic year (%s) cannot be billed from the window',
    async (year) => {
      const { studentId } = await decemberStudent();
      const before = ctx.all('SELECT * FROM student_fee_charges ORDER BY id');

      for (const call of [
        () => ctx.invoke('student-fees:generateAllCharges', year, false),
        () => ctx.invoke('student-fees:generateAllCharges', year, true),
        () => ctx.invoke('student-fees:generateAnnualCharges', year),
        () => ctx.invoke('student-fees:generateMonthlyCharges', { academicYear: year, month: 12 }),
        () => ctx.invoke('student-fees:refreshStudentCharges', { studentId, academicYear: year }),
        () => ctx.invoke('student-fees:refreshAllStudentCharges', { academicYear: year }),
      ]) {
        expect(await ctx.rejectionMessage(call())).toBe(NOT_CURRENT_YEAR);
      }

      expect(ctx.all('SELECT * FROM student_fee_charges ORDER BY id')).toEqual(before);
    },
  );

  test('the IPC guard refuses a malformed year before any handler runs, and lets an empty one through', async () => {
    const { studentId } = await decemberStudent();
    const before = chargeRows(studentId);

    for (const [channel, args] of [
      ['student-fees:generateAllCharges', ['2026', false]],
      ['student-fees:generateAnnualCharges', ['2026/2027']],
      ['student-fees:generateMonthlyCharges', [{ academicYear: '2026-2028', month: 12 }]],
      ['student-fees:generateMonthlyCharges', [{ academicYear: '2026-2027', month: 13 }]],
      ['student-fees:refreshStudentCharges', [{ studentId, academicYear: 'ALL' }]],
      ['student-fees:refreshAllStudentCharges', [{ academicYear: '2026' }]],
    ]) {
      expect(await ctx.rejectionMessage(invokeThroughGuard(channel, ...args))).toBe(INVALID_INPUT);
    }
    expect(chargeRows(studentId)).toEqual(before);

    await invokeThroughGuard('student-fees:generateAllCharges', '', false);
    expect(chargeRows(studentId)).toEqual(before);
  });

  test.each([0, 13, 1.5, -1])('month %j is refused and bills nothing', async (month) => {
    ctx.expectErrorLogs();
    const { studentId } = await decemberStudent();
    const before = chargeRows(studentId);

    expect(
      await ctx.rejectionMessage(
        ctx.invoke('student-fees:generateMonthlyCharges', { academicYear: '2026-2027', month }),
      ),
    ).toBe(INVALID_MONTH);
    expect(await ctx.rejectionMessage(generateMonthlyFeeCharges('2026-2027', month))).toBe(
      INVALID_MONTH,
    );

    expect(chargeRows(studentId)).toEqual(before);
  });

  test('a valid year and month are still billed as asked', async () => {
    const { studentId } = await decemberStudent();

    const result = await ctx.invoke('student-fees:generateMonthlyCharges', {
      academicYear: '2026-2027',
      month: 11,
    });

    expect(result.success).toBe(true);
    expect(ctx.billedMonths(studentId)).toEqual(['2026-2027-11', '2026-2027-12']);
  });
});
