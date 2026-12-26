// tests/db/studentFees.registrationFee.spec.js
// The registration fee (the annual fee of the branch or of an age group) and the fee of the class
// are two fees. A student in a class paid yearly owes both: the registration fee and the class's
// year. Decided by the association after the 1.5.0 review.

const { useFeeWorld } = require('./helpers/feeWorld');
const { addAgeGroup, addClass } = require('./helpers/fixtures');
const { onAppStartup } = require('../../src/main/feeChargeScheduler');
const { internalGetSettingsHandler } = require('../../src/main/services/settingsStore');

const ctx = useFeeWorld();

const REGISTRATION = 'ANNUAL';
const CLASS_YEAR = 'CLASS_YEAR';
const MONTH = 'MONTHLY';

let yearly;
let monthly;

beforeEach(async () => {
  ctx.today(2026, 9, 10);
  ctx.branchFees(20, 30);
  yearly = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', class_year_fee: 300 });
  monthly = await ctx.groupWithClass();
});

const startUp = async () => onAppStartup((await internalGetSettingsHandler()).settings);

/** The student's charges as [type, amount, amount paid], oldest first. */
const billed = (studentId) =>
  ctx.charges(studentId).map((c) => [c.fee_type, c.amount, c.amount_paid]);

/** One column of the student's charges, oldest first. */
const column = (studentId, name) =>
  ctx
    .all('SELECT * FROM student_fee_charges WHERE student_id = ? ORDER BY id', [studentId])
    .map((charge) => charge[name]);

/** Saves the student form, with the classes it shows, and the given changes. */
const saveStudent = async (studentId, changes = {}) => {
  const student = await ctx.invoke('students:getById', studentId);
  const fields = Object.fromEntries(
    Object.entries(student).filter(
      ([key, value]) => value !== null && !['classes', 'surahs', 'hizbs'].includes(key),
    ),
  );
  const classIds = student.classes.map((c) => c.id);
  return ctx.invoke('students:update', studentId, { ...fields, classIds, ...changes });
};

/** Saves the class form with another status. */
const setClassStatus = (classId, status) => {
  const { name, age_group_id, fee_type } = ctx.get('SELECT * FROM classes WHERE id = ?', [classId]);
  return ctx.invoke('classes:update', classId, { name, age_group_id, fee_type, status });
};

/** Saves the age group form with the given changes. */
const saveAgeGroup = async (ageGroupId, changes) => {
  const { ageGroups } = await ctx.invoke('ageGroups:get');
  const { name, min_age, max_age, gender, payment_frequency, ...fees } = ageGroups.find(
    (group) => group.id === ageGroupId,
  );
  const { annual_fee, monthly_fee, class_year_fee } = fees;
  const saved = await ctx.invoke('ageGroups:update', ageGroupId, {
    ...{ name, min_age, max_age, gender, payment_frequency },
    ...{ annual_fee, monthly_fee, class_year_fee },
    ...changes,
  });
  expect(saved.success).toBe(true);
};

/** Everything that bills or bills again, one after the other. */
const billEverything = async (studentId) => {
  await startUp();
  await ctx.invoke('student-fees:refreshStudentCharges', { studentId });
  await ctx.invoke('student-fees:refreshAllStudentCharges', {});
  await ctx.invoke('student-fees:generateAllCharges', undefined, true);
  await ctx.invoke('student-fees:resetCharges');
  await saveStudent(studentId, { contact_info: '20111222' });
};

describe('a student in a class paid yearly', () => {
  test('owes the registration fee and the year of the class, once a school year, and no month', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    const paysMonthly = await ctx.addStudent({ classIds: [monthly.classId] });
    for (const month of [10, 11, 12]) {
      ctx.today(2026, month, 5);
      await billEverything(student);
    }

    expect({ student: billed(student), paysMonthly: billed(paysMonthly) }).toEqual({
      student: [
        [REGISTRATION, 20, 0],
        [CLASS_YEAR, 300, 0],
      ],
      paysMonthly: [
        [REGISTRATION, 20, 0],
        [MONTH, 30, 0],
        [MONTH, 30, 0],
        [MONTH, 30, 0],
        [MONTH, 30, 0],
      ],
    });
    expect(await ctx.invoke('student-fees:getBalanceSummary', student, '2026-2027')).toMatchObject({
      totalDue: 320,
      balance: 320,
    });

    ctx.today(2027, 9, 1);
    await startUp();
    expect(billed(student).slice(2)).toEqual([
      [REGISTRATION, 20, 0],
      [CLASS_YEAR, 300, 0],
    ]);
  });

  test('sees which is which in the fee details', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });

    const { charges } = await ctx.invoke('student-fees:getBalanceSummary', student, '2026-2027');

    expect(charges.map((c) => c.description)).toEqual([
      'معلوم الترسيم - 2026-2027',
      'رسوم الفصل السنوية - 2026-2027',
    ]);
  });

  test('pays the registration fee first, then the year, then the months of a class joined later', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(student, 50);
    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 20],
      [CLASS_YEAR, 300, 30],
    ]);

    await saveStudent(student, { classIds: [monthly.classId] });
    await ctx.pay(student, 280);
    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 20],
      [CLASS_YEAR, 300, 300],
      [MONTH, 30, 10],
    ]);
  });

  test('has both reduced by a discount', async () => {
    const half = await ctx.addStudent({ classIds: [yearly.classId], discount_percentage: 50 });
    const free = await ctx.addStudent({ classIds: [yearly.classId], discount_percentage: 100 });
    const later = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(later, 20);

    await saveStudent(later, { discount_percentage: 10 });
    await billEverything(free);

    expect([half, free, later].map(billed)).toEqual([
      [
        [REGISTRATION, 10, 0],
        [CLASS_YEAR, 150, 0],
      ],
      [],
      [
        [REGISTRATION, 20, 20],
        [CLASS_YEAR, 270, 0],
      ],
    ]);
  });

  test('owes neither once exempt, except what is paid', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    const paidTheFirst = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(paidTheFirst, 20);

    await saveStudent(student, { fee_category: 'EXEMPT' });
    await saveStudent(paidTheFirst, { fee_category: 'EXEMPT' });

    expect([student, paidTheFirst].map(billed)).toEqual([[], [[REGISTRATION, 20, 20]]]);
  });

  test('finds both again when deleted, then restored', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(student, 20);
    await ctx.invoke('students:delete', student);
    await startUp();

    await ctx.invoke('students:restore', student);
    await billEverything(student);

    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 20],
      [CLASS_YEAR, 300, 0],
    ]);
  });
});

describe('the registration fee of an age group paid yearly', () => {
  test('is the one of the group when it has one, 0 when the yearly fee includes it', async () => {
    const own = await ctx.groupWithClass({
      payment_frequency: 'ANNUAL',
      annual_fee: 15,
      class_year_fee: 200,
    });
    const included = await ctx.groupWithClass({
      payment_frequency: 'ANNUAL',
      annual_fee: 0,
      class_year_fee: 200,
    });
    const inOwn = await ctx.addStudent({ classIds: [own.classId] });
    const inIncluded = await ctx.addStudent({ classIds: [included.classId] });
    await billEverything(inIncluded);

    expect([inOwn, inIncluded].map(billed)).toEqual([
      [
        [REGISTRATION, 15, 0],
        [CLASS_YEAR, 200, 0],
      ],
      [[CLASS_YEAR, 200, 0]],
    ]);
  });

  test('typed as 0 after it was billed, goes with a reset, except where it is paid', async () => {
    const [unpaid, paidIt, paidAll] = [
      await ctx.addStudent({ classIds: [yearly.classId] }),
      await ctx.addStudent({ classIds: [yearly.classId] }),
      await ctx.addStudent({ classIds: [yearly.classId] }),
    ];
    await ctx.pay(paidIt, 20);
    await ctx.pay(paidAll, 320);
    // As the update leaves a student who had paid their year: the registration fee is missing.
    const paidTheYear = await ctx.addStudent({ classIds: [yearly.classId] });
    ctx.run("DELETE FROM student_fee_charges WHERE student_id = ? AND fee_type = 'ANNUAL'", [
      paidTheYear,
    ]);
    await ctx.pay(paidTheYear, 300);
    await startUp();
    expect(billed(paidTheYear)).toEqual([
      [CLASS_YEAR, 300, 300],
      [REGISTRATION, 20, 0],
    ]);

    await saveAgeGroup(yearly.ageGroupId, { annual_fee: 0 });
    await ctx.invoke('student-fees:resetCharges');
    await billEverything(unpaid);

    expect([unpaid, paidIt, paidAll, paidTheYear].map(billed)).toEqual([
      [[CLASS_YEAR, 300, 0]],
      [
        [REGISTRATION, 20, 20],
        [CLASS_YEAR, 300, 0],
      ],
      [
        [REGISTRATION, 20, 20],
        [CLASS_YEAR, 300, 300],
      ],
      [[CLASS_YEAR, 300, 300]],
    ]);
  });

  test('is asked of nobody in a branch without one: the yearly fee is billed all the same', async () => {
    ctx.branchFees(0, 30);
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    ctx.today(2027, 9, 1);
    await startUp();

    expect(billed(student)).toEqual([
      [CLASS_YEAR, 300, 0],
      [CLASS_YEAR, 300, 0],
    ]);
  });

  test('is all its students owe while it has no yearly fee', async () => {
    const noFee = await ctx.groupWithClass({ payment_frequency: 'ANNUAL' });
    const student = await ctx.addStudent({ classIds: [noFee.classId] });
    ctx.today(2026, 11, 5);
    await billEverything(student);

    expect(billed(student)).toEqual([[REGISTRATION, 20, 0]]);

    // The fee typed later is asked at once, for this school year too, whatever is already paid.
    await ctx.pay(student, 20);
    await saveAgeGroup(noFee.ageGroupId, { class_year_fee: 250 });
    const both = [
      [REGISTRATION, 20, 20],
      [CLASS_YEAR, 250, 0],
    ];
    expect(billed(student)).toEqual(both);
    await billEverything(student);
    expect(billed(student)).toEqual(both);

    // From then on the registration fee pays for no year.
    await saveStudent(student, { classIds: [] });
    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 20],
      [MONTH, 30, 0],
    ]);
  });
});

// A branch whose annual fee was the price of the year, typed apart from the registration fee now.
describe('a yearly fee typed for an age group whose students paid the year as their annual fee', () => {
  test.each([
    ['the same', 300],
    ['higher', 320],
    ['as far from what they paid as the registration fee', 580],
  ])('is not asked again of the ones who paid: %s', async (_what, classYearFee) => {
    ctx.branchFees(300, 30);
    const { ageGroupId, classId } = await ctx.groupWithClass({ payment_frequency: 'ANNUAL' });
    const paidUp = await ctx.addStudent({ classIds: [classId] });
    const paidPart = await ctx.addStudent({ classIds: [classId] });
    const owing = await ctx.addStudent({ classIds: [classId], discount_percentage: 10 });
    await ctx.pay(paidUp, 300);
    await ctx.pay(paidPart, 100);
    ctx.today(2026, 11, 5);

    ctx.branchFees(20, 30);
    await saveAgeGroup(ageGroupId, { class_year_fee: classYearFee });
    await startUp();

    expect([paidUp, paidPart, owing].map(billed)).toEqual([
      [
        [CLASS_YEAR, 300, 300],
        [REGISTRATION, 20, 0],
      ],
      [
        [CLASS_YEAR, 300, 100],
        [REGISTRATION, 20, 0],
      ],
      [
        [CLASS_YEAR, 270, 0],
        [REGISTRATION, 18, 0],
      ],
    ]);
    expect(column(paidUp, 'description')).toEqual([
      'رسوم الفصل السنوية - 2026-2027',
      'معلوم الترسيم - 2026-2027',
    ]);
  });

  test('is asked of the ones who paid a registration fee, however high it was', async () => {
    ctx.branchFees(280, 30);
    const student = await ctx.addStudent({ classIds: [monthly.classId] });
    await ctx.pay(student, 280);

    ctx.branchFees(20, 30);
    await saveStudent(student, { classIds: [yearly.classId] });
    await billEverything(student);

    expect(billed(student)).toEqual([
      [REGISTRATION, 280, 280],
      [CLASS_YEAR, 300, 0],
    ]);
  });
});

describe.each([
  ['has ended', (classId) => setClassStatus(classId, 'completed')],
  ['was deleted', (classId) => ctx.invoke('classes:delete', classId)],
])('a yearly fee typed once the class %s', (_what, end) => {
  test('is the year its students were billed, and asks for the registration fee apart', async () => {
    ctx.branchFees(300, 30);
    const { ageGroupId, classId } = await ctx.groupWithClass({ payment_frequency: 'ANNUAL' });
    const paidUp = await ctx.addStudent({ classIds: [classId] });
    const owing = await ctx.addStudent({ classIds: [classId] });
    await ctx.pay(paidUp, 300);
    ctx.today(2027, 1, 12);
    await end(classId);

    ctx.branchFees(20, 30);
    await saveAgeGroup(ageGroupId, { class_year_fee: 320 });
    await billEverything(paidUp);
    await billEverything(owing);

    expect([paidUp, owing].map(billed)).toEqual([
      [
        [CLASS_YEAR, 300, 300],
        [REGISTRATION, 20, 0],
      ],
      [
        [CLASS_YEAR, 320, 0],
        [REGISTRATION, 20, 0],
      ],
    ]);
  });

  test('is not asked of students who only owed the registration fee', async () => {
    const { ageGroupId, classId } = await ctx.groupWithClass({ payment_frequency: 'ANNUAL' });
    const paidUp = await ctx.addStudent({ classIds: [classId] });
    const owing = await ctx.addStudent({ classIds: [classId] });
    await ctx.pay(paidUp, 20);
    ctx.today(2027, 1, 12);
    await end(classId);

    await saveAgeGroup(ageGroupId, { class_year_fee: 320 });
    await billEverything(paidUp);
    await billEverything(owing);

    expect([paidUp, owing].map(billed)).toEqual([
      [[REGISTRATION, 20, 20]],
      [[REGISTRATION, 20, 0]],
    ]);
  });
});

describe('a student who joins a class paid yearly during the year', () => {
  test('owes its year, on top of the registration fee already paid', async () => {
    const paidUp = await ctx.addStudent({ classIds: [monthly.classId] });
    const owing = await ctx.addStudent({ classIds: [monthly.classId] });
    await ctx.pay(paidUp, 50);
    ctx.today(2026, 11, 5);
    await startUp();

    await saveStudent(paidUp, { classIds: [yearly.classId] });
    await ctx.invoke('classes:updateEnrollments', {
      classId: yearly.classId,
      studentIds: [paidUp, owing],
    });
    await ctx.invoke('classes:updateEnrollments', { classId: monthly.classId, studentIds: [] });
    await billEverything(paidUp);
    await billEverything(owing);

    // The month in which they join goes when it is not paid, as before.
    expect([paidUp, owing].map(billed)).toEqual([
      [
        [REGISTRATION, 20, 20],
        [MONTH, 30, 30],
        [CLASS_YEAR, 300, 0],
      ],
      [
        [REGISTRATION, 20, 0],
        [MONTH, 30, 0],
        [CLASS_YEAR, 300, 0],
      ],
    ]);
  });

  test('who leaves it before paying anything for it pays by the month again', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(student, 20);
    ctx.today(2026, 11, 5);

    await saveStudent(student, { classIds: [] });
    await billEverything(student);

    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 20],
      [MONTH, 30, 0],
    ]);
  });

  test('who leaves it after a payment for it owes nothing more, but a class with its own fee', async () => {
    // Its yearly fee includes the registration fee.
    const included = await ctx.groupWithClass({
      payment_frequency: 'ANNUAL',
      annual_fee: 0,
      class_year_fee: 200,
    });
    const special = await addClass(ctx, {
      ...{ age_group_id: monthly.ageGroupId, fee_type: 'special', monthly_fee: 15 },
    });
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    const allIncluded = await ctx.addStudent({ classIds: [included.classId] });
    const toSpecial = await ctx.addStudent({ classIds: [included.classId] });
    for (const id of [student, allIncluded, toSpecial]) await ctx.pay(id, 100);
    ctx.today(2026, 11, 5);

    await saveStudent(student, { classIds: [] });
    await saveStudent(allIncluded, { classIds: [] });
    await saveStudent(toSpecial, { classIds: [special] });
    for (const id of [student, allIncluded, toSpecial]) await billEverything(id);

    expect([student, allIncluded, toSpecial].map(billed)).toEqual([
      [
        [REGISTRATION, 20, 20],
        [CLASS_YEAR, 300, 80],
      ],
      [[CLASS_YEAR, 200, 100]],
      [
        [CLASS_YEAR, 200, 100],
        [MONTH, 15, 0],
      ],
    ]);
  });

  test('who moves to another class paid yearly owes the year of that one, unless something is paid', async () => {
    const dearer = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', class_year_fee: 400 });
    const owing = await ctx.addStudent({ classIds: [yearly.classId] });
    const paidUp = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(paidUp, 320);

    await saveStudent(owing, { classIds: [dearer.classId] });
    await saveStudent(paidUp, { classIds: [dearer.classId] });
    for (const student of [owing, paidUp]) {
      expect(column(student, 'related_class_id')).toEqual([null, dearer.classId]);
    }
    ctx.today(2027, 1, 12);
    await setClassStatus(dearer.classId, 'completed');
    await billEverything(owing);
    await billEverything(paidUp);

    expect([owing, paidUp].map(billed)).toEqual([
      [
        [REGISTRATION, 20, 0],
        [CLASS_YEAR, 400, 0],
      ],
      [
        [REGISTRATION, 20, 20],
        [CLASS_YEAR, 300, 300],
      ],
    ]);
  });
});

describe.each([
  ['ends', (classId) => setClassStatus(classId, 'completed')],
  ['is deleted', (classId) => ctx.invoke('classes:delete', classId)],
])('when the class paid yearly %s', (_what, end) => {
  test('its students owe the registration fee and the year, and nothing more', async () => {
    const included = await ctx.groupWithClass({
      payment_frequency: 'ANNUAL',
      annual_fee: 0,
      class_year_fee: 200,
    });
    const owing = await ctx.addStudent({ classIds: [yearly.classId] });
    const paidUp = await ctx.addStudent({ classIds: [yearly.classId] });
    const allIncluded = await ctx.addStudent({ classIds: [included.classId] });
    await ctx.pay(paidUp, 320);
    ctx.today(2027, 1, 12);
    await end(yearly.classId);
    await end(included.classId);

    for (const month of [1, 2, 6]) {
      ctx.today(2027, month, 26);
      await billEverything(owing);
      await billEverything(paidUp);
      await billEverything(allIncluded);
    }

    expect([owing, paidUp, allIncluded].map(billed)).toEqual([
      [
        [REGISTRATION, 20, 0],
        [CLASS_YEAR, 300, 0],
      ],
      [
        [REGISTRATION, 20, 20],
        [CLASS_YEAR, 300, 300],
      ],
      [[CLASS_YEAR, 200, 0]],
    ]);
  });

  test('a student taken out of it with nothing paid for it pays by the month again', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(student, 20);
    ctx.today(2027, 1, 12);
    await end(yearly.classId);
    await billEverything(student);

    ctx.run('DELETE FROM class_students WHERE student_id = ?', [student]);
    await billEverything(student);

    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 20],
      [MONTH, 30, 0],
    ]);
  });

  test('its year is still owed when its fee was emptied and the payment is cancelled', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    const payment = await ctx.pay(student, 320);
    await saveAgeGroup(yearly.ageGroupId, { class_year_fee: null });
    await ctx.invoke('student-fees:resetCharges');
    ctx.today(2027, 1, 12);
    await end(yearly.classId);

    await ctx.invoke('student-fees:deletePayment', { paymentId: payment.id });
    await billEverything(student);

    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 0],
      [CLASS_YEAR, 300, 0],
    ]);
  });

  test('a year with nothing paid follows a discount, and the fee of its age group while it has one', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    ctx.today(2027, 1, 12);
    await end(yearly.classId);

    await saveStudent(student, { discount_percentage: 50 });
    expect(billed(student)).toEqual([
      [REGISTRATION, 10, 0],
      [CLASS_YEAR, 150, 0],
    ]);

    await saveStudent(student, { discount_percentage: 0 });
    await saveAgeGroup(yearly.ageGroupId, { class_year_fee: 280, annual_fee: 25 });
    await ctx.invoke('student-fees:resetCharges');
    expect(billed(student)).toEqual([
      [REGISTRATION, 25, 0],
      [CLASS_YEAR, 280, 0],
    ]);

    await saveAgeGroup(yearly.ageGroupId, { class_year_fee: null });
    await billEverything(student);
    expect(billed(student)).toEqual([
      [REGISTRATION, 25, 0],
      [CLASS_YEAR, 280, 0],
    ]);

    await saveAgeGroup(yearly.ageGroupId, { payment_frequency: 'MONTHLY', class_year_fee: 310 });
    await billEverything(student);
    expect(billed(student)).toEqual([
      [REGISTRATION, 25, 0],
      [CLASS_YEAR, 280, 0],
    ]);
  });
});

describe('a change of the age group', () => {
  test('a new yearly fee applies to what is billed next, or to what is not paid with a reset', async () => {
    const before = await ctx.addStudent({ classIds: [yearly.classId] });
    const paidPart = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(paidPart, 100);

    await saveAgeGroup(yearly.ageGroupId, { class_year_fee: 330 });
    const after = await ctx.addStudent({ classIds: [yearly.classId] });
    const year = (studentId) => billed(studentId).find(([type]) => type === CLASS_YEAR)[1];
    expect([before, paidPart, after].map(year)).toEqual([300, 300, 330]);

    await ctx.invoke('student-fees:resetCharges');
    expect([before, paidPart, after].map(year)).toEqual([330, 300, 330]);
  });

  test('from monthly to yearly bills the year to all its students, the registration fee stays', async () => {
    const paidUp = await ctx.addStudent({ classIds: [monthly.classId] });
    const owing = await ctx.addStudent({ classIds: [monthly.classId] });
    await ctx.pay(paidUp, 50);

    await saveAgeGroup(monthly.ageGroupId, { payment_frequency: 'ANNUAL', class_year_fee: 250 });

    expect([paidUp, owing].map(billed)).toEqual([
      [
        [REGISTRATION, 20, 20],
        [MONTH, 30, 30],
        [CLASS_YEAR, 250, 0],
      ],
      [
        [REGISTRATION, 20, 0],
        [CLASS_YEAR, 250, 0],
      ],
    ]);
  });

  test('from yearly to monthly bills the months, and drops a year with nothing paid', async () => {
    const paidPart = await ctx.addStudent({ classIds: [yearly.classId] });
    const owing = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(paidPart, 100);

    await saveAgeGroup(yearly.ageGroupId, { payment_frequency: 'MONTHLY', monthly_fee: 45 });

    expect([paidPart, owing].map(billed)).toEqual([
      [
        [REGISTRATION, 20, 20],
        [CLASS_YEAR, 300, 80],
        [MONTH, 45, 0],
      ],
      [
        [REGISTRATION, 20, 0],
        [MONTH, 45, 0],
      ],
    ]);
  });

  test('the yearly fee of an age group paid monthly is asked of nobody', async () => {
    const group = await ctx.groupWithClass({ class_year_fee: 500, monthly_fee: 40 });
    const student = await ctx.addStudent({ classIds: [group.classId] });

    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 0],
      [MONTH, 40, 0],
    ]);
  });
});

describe('a student in several classes', () => {
  test('of age groups with other yearly fees pays the higher one until a group is chosen', async () => {
    const dearer = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', class_year_fee: 400 });
    const student = await ctx.addStudent({ classIds: [yearly.classId, dearer.classId] });
    const inList = async () => {
      const list = await ctx.invoke('student-fees:getAll', '2026-2027');
      return list.find((row) => row.id === student);
    };
    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 0],
      [CLASS_YEAR, 400, 0],
    ]);
    expect(await inList()).toMatchObject({ totalDue: 420, needsFeeGroupChoice: true });

    await ctx.invoke('student-fees:setFeeGroup', {
      studentId: student,
      ageGroupId: yearly.ageGroupId,
    });

    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 0],
      [CLASS_YEAR, 300, 0],
    ]);
    expect(await inList()).toMatchObject({ totalDue: 320, needsFeeGroupChoice: false });
  });

  test('of age groups paid yearly has nothing to choose for a monthly fee they never ask', async () => {
    const same = { payment_frequency: 'ANNUAL', class_year_fee: 300 };
    const other = await ctx.groupWithClass({ ...same, monthly_fee: 45 });
    const otherRegistration = await ctx.groupWithClass({ ...same, annual_fee: 25 });
    const needsChoice = async (classIds) => {
      const student = await ctx.addStudent({ classIds });
      const list = await ctx.invoke('student-fees:getAll', '2026-2027');
      return list.find((row) => row.id === student).needsFeeGroupChoice;
    };

    expect({
      monthlyFee: await needsChoice([yearly.classId, other.classId]),
      registrationFee: await needsChoice([yearly.classId, otherRegistration.classId]),
    }).toEqual({ monthlyFee: false, registrationFee: true });
  });

  test('pays the dearer school year, the registration fee included', async () => {
    const dearerInAll = await ctx.groupWithClass({
      payment_frequency: 'ANNUAL',
      annual_fee: 60,
      class_year_fee: 290,
    });
    const student = await ctx.addStudent({ classIds: [yearly.classId, dearerInAll.classId] });

    expect(billed(student)).toEqual([
      [REGISTRATION, 60, 0],
      [CLASS_YEAR, 290, 0],
    ]);
  });

  test('a special class of an age group paid yearly bills its own fee only, every month', async () => {
    const special = await addClass(ctx, {
      age_group_id: yearly.ageGroupId,
      fee_type: 'special',
      monthly_fee: 15,
    });
    const student = await ctx.addStudent({ classIds: [special] });
    await billEverything(student);

    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 0],
      [MONTH, 15, 0],
    ]);
  });
});

describe('the yearly charges of a student', () => {
  test('are one of each per school year: the database refuses a second one', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });

    for (const feeType of [REGISTRATION, CLASS_YEAR]) {
      expect(() =>
        ctx.run(
          `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, amount, academic_year)
           VALUES (?, '2026-10-01', ?, 5, '2026-2027')`,
          [student, feeType],
        ),
      ).toThrow(/UNIQUE/);
    }
  });

  test('billed twice by a database without that rule, lose the unpaid copy with a reset', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(student, 320);
    ctx.run('DROP INDEX uq_fee_charges_class_year');
    ctx.run(
      `INSERT INTO student_fee_charges (student_id, charge_date, fee_type, amount, academic_year)
       VALUES (?, '2026-10-01', 'CLASS_YEAR', 300, '2026-2027')`,
      [student],
    );

    const result = await ctx.invoke('student-fees:resetCharges');

    expect(result.duplicatesRemoved).toBe(1);
    expect(billed(student)).toEqual([
      [REGISTRATION, 20, 20],
      [CLASS_YEAR, 300, 300],
    ]);
  });
});

describe('an age group', () => {
  test('keeps the yearly fee of its classes, and refuses one below 0', async () => {
    const id = await addAgeGroup(ctx, { payment_frequency: 'ANNUAL', class_year_fee: 199.5 });
    const read = async () => {
      const { ageGroups } = await ctx.invoke('ageGroups:get');
      return ageGroups.find((group) => group.id === id).class_year_fee;
    };
    expect(await read()).toBe(199.5);

    await saveAgeGroup(id, { class_year_fee: null });
    expect(await read()).toBeNull();

    ctx.expectErrorLogs();
    const refused = await ctx.invoke('ageGroups:create', {
      ...{ name: 'فئة', min_age: 6, max_age: 9, gender: 'any' },
      class_year_fee: -1,
    });
    expect(refused.success).toBe(false);
  });
});
