// tests/db/studentFees.yearlyClassEnds.spec.js
// A student who pays yearly owes nothing more for the school year once their class ends or is
// deleted: what they were billed covers it. The monthly fee starts when they are in a class paid
// monthly, or with the next school year. Decided by the association after the 1.5.0 review.

const { useFeeWorld } = require('./helpers/feeWorld');
const { addClass } = require('./helpers/fixtures');
const db = require('../../src/db/db');
const { onAppStartup } = require('../../src/main/feeChargeScheduler');
const { internalGetSettingsHandler } = require('../../src/main/services/settingsStore');

const ctx = useFeeWorld();

let yearly;
let monthly;

beforeEach(async () => {
  ctx.today(2026, 9, 10);
  ctx.branchFees(20, 30);
  yearly = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 300 });
  monthly = await ctx.groupWithClass({ annual_fee: 25, monthly_fee: 40 });
});

const startUp = async () => onAppStartup((await internalGetSettingsHandler()).settings);

/** The student's charges as [school year or month, amount, status], oldest first. */
const billed = (studentId) =>
  ctx.charges(studentId).map((c) => [c.billing_month ?? c.academic_year, c.amount, c.status]);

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

/** Everything that bills or bills again, one after the other. */
const billEverything = async (studentId) => {
  await startUp();
  await ctx.invoke('student-fees:refreshStudentCharges', { studentId });
  await ctx.invoke('student-fees:refreshAllStudentCharges', {});
  await ctx.invoke('student-fees:generateAllCharges', undefined, true);
  await ctx.invoke('student-fees:resetCharges');
  await saveStudent(studentId, { contact_info: '20111222' });
};

describe.each([
  [
    'ends',
    (classId) => setClassStatus(classId, 'completed'),
    (classId) => setClassStatus(classId, 'active'),
  ],
  [
    'is deleted',
    (classId) => ctx.invoke('classes:delete', classId),
    (classId) => ctx.invoke('classes:restore', classId),
  ],
])('when the class of a yearly payer %s', (_what, end, bringBack) => {
  test('the year they paid covers them until the next school year', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(student, 300);
    ctx.today(2027, 1, 12);
    await end(yearly.classId);

    for (const [month, day] of [
      [1, 12],
      [1, 26],
      [2, 3],
      [5, 28],
      [8, 24],
    ]) {
      ctx.today(2027, month, day);
      await billEverything(student);
    }
    expect(billed(student)).toEqual([['2026-2027', 300, 'PAID']]);

    // September is billed ahead from 25 August, then the new year: as for any student without a
    // class.
    ctx.today(2027, 8, 25);
    await startUp();
    ctx.today(2027, 9, 1);
    await startUp();
    expect(billed(student)).toEqual([
      ['2026-2027', 300, 'PAID'],
      ['2027-2028-09', 30, 'UNPAID'],
      ['2027-2028', 20, 'UNPAID'],
    ]);
  });

  test('the year they have not paid, or not all, stays owed and nothing is added', async () => {
    const owing = await ctx.addStudent({ classIds: [yearly.classId] });
    const partlyPaid = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(partlyPaid, 120);
    ctx.today(2027, 1, 12);
    await end(yearly.classId);

    await billEverything(owing);
    await billEverything(partlyPaid);

    expect({ owing: billed(owing), partlyPaid: billed(partlyPaid) }).toEqual({
      owing: [['2026-2027', 300, 'UNPAID']],
      partlyPaid: [['2026-2027', 300, 'PARTIALLY_PAID']],
    });
  });

  test('a discount given afterwards still lowers the year they owe', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    ctx.today(2027, 1, 12);
    await end(yearly.classId);

    await saveStudent(student, { discount_percentage: 50 });
    expect(billed(student)).toEqual([['2026-2027', 150, 'UNPAID']]);
    await saveStudent(student, { discount_percentage: 0 });
    expect(billed(student)).toEqual([['2026-2027', 300, 'UNPAID']]);
  });

  test('a class paid monthly bills its months to the ones who join it', async () => {
    const paidUp = await ctx.addStudent({ classIds: [yearly.classId] });
    const owing = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(paidUp, 300);
    ctx.today(2027, 1, 12);
    await end(yearly.classId);

    ctx.today(2027, 3, 4);
    await ctx.invoke('classes:updateEnrollments', {
      classId: monthly.classId,
      studentIds: [paidUp, owing],
    });

    expect({ paidUp: billed(paidUp), owing: billed(owing) }).toEqual({
      paidUp: [
        ['2026-2027', 300, 'PAID'],
        ['2026-2027-03', 40, 'UNPAID'],
      ],
      owing: [
        ['2026-2027', 25, 'UNPAID'],
        ['2026-2027-03', 40, 'UNPAID'],
      ],
    });
  });

  test('a class that comes back is still paid yearly', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    ctx.today(2027, 1, 12);
    await end(yearly.classId);
    ctx.today(2027, 2, 12);
    await billEverything(student);

    await bringBack(yearly.classId);
    await billEverything(student);

    expect(billed(student)).toEqual([['2026-2027', 300, 'UNPAID']]);
  });

  test('a student who was away that day owes the same once back', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await saveStudent(student, { status: 'inactive' });
    ctx.today(2027, 1, 12);
    await end(yearly.classId);

    ctx.today(2027, 2, 12);
    await saveStudent(student, { status: 'active' });

    expect(billed(student)).toEqual([['2026-2027', 300, 'UNPAID']]);
  });
});

describe('a yearly payer taken out of the class', () => {
  test('owes nothing more for a year paid, even in part', async () => {
    const paidUp = await ctx.addStudent({ classIds: [yearly.classId] });
    const partlyPaid = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(paidUp, 300);
    await ctx.pay(partlyPaid, 120);
    ctx.today(2027, 1, 12);

    await saveStudent(paidUp, { classIds: [] });
    await ctx.invoke('classes:updateEnrollments', { classId: yearly.classId, studentIds: [] });
    await billEverything(paidUp);
    await billEverything(partlyPaid);

    expect({ paidUp: billed(paidUp), partlyPaid: billed(partlyPaid) }).toEqual({
      paidUp: [['2026-2027', 300, 'PAID']],
      partlyPaid: [['2026-2027', 300, 'PARTIALLY_PAID']],
    });
  });

  test('is billed as a student without a class when nothing was paid', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    ctx.today(2027, 1, 12);

    await saveStudent(student, { classIds: [] });

    expect(billed(student)).toEqual([
      ['2026-2027', 20, 'UNPAID'],
      ['2026-2027-01', 30, 'UNPAID'],
    ]);
  });
});

describe('which class the year was billed for', () => {
  test('a yearly class that ends while the student is in another one changes nothing', async () => {
    const second = await addClass(ctx, { age_group_id: yearly.ageGroupId });
    const student = await ctx.addStudent({ classIds: [yearly.classId, second] });
    ctx.today(2027, 1, 12);

    await setClassStatus(yearly.classId, 'completed');
    await billEverything(student);
    await setClassStatus(second, 'completed');
    await billEverything(student);

    expect(billed(student)).toEqual([['2026-2027', 300, 'UNPAID']]);
  });

  test('a dearer class that ended last school year does not count', async () => {
    const lastYear = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 350 });
    await setClassStatus(lastYear.classId, 'completed');
    const student = await ctx.addStudent({ classIds: [lastYear.classId, yearly.classId] });
    ctx.today(2027, 1, 12);
    await setClassStatus(yearly.classId, 'completed');

    await billEverything(student);

    expect(billed(student)).toEqual([['2026-2027', 300, 'UNPAID']]);
  });

  test.each([
    ['is paid monthly now', { payment_frequency: 'MONTHLY', annual_fee: 10, monthly_fee: 35 }],
    ['has no yearly fee any more', { payment_frequency: 'ANNUAL', annual_fee: 0 }],
  ])(
    'an ended class whose age group %s leaves the year as it was billed',
    async (_what, payment) => {
      const student = await ctx.addStudent({ classIds: [yearly.classId] });
      ctx.today(2027, 1, 12);
      await setClassStatus(yearly.classId, 'completed');
      const { id, name, min_age, max_age, gender } = ctx.get(
        'SELECT * FROM age_groups WHERE id = ?',
        [yearly.ageGroupId],
      );
      await ctx.invoke('ageGroups:update', id, { name, min_age, max_age, gender, ...payment });

      await billEverything(student);

      expect(billed(student)).toEqual([['2026-2027', 300, 'UNPAID']]);
    },
  );
});

describe('what is not a payment for the year', () => {
  test('a registration fee paid before joining a class paid yearly: the months start again after it', async () => {
    const student = await ctx.addStudent({ classIds: [monthly.classId] });
    await ctx.pay(student, 65);
    await saveStudent(student, { classIds: [yearly.classId] });
    ctx.today(2027, 1, 12);
    await setClassStatus(yearly.classId, 'completed');

    await startUp();

    expect(billed(student)).toEqual([
      ['2026-2027', 25, 'PAID'],
      ['2026-2027-09', 40, 'PAID'],
      ['2026-2027-01', 30, 'UNPAID'],
    ]);
  });

  test('but the same fee, paid before the class was paid yearly, is one', async () => {
    const student = await ctx.addStudent({ classIds: [monthly.classId] });
    await ctx.pay(student, 65);
    const sameFee = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 25 });
    await saveStudent(student, { classIds: [sameFee.classId] });
    ctx.today(2027, 1, 12);
    await setClassStatus(sameFee.classId, 'completed');

    await billEverything(student);

    expect(billed(student)).toEqual([
      ['2026-2027', 25, 'PAID'],
      ['2026-2027-09', 40, 'PAID'],
    ]);
  });

  test('a year not paid of a class that is paid by the month since, when it ends', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    ctx.today(2027, 1, 12);
    const { name } = ctx.get('SELECT name FROM classes WHERE id = ?', [yearly.classId]);
    const special = { name, age_group_id: yearly.ageGroupId, fee_type: 'special', monthly_fee: 15 };
    await ctx.invoke('classes:update', yearly.classId, { ...special, status: 'active' });
    const whileOpen = billed(student);

    await ctx.invoke('classes:update', yearly.classId, { ...special, status: 'completed' });
    await billEverything(student);

    expect({ whileOpen, ended: billed(student) }).toEqual({
      whileOpen: [
        ['2026-2027', 300, 'UNPAID'],
        ['2026-2027-01', 15, 'UNPAID'],
      ],
      ended: [
        ['2026-2027', 20, 'UNPAID'],
        ['2026-2027-01', 30, 'UNPAID'],
      ],
    });
  });

  test('a special class with its own fee is billed once the yearly class has ended', async () => {
    const special = await addClass(ctx, {
      age_group_id: monthly.ageGroupId,
      fee_type: 'special',
      monthly_fee: 15,
    });
    const student = await ctx.addStudent({ classIds: [yearly.classId, special] });
    ctx.today(2027, 1, 12);
    await setClassStatus(yearly.classId, 'completed');

    await billEverything(student);

    expect(billed(student)).toEqual([
      ['2026-2027', 300, 'UNPAID'],
      ['2026-2027-01', 15, 'UNPAID'],
    ]);
  });
});

// Earlier versions did not write down which annual charges pay for a whole year: migration 067 works
// it out.
describe('a year billed by an earlier version', () => {
  /** The annual charges as those versions stored them. */
  const forget = () =>
    ctx.run(
      `UPDATE student_fee_charges SET payment_frequency = 'MONTHLY', related_class_id = NULL
       WHERE fee_type = 'ANNUAL'`,
    );
  /** Opens their database with this version for the first time. */
  const update = async () => {
    ctx.run("DELETE FROM migrations WHERE name = '067-mark-yearly-payments.sql'");
    await db.closeDatabase();
    await db.initializeDatabase();
  };
  /** A month those versions billed on top of the year. */
  const addMonth = (studentId, month) =>
    ctx.run(
      `INSERT INTO student_fee_charges
         (student_id, charge_date, fee_type, description, amount, academic_year, billing_month)
       VALUES (?, '2026-12-01', 'MONTHLY', 'رسوم شهرية', 30, '2026-2027', ?)`,
      [studentId, month],
    );

  test('covers the students of a class that ends after the update', async () => {
    const raised = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 200 });
    const branchFee = await ctx.groupWithClass({ payment_frequency: 'ANNUAL' });
    const paid = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(paid, 300);
    // Billed in full then, whatever the discount.
    const owing = await ctx.addStudent({ classIds: [yearly.classId], discount_percentage: 10 });
    ctx.run('UPDATE student_fee_charges SET amount = 300 WHERE student_id = ?', [owing]);
    // The yearly fee of their class goes up after they paid.
    const paidBefore = await ctx.addStudent({ classIds: [raised.classId] });
    await ctx.pay(paidBefore, 200);
    // The class has no fee of its own: the year costs the annual fee of the branch.
    const paidBranchFee = await ctx.addStudent({ classIds: [branchFee.classId] });
    await ctx.pay(paidBranchFee, 20);
    // Billed for September in a class paid monthly first.
    const moved = await ctx.addStudent({ classIds: [monthly.classId] });
    const movedOwing = await ctx.addStudent({ classIds: [monthly.classId] });
    ctx.today(2026, 10, 2);
    await saveStudent(moved, { classIds: [yearly.classId] });
    await ctx.pay(moved, 340);
    await saveStudent(movedOwing, { classIds: [raised.classId] });
    ctx.run('UPDATE age_groups SET annual_fee = 220 WHERE id = ?', [raised.ageGroupId]);
    forget();

    ctx.today(2027, 1, 11);
    await update();
    await startUp();
    for (const { classId } of [yearly, raised, branchFee]) {
      await setClassStatus(classId, 'completed');
    }
    ctx.today(2027, 2, 3);
    await startUp();

    expect([paid, owing, paidBefore, paidBranchFee, moved, movedOwing].map(billed)).toEqual([
      [['2026-2027', 300, 'PAID']],
      [['2026-2027', 300, 'UNPAID']],
      [['2026-2027', 200, 'PAID']],
      [['2026-2027', 20, 'PAID']],
      [
        ['2026-2027', 300, 'PAID'],
        ['2026-2027-09', 40, 'PAID'],
      ],
      [
        ['2026-2027', 200, 'UNPAID'],
        ['2026-2027-09', 40, 'UNPAID'],
      ],
    ]);
  });

  test('covers the students of a class that had ended before it, from then on', async () => {
    const student = await ctx.addStudent({ classIds: [yearly.classId] });
    await ctx.pay(student, 300);
    ctx.today(2026, 12, 1);
    await setClassStatus(yearly.classId, 'completed');
    addMonth(student, '2026-2027-12');
    forget();

    ctx.today(2027, 1, 11);
    await update();
    await billEverything(student);

    // December stays as it was billed.
    expect(billed(student)).toEqual([
      ['2026-2027', 300, 'PAID'],
      ['2026-2027-12', 30, 'UNPAID'],
    ]);
  });

  test('is linked to the open class of the student, and only for the current school year', async () => {
    const ended = await addClass(ctx, { age_group_id: yearly.ageGroupId });
    await setClassStatus(ended, 'completed');
    const student = await ctx.addStudent({ classIds: [yearly.classId, ended] });
    ctx.run(
      `INSERT INTO student_fee_charges
         (student_id, charge_date, fee_type, description, amount, academic_year)
       VALUES (?, '2025-09-01', 'ANNUAL', 'رسوم سنوية', 20, '2025-2026')`,
      [student],
    );
    forget();

    await update();

    expect(
      ctx.all(
        `SELECT academic_year, payment_frequency, related_class_id FROM student_fee_charges
         WHERE student_id = ? ORDER BY academic_year`,
        [student],
      ),
    ).toEqual([
      { academic_year: '2025-2026', payment_frequency: 'MONTHLY', related_class_id: null },
      { academic_year: '2026-2027', payment_frequency: 'ANNUAL', related_class_id: yearly.classId },
    ]);
  });

  test('is not made up from a registration fee', async () => {
    const changed = await ctx.groupWithClass({ annual_fee: 35, monthly_fee: 45 });
    const cheap = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 20 });
    const second = await addClass(ctx, { age_group_id: yearly.ageGroupId });
    await setClassStatus(yearly.classId, 'completed');
    await setClassStatus(cheap.classId, 'completed');
    // Without a class since the summer: 20 for the year, 30 a month. The year of the second one's
    // last class cost 20 too.
    const withoutClass = await ctx.addStudent({ classIds: [yearly.classId] });
    const sameAmount = await ctx.addStudent({ classIds: [cheap.classId] });
    // Paid the registration fee of their class, then joined one paid yearly: at once, a month
    // later, and before that registration fee went up.
    const atOnce = await ctx.addStudent({ classIds: [monthly.classId] });
    const later = await ctx.addStudent({ classIds: [monthly.classId] });
    const beforeRise = await ctx.addStudent({ classIds: [changed.classId] });
    await ctx.pay(atOnce, 25);
    await saveStudent(atOnce, { classIds: [second] });
    await ctx.pay(later, 65);
    await ctx.pay(beforeRise, 80);
    ctx.today(2026, 10, 2);
    await saveStudent(later, { classIds: [second] });
    await saveStudent(beforeRise, { classIds: [second] });
    ctx.run('UPDATE age_groups SET annual_fee = 38 WHERE id = ?', [changed.ageGroupId]);
    forget();

    ctx.today(2026, 11, 3);
    await update();
    await startUp();
    await setClassStatus(second, 'completed');
    ctx.today(2026, 12, 3);
    await startUp();

    const november = ['2026-2027-11', 30, 'UNPAID'];
    const december = ['2026-2027-12', 30, 'UNPAID'];
    expect([withoutClass, sameAmount, atOnce, later, beforeRise].map(billed)).toEqual([
      [['2026-2027', 20, 'UNPAID'], ['2026-2027-09', 30, 'UNPAID'], november, december],
      [['2026-2027', 20, 'UNPAID'], ['2026-2027-09', 30, 'UNPAID'], november, december],
      [['2026-2027', 25, 'PAID'], december],
      [['2026-2027', 25, 'PAID'], ['2026-2027-09', 40, 'PAID'], december],
      [['2026-2027', 35, 'PAID'], ['2026-2027-09', 45, 'PAID'], december],
    ]);
  });
});
