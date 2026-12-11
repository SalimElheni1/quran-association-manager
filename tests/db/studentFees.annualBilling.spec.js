// tests/db/studentFees.annualBilling.spec.js
// Every paying student is billed the annual fee of the academic year, and every change to what a
// student pays (classes, discount, fee category, status, restore, the fees of an age group) bills
// the student's current charges the same way, whatever screen the change is made from. Charges
// with a payment are never changed.

const { useFeeWorld } = require('./helpers/feeWorld');
const { addClass } = require('./helpers/fixtures');
const { rebillLaterMonthsForAllStudents } = require('../../src/main/handlers/studentFeeHandlers');
const scheduler = require('../../src/main/feeChargeScheduler');
const { internalGetSettingsHandler } = require('../../src/main/handlers/settingsHandlers');

const ctx = useFeeWorld();

const settings = async () => (await internalGetSettingsHandler()).settings;
const startup = async () => scheduler.onAppStartup(await settings());
const dailyCheck = async () => scheduler.checkAndGenerateCharges(await settings());

/** The academic years of the student's annual charges. */
const annualYears = (studentId) =>
  ctx
    .all(
      "SELECT academic_year FROM student_fee_charges WHERE student_id = ? AND fee_type = 'ANNUAL' ORDER BY academic_year",
      [studentId],
    )
    .map((row) => row.academic_year);

/** The student's charges as [fee type, billing month, amount, status], oldest first. */
const rows = (studentId) =>
  ctx.charges(studentId).map((c) => [c.fee_type, c.billing_month, c.amount, c.status]);

const classIdsOf = (studentId) =>
  ctx
    .all('SELECT class_id FROM class_students WHERE student_id = ? ORDER BY class_id', [studentId])
    .map((row) => row.class_id);

/** Saves the student form with the given changes, everything else as it is. */
const updateStudent = (studentId, changes) => {
  const s = ctx.get('SELECT * FROM students WHERE id = ?', [studentId]);
  return ctx.invoke('students:update', studentId, {
    name: s.name,
    gender: s.gender,
    date_of_birth: s.date_of_birth,
    status: s.status,
    fee_category: s.fee_category,
    discount_percentage: s.discount_percentage,
    classIds: classIdsOf(studentId),
    ...changes,
  });
};

/** Saves the age group form with the given changes, everything else as it is. */
const updateAgeGroup = async (ageGroupId, changes) => {
  const g = ctx.get('SELECT * FROM age_groups WHERE id = ?', [ageGroupId]);
  const result = await ctx.invoke('ageGroups:update', ageGroupId, {
    name: g.name,
    min_age: g.min_age,
    max_age: g.max_age,
    gender: g.gender,
    payment_frequency: g.payment_frequency,
    annual_fee: g.annual_fee,
    monthly_fee: g.monthly_fee,
    ...changes,
  });
  expect(result).toMatchObject({ success: true });
};

/** Moves the student from one class to another with the class enrolment dialog. */
const moveWithDialog = async (studentId, fromClassId, toClassId) => {
  const enrolled = (classId) =>
    ctx
      .all('SELECT student_id FROM class_students WHERE class_id = ?', [classId])
      .map((row) => row.student_id);
  await ctx.invoke('classes:updateEnrollments', {
    classId: fromClassId,
    studentIds: enrolled(fromClassId).filter((id) => id !== studentId),
  });
  await ctx.invoke('classes:updateEnrollments', {
    classId: toClassId,
    studentIds: [...enrolled(toClassId), studentId],
  });
};

describe('the annual fee of a new academic year', () => {
  test('a student registered early in the year does not keep the others from being billed it at start-up', async () => {
    ctx.today(2026, 8, 20);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const a = await ctx.addStudent({ classIds: [classId] });
    const b = await ctx.addStudent({ classIds: [classId] });
    await startup();
    // The app stays open over 1 September; a new student registers on 2 September.
    ctx.today(2026, 9, 2);
    const newcomer = await ctx.addStudent({ classIds: [classId] });
    ctx.today(2026, 9, 3);
    await startup();

    expect({ a: annualYears(a), b: annualYears(b), newcomer: annualYears(newcomer) }).toEqual({
      a: ['2025-2026', '2026-2027'],
      b: ['2025-2026', '2026-2027'],
      newcomer: ['2026-2027'],
    });
  });

  test('the daily check bills it to the students not billed yet, while the app stays open', async () => {
    ctx.today(2026, 8, 20);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const a = await ctx.addStudent({ classIds: [classId] });
    await startup();
    ctx.today(2026, 9, 2);
    const newcomer = await ctx.addStudent({ classIds: [classId] });
    ctx.today(2026, 9, 3);
    await dailyCheck();

    expect({ a: annualYears(a), newcomer: annualYears(newcomer) }).toEqual({
      a: ['2025-2026', '2026-2027'],
      newcomer: ['2026-2027'],
    });
  });

  test('start-up bills nothing while automatic generation is off', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(100, 30, { auto_charge_generation_enabled: false });
    const { classId } = await ctx.groupWithClass();
    const s = await ctx.addStudent({ classIds: [classId] });
    ctx.run('DELETE FROM student_fee_charges WHERE student_id = ?', [s]);
    expect((await settings()).auto_charge_generation_enabled).toBe(false);

    ctx.today(2026, 10, 26);
    await startup();

    expect(rows(s)).toEqual([]);
  });
});

describe('a student moved to another age group', () => {
  test('through the class enrolment dialog into an annual group is billed its annual fee and no month', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 30);
    const monthly = await ctx.groupWithClass({ payment_frequency: 'MONTHLY' });
    const annual = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 300 });
    const s = await ctx.addStudent({ classIds: [monthly.classId] });
    expect(rows(s)).toEqual([['MONTHLY', '2026-2027-10', 30, 'UNPAID']]);

    await moveWithDialog(s, monthly.classId, annual.classId);
    expect(rows(s)).toEqual([['ANNUAL', null, 300, 'UNPAID']]);

    ctx.today(2026, 11, 3);
    await startup();
    expect(rows(s)).toEqual([['ANNUAL', null, 300, 'UNPAID']]);
  });

  test('through the student form into an annual group is billed the same as through the dialog', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 30);
    const monthly = await ctx.groupWithClass({ payment_frequency: 'MONTHLY' });
    const annual = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 300 });
    const s = await ctx.addStudent({ classIds: [monthly.classId] });

    await updateStudent(s, { classIds: [annual.classId] });

    expect(rows(s)).toEqual([['ANNUAL', null, 300, 'UNPAID']]);
  });

  test('to a dearer group is billed the same through the form and through the dialog', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(100, 30);
    const cheap = await ctx.groupWithClass();
    const dear = await ctx.groupWithClass({ annual_fee: 150, monthly_fee: 45 });
    const viaForm = await ctx.addStudent({ classIds: [cheap.classId] });
    const viaDialog = await ctx.addStudent({ classIds: [cheap.classId] });

    await updateStudent(viaForm, { classIds: [dear.classId] });
    await moveWithDialog(viaDialog, cheap.classId, dear.classId);

    const expected = [
      ['ANNUAL', null, 150, 'UNPAID'],
      ['MONTHLY', '2026-2027-10', 45, 'UNPAID'],
    ];
    expect({ viaForm: rows(viaForm), viaDialog: rows(viaDialog) }).toEqual({
      viaForm: expected,
      viaDialog: expected,
    });
  });

  test('out of an annual group into one without an annual fee owes the month, not the unpaid annual fee', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 30);
    const annual = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 300 });
    const monthly = await ctx.groupWithClass({ payment_frequency: 'MONTHLY' });
    const viaForm = await ctx.addStudent({ classIds: [annual.classId] });
    const viaDialog = await ctx.addStudent({ classIds: [annual.classId] });
    const paidUp = await ctx.addStudent({ classIds: [annual.classId] });
    await ctx.pay(paidUp, 300);

    await updateStudent(viaForm, { classIds: [monthly.classId] });
    await moveWithDialog(viaDialog, annual.classId, monthly.classId);
    await moveWithDialog(paidUp, annual.classId, monthly.classId);

    expect({ viaForm: rows(viaForm), viaDialog: rows(viaDialog), paidUp: rows(paidUp) }).toEqual({
      viaForm: [['MONTHLY', '2026-2027-10', 30, 'UNPAID']],
      viaDialog: [['MONTHLY', '2026-2027-10', 30, 'UNPAID']],
      paidUp: [
        ['ANNUAL', null, 300, 'PAID'],
        ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
      ],
    });
  });

  test('keeps what is paid: a paid month and a paid annual charge are never billed again', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(100, 30);
    const cheap = await ctx.groupWithClass();
    const dear = await ctx.groupWithClass({ annual_fee: 150, monthly_fee: 45 });
    const s = await ctx.addStudent({ classIds: [cheap.classId] });
    await ctx.pay(s, 130);

    await updateStudent(s, { classIds: [dear.classId] });

    expect(rows(s)).toEqual([
      ['ANNUAL', null, 100, 'PAID'],
      ['MONTHLY', '2026-2027-10', 30, 'PAID'],
    ]);
  });
});

describe('a student who comes back', () => {
  test('made active again in the student form is billed the annual fee and the month', async () => {
    ctx.today(2026, 9, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    await ctx.addStudent({ classIds: [classId] });
    const back = await ctx.addStudent({ classIds: [classId], status: 'inactive' });
    expect(rows(back)).toEqual([]);

    ctx.today(2026, 10, 5);
    await updateStudent(back, { status: 'active' });

    expect(rows(back)).toEqual([
      ['ANNUAL', null, 100, 'UNPAID'],
      ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
    ]);
  });

  test('moved from exempt to sponsored is billed at once', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const s = await ctx.addStudent({ classIds: [classId], fee_category: 'EXEMPT' });
    expect(rows(s)).toEqual([]);

    await updateStudent(s, { fee_category: 'SPONSORED', sponsor_name: 'كافل' });

    expect(rows(s)).toEqual([
      ['ANNUAL', null, 100, 'UNPAID'],
      ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
    ]);
  });

  test('restored gets the cancelled charges back and is billed the month that started since', async () => {
    ctx.today(2026, 9, 10);
    ctx.branchFees(100, 30);
    const { classId } = await ctx.groupWithClass();
    const s = await ctx.addStudent({ classIds: [classId] });
    ctx.today(2026, 9, 20);
    await ctx.invoke('students:delete', s);

    ctx.today(2026, 10, 5);
    await ctx.invoke('students:restore', s);

    expect(rows(s)).toEqual([
      ['ANNUAL', null, 100, 'UNPAID'],
      ['MONTHLY', '2026-2027-09', 30, 'UNPAID'],
      ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
    ]);
    expect(
      ctx.get(
        'SELECT COUNT(*) AS n FROM student_fee_charges WHERE student_id = ? AND cancelled_at IS NOT NULL',
        [s],
      ).n,
    ).toBe(0);
  });
});

describe('a change to the fees of an age group', () => {
  test('new fees apply to what is billed next; billed charges keep their amount', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 0);
    const group = await ctx.groupWithClass({ annual_fee: 100, monthly_fee: 30 });
    const other = await ctx.groupWithClass({ annual_fee: 100, monthly_fee: 30 });
    const payer = await ctx.addStudent({ classIds: [group.classId] });
    const owing = await ctx.addStudent({ classIds: [group.classId] });
    const elsewhere = await ctx.addStudent({ classIds: [other.classId] });
    await ctx.pay(payer, 130);

    await updateAgeGroup(group.ageGroupId, { annual_fee: 120, monthly_fee: 40 });

    expect({ payer: rows(payer), owing: rows(owing), elsewhere: rows(elsewhere) }).toEqual({
      payer: [
        ['ANNUAL', null, 100, 'PAID'],
        ['MONTHLY', '2026-2027-10', 30, 'PAID'],
      ],
      owing: [
        ['ANNUAL', null, 100, 'UNPAID'],
        ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
      ],
      elsewhere: [
        ['ANNUAL', null, 100, 'UNPAID'],
        ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
      ],
    });

    // Refreshing the student or the start of the next month leaves October as it was billed.
    await ctx.invoke('student-fees:refreshStudentCharges', { studentId: owing });
    ctx.today(2026, 11, 3);
    await startup();
    expect(rows(owing)).toEqual([
      ['ANNUAL', null, 100, 'UNPAID'],
      ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
      ['MONTHLY', '2026-2027-11', 40, 'UNPAID'],
    ]);
    // A student who joins now is billed the new fees.
    const newcomer = await ctx.addStudent({ classIds: [group.classId] });
    expect(rows(newcomer)).toEqual([
      ['ANNUAL', null, 120, 'UNPAID'],
      ['MONTHLY', '2026-2027-11', 40, 'UNPAID'],
    ]);
  });

  test('a month billed in advance is billed again at the new fee, even by less than a cent', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 0);
    const group = await ctx.groupWithClass({ monthly_fee: 45.125 });
    const student = await ctx.addStudent({ classIds: [group.classId] });
    // From the generation day (25), November is billed in advance.
    ctx.today(2026, 10, 26);
    await ctx.invoke('fee-charges:runManualCheck');
    expect(rows(student)).toEqual([
      ['MONTHLY', '2026-2027-10', 45.125, 'UNPAID'],
      ['MONTHLY', '2026-2027-11', 45.125, 'UNPAID'],
    ]);

    await updateAgeGroup(group.ageGroupId, { monthly_fee: 45.13 });

    expect(rows(student)).toEqual([
      ['MONTHLY', '2026-2027-10', 45.125, 'UNPAID'],
      ['MONTHLY', '2026-2027-11', 45.13, 'UNPAID'],
    ]);
  });

  test('«إعادة ضبط الرسوم» bills the unpaid current month at the new fee', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 0);
    const group = await ctx.groupWithClass({ monthly_fee: 30 });
    const student = await ctx.addStudent({ classIds: [group.classId] });
    await updateAgeGroup(group.ageGroupId, { monthly_fee: 40 });
    expect(rows(student)).toEqual([['MONTHLY', '2026-2027-10', 30, 'UNPAID']]);

    await ctx.invoke('student-fees:resetCharges');

    expect(rows(student)).toEqual([['MONTHLY', '2026-2027-10', 40, 'UNPAID']]);
  });

  test('a new branch monthly fee bills the months billed in advance again, not the current one', async () => {
    ctx.today(2026, 10, 26);
    ctx.branchFees(0, 30);
    const group = await ctx.groupWithClass({ annual_fee: null, monthly_fee: null });
    const student = await ctx.addStudent({ classIds: [group.classId] });
    await ctx.invoke('fee-charges:runManualCheck');

    ctx.branchFees(0, 35);
    await rebillLaterMonthsForAllStudents();

    expect(rows(student)).toEqual([
      ['MONTHLY', '2026-2027-10', 30, 'UNPAID'],
      ['MONTHLY', '2026-2027-11', 35, 'UNPAID'],
    ]);
  });

  test('switched to annual payment, its students keep the annual charge and lose the unpaid month', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 0);
    const group = await ctx.groupWithClass({ annual_fee: 100, monthly_fee: 30 });
    const payer = await ctx.addStudent({ classIds: [group.classId] });
    const owing = await ctx.addStudent({ classIds: [group.classId] });
    await ctx.pay(payer, 130);

    await updateAgeGroup(group.ageGroupId, { payment_frequency: 'ANNUAL' });

    expect({ payer: rows(payer), owing: rows(owing) }).toEqual({
      payer: [
        ['ANNUAL', null, 100, 'PAID'],
        ['MONTHLY', '2026-2027-10', 30, 'PAID'],
      ],
      owing: [['ANNUAL', null, 100, 'UNPAID']],
    });
  });

  test('an annual fee introduced in the middle of the year is billed to its students', async () => {
    ctx.today(2026, 9, 5);
    ctx.branchFees(0, 30);
    const kids = await ctx.groupWithClass({ payment_frequency: 'MONTHLY' });
    const adults = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 300 });
    const kid = await ctx.addStudent({ classIds: [kids.classId] });
    await ctx.addStudent({ classIds: [adults.classId] });

    ctx.today(2026, 9, 15);
    await updateAgeGroup(kids.ageGroupId, { annual_fee: 50 });

    expect(rows(kid)).toEqual([
      ['MONTHLY', '2026-2027-09', 30, 'UNPAID'],
      ['ANNUAL', null, 50, 'UNPAID'],
    ]);
  });
});

describe('a special class of another age group', () => {
  test('adds its fee; the standard fee stays the one of the student’s own age group', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 20);
    const own = await ctx.groupWithClass({ monthly_fee: 20 });
    const otherGroup = await ctx.groupWithClass({ monthly_fee: 40, annual_fee: 80 });
    const specialClassId = await addClass(ctx, {
      age_group_id: otherGroup.ageGroupId,
      fee_type: 'special',
      monthly_fee: 15,
    });
    const s = await ctx.addStudent({ classIds: [own.classId, specialClassId] });

    expect(rows(s)).toEqual([['MONTHLY', '2026-2027-10', 35, 'UNPAID']]);
    await expect(ctx.invoke('student-fees:getFeeGroup', s)).resolves.toMatchObject({
      annualFee: 0,
      monthlyFee: 20,
      needsChoice: false,
    });
  });

  test('a student billed from it before the fix keeps what was billed until the fee reset', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 20);
    const own = await ctx.groupWithClass({ monthly_fee: 20 });
    const otherGroup = await ctx.groupWithClass({ monthly_fee: 40, annual_fee: 80 });
    const specialClassId = await addClass(ctx, {
      age_group_id: otherGroup.ageGroupId,
      fee_type: 'special',
      monthly_fee: 15,
    });
    const s = await ctx.addStudent({ classIds: [own.classId, specialClassId] });
    // What the student was billed before: the other group's fees (40 + 15, and its annual fee).
    ctx.run(
      "UPDATE student_fee_charges SET amount = 55 WHERE student_id = ? AND fee_type = 'MONTHLY'",
      [s],
    );
    ctx.run(
      `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status)
       VALUES (?, '2026-10-05', 'ANNUAL', 'رسوم سنوية - 2026-2027', 80, '2026-2027', 'UNPAID')`,
      [s],
    );

    await ctx.invoke('student-fees:refreshStudentCharges', { studentId: s });

    // A refresh keeps what was billed: «إعادة ضبط الرسوم» bills it right (next test).
    expect(rows(s)).toEqual([
      ['MONTHLY', '2026-2027-10', 55, 'UNPAID'],
      ['ANNUAL', null, 80, 'UNPAID'],
    ]);
  });

  test('«إعادة ضبط الرسوم» bills such students right and says how many charges went', async () => {
    ctx.today(2026, 10, 5);
    ctx.branchFees(0, 20);
    const own = await ctx.groupWithClass({ monthly_fee: 20 });
    const otherGroup = await ctx.groupWithClass({ monthly_fee: 40, annual_fee: 80 });
    const specialClassId = await addClass(ctx, {
      age_group_id: otherGroup.ageGroupId,
      fee_type: 'special',
      monthly_fee: 15,
    });
    const s = await ctx.addStudent({ classIds: [own.classId, specialClassId] });
    ctx.run(
      `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, description, amount, academic_year, status)
       VALUES (?, '2026-10-05', 'ANNUAL', 'رسوم سنوية - 2026-2027', 80, '2026-2027', 'UNPAID')`,
      [s],
    );

    const result = await ctx.invoke('student-fees:resetCharges');

    expect(rows(s)).toEqual([['MONTHLY', '2026-2027-10', 35, 'UNPAID']]);
    expect(result).toMatchObject({ removedCount: 1 });
    expect(result.message).toContain('رسوم غير مدفوعة لم تعد مستحقة حُذفت: 1');
  });
});
