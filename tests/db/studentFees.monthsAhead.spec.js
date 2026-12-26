// From the 25th (the default charge_generation_day) the next month is billed before it starts.
// These tests change a student or a class after that, and check that the month billed ahead
// follows, and that what was already owed changes only when it should.
const { useFeeWorld } = require('./helpers/feeWorld');
const { addAgeGroup, addClass } = require('./helpers/fixtures');
const { onAppStartup } = require('../../src/main/feeChargeScheduler');
const { internalGetSettingsHandler } = require('../../src/main/services/settingsStore');

const ctx = useFeeWorld();

/** The billing the app does when it is opened. */
async function openApp() {
  const { settings } = await internalGetSettingsHandler();
  await onAppStartup(settings);
}

/** What the student is billed: `{ '2026-2027-10': 40, 'year 2026-2027': 300 }`. */
const billed = (studentId) =>
  Object.fromEntries(
    ctx
      .all(
        `SELECT billing_month, academic_year, amount FROM student_fee_charges
         WHERE student_id = ? AND fee_type != 'CREDIT' AND cancelled_at IS NULL ORDER BY id`,
        [studentId],
      )
      .map((row) => [row.billing_month || `year ${row.academic_year}`, row.amount]),
  );

/** Saves the student's form with the given changes, as the students page does. */
async function saveStudent(studentId, changes) {
  const student = await ctx.invoke('students:getById', studentId);
  const classIds = student.classes.map((c) => c.id);
  const fields = Object.fromEntries(
    Object.entries(student).filter(
      ([key, value]) => value !== null && !['classes', 'surahs', 'hizbs'].includes(key),
    ),
  );
  await ctx.invoke('students:update', studentId, { ...fields, classIds, ...changes });
}

/** Saves the class's form with the given changes, as the classes page does. */
async function saveClass(classId, changes) {
  const row = ctx.get('SELECT * FROM classes WHERE id = ?', [classId]);
  await ctx.invoke('classes:update', classId, {
    name: row.name,
    status: row.status,
    age_group_id: row.age_group_id,
    fee_type: row.fee_type,
    ...(row.monthly_fee ? { monthly_fee: row.monthly_fee } : {}),
    ...changes,
  });
}

/** A class with its own monthly fee. */
const addSpecialClass = async (fee, fields = {}) =>
  addClass(ctx, {
    age_group_id: await addAgeGroup(ctx),
    fee_type: 'special',
    monthly_fee: fee,
    ...fields,
  });

/** A class whose students pay 300 a year. */
const addYearlyClass = async (fields = {}) =>
  addClass(ctx, {
    age_group_id: await addAgeGroup(ctx, { payment_frequency: 'ANNUAL', annual_fee: 300 }),
    ...fields,
  });

beforeEach(() => {
  ctx.today(2026, 10, 27);
  ctx.branchFees(0, 40);
});

describe('a change to a student after the next month was billed', () => {
  test('a new discount applies to the month billed ahead', async () => {
    const student = await ctx.addStudent();
    await openApp();
    expect(billed(student)).toEqual({ '2026-2027-10': 40, '2026-2027-11': 40 });

    await saveStudent(student, { discount_percentage: 50 });

    expect(billed(student)).toEqual({ '2026-2027-10': 20, '2026-2027-11': 20 });
  });

  test('a move from a special class to a standard one applies to it', async () => {
    const special = await addSpecialClass(90);
    const standard = await addClass(ctx, { age_group_id: await addAgeGroup(ctx) });
    const student = await ctx.addStudent({ classIds: [special] });
    await openApp();
    expect(billed(student)).toEqual({ '2026-2027-10': 90, '2026-2027-11': 90 });

    await saveStudent(student, { classIds: [standard] });

    expect(billed(student)).toEqual({ '2026-2027-10': 40, '2026-2027-11': 40 });
  });

  test('the enrolment window applies to it as the student form does', async () => {
    const special = await addSpecialClass(90);
    const student = await ctx.addStudent();
    await openApp();

    await ctx.invoke('classes:updateEnrollments', { classId: special, studentIds: [student] });

    expect(billed(student)).toEqual({ '2026-2027-10': 90, '2026-2027-11': 90 });
  });

  test('a move to an age group that pays yearly leaves no monthly charge', async () => {
    const monthly = await addClass(ctx, { age_group_id: await addAgeGroup(ctx) });
    const yearly = await addYearlyClass();
    const student = await ctx.addStudent({ classIds: [monthly] });
    await openApp();

    await saveStudent(student, { classIds: [yearly] });

    expect(billed(student)).toEqual({ 'year 2026-2027': 300 });
  });

  test('a month already paid ahead stays as it was paid', async () => {
    const student = await ctx.addStudent();
    await openApp();
    await ctx.pay(student, 80); // October and November

    await saveStudent(student, { discount_percentage: 50 });
    await saveStudent(student, { status: 'inactive' });

    expect(billed(student)).toEqual({ '2026-2027-10': 40, '2026-2027-11': 40 });
  });
});

describe('a student who stops paying after the next month was billed', () => {
  /** The balance on the fees list and on the student's details. */
  async function balances(student) {
    const details = await ctx.invoke('student-fees:getBalanceSummary', student, '2026-2027');
    const list = await ctx.invoke('student-fees:getAll', '2026-2027');
    return [list.find((row) => row.id === student).balance, details.balance];
  }

  test('a student who left owes the month they started, not the next one', async () => {
    const student = await ctx.addStudent();
    await openApp();

    await saveStudent(student, { status: 'inactive' });

    expect(billed(student)).toEqual({ '2026-2027-10': 40 });
  });

  test('an exempt student owes nothing, in the list and in the details', async () => {
    const monthly = await ctx.addStudent();
    const yearly = await ctx.addStudent({ classIds: [await addYearlyClass()] });
    await openApp();

    await saveStudent(monthly, { fee_category: 'EXEMPT' });
    await saveStudent(yearly, { fee_category: 'EXEMPT' });

    expect(await balances(monthly)).toEqual([0, 0]);
    expect(await balances(yearly)).toEqual([0, 0]);
  });

  test('what an exempt student had paid is kept, and owed again if the exemption ends', async () => {
    const paid = await ctx.addStudent();
    const unpaid = await ctx.addStudent({ classIds: [await addYearlyClass()] });
    await openApp();
    await ctx.pay(paid, 30); // part of October

    for (const id of [paid, unpaid]) await saveStudent(id, { fee_category: 'EXEMPT' });
    expect([billed(paid), billed(unpaid)]).toEqual([{ '2026-2027-10': 40 }, {}]);

    for (const id of [paid, unpaid]) await saveStudent(id, { fee_category: 'CAN_PAY' });
    await openApp();
    expect(billed(paid)).toEqual({ '2026-2027-10': 40, '2026-2027-11': 40 });
    expect(billed(unpaid)).toEqual({ 'year 2026-2027': 300 });
  });
});

describe('a change to a class', () => {
  test('its new fee applies from the month billed ahead, not to the current one', async () => {
    const special = await addSpecialClass(90);
    const student = await ctx.addStudent({ classIds: [special] });
    await openApp();

    await saveClass(special, { monthly_fee: 60 });
    ctx.today(2026, 11, 3);
    await openApp();

    expect(billed(student)).toEqual({ '2026-2027-10': 90, '2026-2027-11': 60 });
  });

  test('a class that is opened bills the current month at its fee', async () => {
    // New classes are «قيد الانتظار»: until then its students pay the branch's fee.
    const special = await addSpecialClass(90, { status: 'pending' });
    const student = await ctx.addStudent({ classIds: [special] });
    await openApp();
    expect(billed(student)).toEqual({ '2026-2027-10': 40, '2026-2027-11': 40 });

    await saveClass(special, { status: 'active' });

    expect(billed(student)).toEqual({ '2026-2027-10': 90, '2026-2027-11': 90 });
  });

  // «يبقى تسجيل طلابه وحضورهم ورسومهم محفوظاً», says the window that asks before deleting a class.
  test.each([
    ['ends', (id) => saveClass(id, { status: 'completed' })],
    ['is deleted', (id) => ctx.invoke('classes:delete', id)],
  ])('a class that %s leaves what its students were billed for it', async (_what, end) => {
    const special = await addSpecialClass(90);
    const yearly = await addYearlyClass();
    const monthlyPayer = await ctx.addStudent({ classIds: [special] });
    const yearlyPayer = await ctx.addStudent({ classIds: [yearly] });
    await openApp();

    await end(special);
    await end(yearly);

    // Only the month that has not started follows: the branch's fee, without the class.
    expect(billed(monthlyPayer)).toEqual({ '2026-2027-10': 90, '2026-2027-11': 40 });
    expect(billed(yearlyPayer)).toEqual({ 'year 2026-2027': 300 });
  });

  test('a restored class bills its fee again', async () => {
    const special = await addSpecialClass(90);
    const student = await ctx.addStudent({ classIds: [special] });
    await ctx.invoke('classes:delete', special);
    await openApp();
    ctx.today(2026, 11, 3);

    await ctx.invoke('classes:restore', special);

    expect(billed(student)).toMatchObject({ '2026-2027-11': 90 });
  });

  test('a new fee leaves the charges of its exempt students alone', async () => {
    const special = await addSpecialClass(90);
    const student = await ctx.addStudent({ classIds: [special] });
    await openApp();
    const payment = await ctx.pay(student, 90);
    await saveStudent(student, { fee_category: 'EXEMPT' });
    await ctx.invoke('student-fees:deletePayment', { paymentId: payment.id });
    expect(billed(student)).toEqual({ '2026-2027-10': 90 });

    await saveClass(special, { monthly_fee: 60 });
    const { age_group_id } = ctx.get('SELECT age_group_id FROM classes WHERE id = ?', [special]);
    const group = ctx.get('SELECT * FROM age_groups WHERE id = ?', [age_group_id]);
    const { name, min_age, max_age, gender, payment_frequency } = group;
    const fields = { name, min_age, max_age, gender, payment_frequency };
    await ctx.invoke('ageGroups:update', age_group_id, { ...fields, annual_fee: 70 });

    expect(billed(student)).toEqual({ '2026-2027-10': 90 });
  });

  test('its students do not pay the month as well once they pay yearly', async () => {
    ctx.today(2026, 10, 5);
    const yearly = await addAgeGroup(ctx, { payment_frequency: 'ANNUAL', annual_fee: 300 });
    const moved = await addClass(ctx, { age_group_id: await addAgeGroup(ctx) });
    const special = await addSpecialClass(90, { age_group_id: yearly });
    const inMoved = await ctx.addStudent({ classIds: [moved] });
    const inSpecial = await ctx.addStudent({ classIds: [special] });
    await openApp();
    expect(billed(inMoved)).toEqual({ '2026-2027-10': 40 });

    await saveClass(moved, { age_group_id: yearly });
    await saveClass(special, { fee_type: 'standard' });
    ctx.today(2026, 11, 3);
    await openApp();

    expect(billed(inMoved)).toEqual({ 'year 2026-2027': 300 });
    expect(billed(inSpecial)).toEqual({ 'year 2026-2027': 300 });
  });
});
