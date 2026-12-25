// Migration 068: a student in a class paid yearly owed one amount for the school year, the annual
// fee of the class's age group. It becomes the yearly fee of the class, next to the registration fee
// every student owes. The charges are written as version 1.5.0 stored them.

const { useFeeWorld } = require('./helpers/feeWorld');
const { addClass } = require('./helpers/fixtures');
const db = require('../../src/db/db');
const { onAppStartup } = require('../../src/main/feeChargeScheduler');
const { internalGetSettingsHandler } = require('../../src/main/services/settingsStore');

const ctx = useFeeWorld();

const startUp = async () => onAppStartup((await internalGetSettingsHandler()).settings);

/** Opens a database of version 1.5.0 with this version for the first time. */
const update = async () => {
  ctx.run("DELETE FROM migrations WHERE name >= '067'");
  await db.closeDatabase();
  await db.initializeDatabase();
  await startUp();
};

/** An age group with a class, with the fees typed in version 1.5.0. */
const oldGroup = async (paymentFrequency, annualFee, monthlyFee = null) => {
  const { ageGroupId, classId } = await ctx.groupWithClass({ payment_frequency: paymentFrequency });
  ctx.run('UPDATE age_groups SET annual_fee = ?, monthly_fee = ? WHERE id = ?', [
    annualFee,
    monthlyFee,
    ageGroupId,
  ]);
  return { ageGroupId, classId };
};

/** A student with what version 1.5.0 billed them: the year as [amount, paid], months as [month, amount, paid]. */
const oldStudent = async (classIds, year, months = [], fields = {}) => {
  const id = await ctx.addStudent({ classIds, ...fields });
  ctx.run('DELETE FROM student_fee_charges WHERE student_id = ?', [id]);
  const insert = (type, description, month, [amount, paid]) =>
    ctx.run(
      `INSERT INTO student_fee_charges
         (student_id, charge_date, fee_type, description, amount, amount_paid, status,
          academic_year, billing_month)
       VALUES (?, '2026-09-10', ?, ?, ?, ?, ?, '2026-2027', ?)`,
      [
        id,
        type,
        description,
        amount,
        paid,
        paid >= amount ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'UNPAID',
        month,
      ],
    );
  if (year) insert('ANNUAL', 'رسوم سنوية - 2026-2027', null, year);
  for (const [month, ...amounts] of months) {
    insert('MONTHLY', 'رسوم شهرية - 2026-2027', `2026-2027-${month}`, amounts);
  }
  return id;
};

/** The class whose year the student's charge pays for. */
const yearClass = (studentId) =>
  ctx.get(
    "SELECT related_class_id FROM student_fee_charges WHERE student_id = ? AND fee_type = 'CLASS_YEAR'",
    [studentId],
  )?.related_class_id;

/** The student's charges as [name or month, amount, amount paid], oldest first. */
const billed = (studentId) =>
  ctx
    .all(
      `SELECT * FROM student_fee_charges
       WHERE student_id = ? AND cancelled_at IS NULL ORDER BY id`,
      [studentId],
    )
    .map((c) => [c.billing_month?.slice(-2) ?? c.description, c.amount, c.amount_paid]);

const REGISTRATION = 'معلوم الترسيم - 2026-2027';
const CLASS_YEAR = 'رسوم الفصل السنوية - 2026-2027';

let yearly;
let monthly;

beforeEach(async () => {
  ctx.today(2026, 11, 5);
  ctx.branchFees(20, 30);
  yearly = await oldGroup('ANNUAL', 300);
  monthly = await oldGroup('MONTHLY', 25, 40);
});

describe('the fees of the age groups', () => {
  test('paid yearly: the annual fee becomes the yearly fee when it is above the branch one', async () => {
    const others = {
      noFee: await oldGroup('ANNUAL', null),
      sameAsBranch: await oldGroup('ANNUAL', 20),
      lower: await oldGroup('ANNUAL', 15),
      free: await oldGroup('ANNUAL', 0),
    };

    await update();

    const fees = ({ ageGroupId }) =>
      Object.values(
        ctx.get('SELECT annual_fee, monthly_fee, class_year_fee FROM age_groups WHERE id = ?', [
          ageGroupId,
        ]),
      );
    expect({
      yearly: fees(yearly),
      monthly: fees(monthly),
      noFee: fees(others.noFee),
      sameAsBranch: fees(others.sameAsBranch),
      lower: fees(others.lower),
      free: fees(others.free),
    }).toEqual({
      yearly: [null, null, 300],
      monthly: [25, 40, null],
      noFee: [null, null, null],
      sameAsBranch: [20, null, null],
      lower: [15, null, null],
      free: [0, null, null],
    });
  });

  test('of a branch without an annual fee: its students owe what they owed', async () => {
    ctx.run("DELETE FROM settings WHERE key = 'annual_fee'");
    const paidUp = await oldStudent([yearly.classId], [300, 300]);
    const newcomer = await oldStudent([yearly.classId], null);

    await update();

    expect([paidUp, newcomer].map(billed)).toEqual([
      [[CLASS_YEAR, 300, 300]],
      [[CLASS_YEAR, 300, 0]],
    ]);
  });
});

describe('the school year of a class paid yearly', () => {
  test('stays as it was billed, and the registration fee is asked for on top of it', async () => {
    const paid = await oldStudent([yearly.classId], [300, 300]);
    const partlyPaid = await oldStudent([yearly.classId], [300, 120]);
    const owing = await oldStudent([yearly.classId], [300, 0]);
    // The yearly fee has gone up since they were billed: for one of them after a month elsewhere.
    const olderFee = await oldStudent([yearly.classId], [280, 280]);
    const olderFeeOwed = await oldStudent([yearly.classId], [280, 0]);
    const olderFeeAfterAMonth = await oldStudent([yearly.classId], [280, 280], [['09', 40, 40]]);
    // It has more than doubled: they paid less than half of it, for the year all the same.
    const muchOlderFee = await oldStudent([yearly.classId], [120, 120]);
    // Half way between the dearer registration fee (25) and the yearly fee, with their discount.
    const halfWay = await oldStudent([yearly.classId], [162.5, 0]);

    await update();
    ctx.today(2027, 2, 3);
    await startUp();

    const year = (amount, amountPaid) => [
      [CLASS_YEAR, amount, amountPaid],
      [REGISTRATION, 20, 0],
    ];
    expect({
      paid: billed(paid),
      partlyPaid: billed(partlyPaid),
      owing: billed(owing),
      olderFee: billed(olderFee),
      olderFeeOwed: billed(olderFeeOwed),
      olderFeeAfterAMonth: billed(olderFeeAfterAMonth),
      muchOlderFee: billed(muchOlderFee),
      halfWay: billed(halfWay),
    }).toEqual({
      paid: year(300, 300),
      partlyPaid: year(300, 120),
      owing: year(300, 0),
      olderFee: year(280, 280),
      olderFeeOwed: year(280, 0),
      olderFeeAfterAMonth: [
        [CLASS_YEAR, 280, 280],
        ['09', 40, 40],
        [REGISTRATION, 20, 0],
      ],
      muchOlderFee: year(120, 120),
      halfWay: year(162.5, 0),
    });
  });

  test('is the one of the open class of a student in several, never of a special class', async () => {
    const dearer = await oldGroup('ANNUAL', 450);
    const ended = await addClass(ctx, { age_group_id: yearly.ageGroupId });
    const special = await addClass(ctx, {
      ...{ age_group_id: yearly.ageGroupId, fee_type: 'special', monthly_fee: 15 },
    });
    ctx.run("UPDATE classes SET status = 'completed' WHERE id = ?", [ended]);
    // Billed before the yearly fees went up, along with a month.
    const month = [['10', 15, 15]];
    const inOpenAndEnded = await oldStudent([yearly.classId, ended], [280, 280], month);
    const inSpecialToo = await oldStudent([dearer.classId, special], [400, 400], month);

    await update();

    expect([inOpenAndEnded, inSpecialToo].map(yearClass)).toEqual([yearly.classId, dearer.classId]);
  });

  test('is asked of the students who were billed the registration fee only, before joining it', async () => {
    const paid = await oldStudent([yearly.classId], [25, 25], [['09', 40, 40]]);
    const paidAtOnce = await oldStudent([yearly.classId], [25, 25]);
    const owing = await oldStudent([yearly.classId], [25, 0], [['09', 40, 0]]);
    // The registration fee has changed since they were billed.
    const olderFee = await oldStudent([yearly.classId], [35, 35], [['09', 40, 40]]);
    const olderFeeOwed = await oldStudent([yearly.classId], [35, 0], [['09', 40, 0]]);
    // The registration fee of another age group paid yearly, which asks for nothing more.
    await oldGroup('ANNUAL', 15);
    const lowerFee = await oldStudent([yearly.classId], [15, 15]);

    await update();
    ctx.today(2027, 2, 3);
    await startUp();

    expect(billed(lowerFee)).toEqual([
      [REGISTRATION, 15, 15],
      [CLASS_YEAR, 300, 0],
    ]);
    expect([paid, paidAtOnce, owing, olderFee, olderFeeOwed].map(billed)).toEqual([
      [
        [REGISTRATION, 25, 25],
        ['09', 40, 40],
        [CLASS_YEAR, 300, 0],
      ],
      [
        [REGISTRATION, 25, 25],
        [CLASS_YEAR, 300, 0],
      ],
      [
        [REGISTRATION, 25, 0],
        ['09', 40, 0],
        [CLASS_YEAR, 300, 0],
      ],
      [
        [REGISTRATION, 35, 35],
        ['09', 40, 40],
        [CLASS_YEAR, 300, 0],
      ],
      [
        [REGISTRATION, 35, 0],
        ['09', 40, 0],
        [CLASS_YEAR, 300, 0],
      ],
    ]);
  });

  test('of a class that has ended or was deleted covers its students all the same', async () => {
    const ended = await addClass(ctx, { age_group_id: yearly.ageGroupId });
    const deleted = await addClass(ctx, { age_group_id: yearly.ageGroupId });
    const paid = await oldStudent([ended], [300, 300], [['10', 30, 0]]);
    const owing = await oldStudent([deleted], [300, 0]);
    // Billed before the yearly fee went up.
    const paidBefore = await oldStudent([deleted], [280, 280]);
    const owingBefore = await oldStudent([ended], [280, 0], [['10', 30, 0]]);
    ctx.run("UPDATE classes SET status = 'completed' WHERE id = ?", [ended]);
    ctx.run("UPDATE classes SET deleted_at = '2026-10-20 10:00:00' WHERE id = ?", [deleted]);

    await update();
    ctx.today(2027, 2, 3);
    await startUp();

    expect([paid, owing, paidBefore, owingBefore].map(billed)).toEqual([
      [
        [CLASS_YEAR, 300, 300],
        ['10', 30, 0],
        [REGISTRATION, 20, 0],
      ],
      [
        [CLASS_YEAR, 300, 0],
        [REGISTRATION, 20, 0],
      ],
      [
        [CLASS_YEAR, 280, 280],
        [REGISTRATION, 20, 0],
      ],
      [
        [CLASS_YEAR, 280, 0],
        ['10', 30, 0],
        [REGISTRATION, 20, 0],
      ],
    ]);
  });

  test('paid by a student who has left the class is not asked again when they come back', async () => {
    const left = await oldStudent([], [300, 300], [['10', 30, 30]]);
    // The yearly fee has gone up since.
    const leftBefore = await oldStudent([], [280, 100], [['10', 30, 0]]);
    const moved = await oldStudent([monthly.classId], [300, 300], [['10', 40, 40]]);

    await update();
    await ctx.invoke('classes:updateEnrollments', {
      classId: yearly.classId,
      studentIds: [left, leftBefore, moved],
    });
    await startUp();

    expect([left, leftBefore, moved].map(billed)).toEqual([
      [
        [CLASS_YEAR, 300, 300],
        ['10', 30, 30],
        [REGISTRATION, 20, 0],
      ],
      [
        [CLASS_YEAR, 280, 100],
        ['10', 30, 0],
        [REGISTRATION, 20, 0],
      ],
      // Still in the class paid monthly too: the class paid yearly sets the fees.
      [
        [CLASS_YEAR, 300, 300],
        ['10', 40, 40],
        [REGISTRATION, 20, 0],
      ],
    ]);
  });

  test('of a deleted student comes back with them, and of an exempt one asks for nothing more', async () => {
    const deleted = await oldStudent([yearly.classId], [300, 0]);
    await ctx.invoke('students:delete', deleted);
    const exempt = await oldStudent([yearly.classId], [300, 300], [], { fee_category: 'EXEMPT' });

    await update();
    expect([deleted, exempt].map(billed)).toEqual([[], [[CLASS_YEAR, 300, 300]]]);

    await ctx.invoke('students:restore', deleted);
    expect(billed(deleted)).toEqual([
      [CLASS_YEAR, 300, 0],
      [REGISTRATION, 20, 0],
    ]);
  });
});

test('nothing changes for the others, but the name of this year registration fee', async () => {
  const noFee = await oldGroup('ANNUAL', null);
  const sameAsBranch = await oldGroup('ANNUAL', 20);
  const free = await oldGroup('ANNUAL', 0);
  const ownRegistration = await oldGroup('MONTHLY', 200, 40);
  const special = await addClass(ctx, {
    ...{ age_group_id: yearly.ageGroupId, fee_type: 'special', monthly_fee: 15 },
  });
  const november = (amount) => [
    ['10', amount, 0],
    ['11', amount, 0],
  ];
  const students = {
    paysMonthly: await oldStudent([monthly.classId], [25, 25], november(40)),
    withoutClass: await oldStudent([], [20, 0], november(30)),
    yearWithoutFee: await oldStudent([noFee.classId], [20, 20]),
    sameFeeAsBranch: await oldStudent([sameAsBranch.classId], [20, 0]),
    freeYear: await oldStudent([free.classId], null),
    // Their registration fees are, or were, nearer to the fee of a year than to the branch's.
    dearRegistration: await oldStudent([ownRegistration.classId], [200, 200], november(40)),
    dearRegistrationBefore: await oldStudent([monthly.classId], [300, 0], november(40)),
    // Paid the annual fee of the age group for a class with its own monthly fee.
    inSpecialClass: await oldStudent([special], [300, 300], november(15)),
  };
  const lastYear = ctx.run(
    `INSERT INTO student_fee_charges
       (student_id, charge_date, fee_type, description, amount, academic_year)
     VALUES (?, '2025-09-10', 'ANNUAL', 'رسوم سنوية - 2025-2026', 280, '2025-2026')`,
    [await oldStudent([yearly.classId], [300, 300])],
  ).lastInsertRowid;

  await update();
  await startUp();

  const months = (amount) => november(amount);
  expect(
    Object.fromEntries(Object.entries(students).map(([name, id]) => [name, billed(id)])),
  ).toEqual({
    paysMonthly: [[REGISTRATION, 25, 25], ...months(40)],
    withoutClass: [[REGISTRATION, 20, 0], ...months(30)],
    yearWithoutFee: [[REGISTRATION, 20, 20]],
    sameFeeAsBranch: [[REGISTRATION, 20, 0]],
    freeYear: [],
    dearRegistration: [[REGISTRATION, 200, 200], ...months(40)],
    dearRegistrationBefore: [[REGISTRATION, 300, 0], ...months(40)],
    inSpecialClass: [[REGISTRATION, 300, 300], ...months(15)],
  });
  expect(
    ctx.get('SELECT fee_type, description, amount FROM student_fee_charges WHERE id = ?', [
      lastYear,
    ]),
  ).toEqual({ fee_type: 'ANNUAL', description: 'رسوم سنوية - 2025-2026', amount: 280 });
});
