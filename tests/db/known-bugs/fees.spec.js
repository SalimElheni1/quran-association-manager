// Bugs found by the release 1.5.0 review (docs/dev/review-2026-12-release-1.5.0.md), not fixed
// yet. Each test describes the right behaviour and is marked `test.failing`: Jest reports it as
// failed once the bug is fixed. Then change `test.failing` to `test` and move it to the spec of
// its feature.
const { useFeeWorld } = require('../helpers/feeWorld');
const { addAgeGroup, addClass } = require('../helpers/fixtures');
const { onAppStartup } = require('../../../src/main/feeChargeScheduler');
const { internalGetSettingsHandler } = require('../../../src/main/services/settingsStore');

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

// From the 25th (the default charge_generation_day) the next month is already billed.
beforeEach(() => {
  ctx.today(2026, 10, 27);
  ctx.branchFees(0, 40);
});

describe('finding 6: a change to a student after the next month was billed', () => {
  test.failing('a new discount applies to the month billed ahead', async () => {
    const student = await ctx.addStudent();
    await openApp();
    expect(billed(student)).toEqual({ '2026-2027-10': 40, '2026-2027-11': 40 });

    await saveStudent(student, { discount_percentage: 50 });

    expect(billed(student)).toEqual({ '2026-2027-10': 20, '2026-2027-11': 20 });
  });

  test.failing(
    'a move from a special class to a standard one applies to the month billed ahead',
    async () => {
      const group = await addAgeGroup(ctx);
      const special = await addClass(ctx, {
        age_group_id: group,
        fee_type: 'special',
        monthly_fee: 90,
      });
      const standard = await addClass(ctx, { age_group_id: group });
      const student = await ctx.addStudent({ classIds: [special] });
      await openApp();
      expect(billed(student)).toEqual({ '2026-2027-10': 90, '2026-2027-11': 90 });

      await saveStudent(student, { classIds: [standard] });

      expect(billed(student)).toEqual({ '2026-2027-10': 40, '2026-2027-11': 40 });
    },
  );

  test.failing('a move to an age group that pays yearly leaves no monthly charge', async () => {
    const monthly = await addClass(ctx, { age_group_id: await addAgeGroup(ctx) });
    const yearly = await addClass(ctx, {
      age_group_id: await addAgeGroup(ctx, { payment_frequency: 'ANNUAL', annual_fee: 300 }),
    });
    const student = await ctx.addStudent({ classIds: [monthly] });
    await openApp();

    await saveStudent(student, { classIds: [yearly] });

    expect(billed(student)).toEqual({ 'year 2026-2027': 300 });
  });
});

describe('finding 7: a change to a class', () => {
  test.failing('its new fee applies to the month billed ahead', async () => {
    const special = await addClass(ctx, {
      age_group_id: await addAgeGroup(ctx),
      fee_type: 'special',
      monthly_fee: 90,
    });
    const student = await ctx.addStudent({ classIds: [special] });
    await openApp();

    await saveClass(special, { monthly_fee: 60 });
    ctx.today(2026, 11, 3);
    await openApp();

    expect(billed(student)['2026-2027-11']).toBe(60);
  });

  test.failing(
    'its students stop owing its fee for the month billed ahead when it is deleted',
    async () => {
      const special = await addClass(ctx, {
        age_group_id: await addAgeGroup(ctx),
        fee_type: 'special',
        monthly_fee: 90,
      });
      const student = await ctx.addStudent({ classIds: [special] });
      await openApp();

      await ctx.invoke('classes:delete', special);
      ctx.today(2026, 11, 3);
      await openApp();

      expect(billed(student)['2026-2027-11']).not.toBe(90);
    },
  );

  test.failing(
    'moved to an age group that pays yearly, its students do not pay the month as well',
    async () => {
      ctx.today(2026, 10, 5);
      const monthly = await addAgeGroup(ctx);
      const yearly = await addAgeGroup(ctx, { payment_frequency: 'ANNUAL', annual_fee: 300 });
      const classId = await addClass(ctx, { age_group_id: monthly });
      const student = await ctx.addStudent({ classIds: [classId] });
      await openApp();
      expect(billed(student)).toEqual({ '2026-2027-10': 40 });

      await saveClass(classId, { age_group_id: yearly });
      ctx.today(2026, 11, 3);
      await openApp();

      expect(billed(student)).toEqual({ 'year 2026-2027': 300 });
    },
  );
});

describe('finding 18: a student who stops paying after the next month was billed', () => {
  test.failing('does not owe the month after they left', async () => {
    const student = await ctx.addStudent();
    await openApp();

    await saveStudent(student, { status: 'inactive' });

    expect(billed(student)['2026-2027-11']).toBeUndefined();
  });

  test.failing('owes the same in the list and in the details once exempt', async () => {
    const student = await ctx.addStudent();
    await openApp();

    await saveStudent(student, { fee_category: 'EXEMPT' });

    const details = await ctx.invoke('student-fees:getBalanceSummary', student, '2026-2027');
    const list = await ctx.invoke('student-fees:getAll', '2026-2027');
    expect(details.balance).toBe(list.find((row) => row.id === student).balance);
  });
});
