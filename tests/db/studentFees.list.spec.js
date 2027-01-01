// The fees list (student-fees:getAll): every active student with this year's totals, earlier
// years' arrears and the fee group flag, read with a fixed number of queries whatever the
// number of students. It must give what the per-student functions give.

const db = require('../../src/db/db');
const fees = {
  ...require('../../src/main/services/fees/feeBalances'),
  ...require('../../src/main/services/fees/feeGroups'),
  ...require('../../src/main/services/fees/feeRules'),
};
const { useFeeWorld } = require('./helpers/feeWorld');
const { addClass } = require('./helpers/fixtures');

const ctx = useFeeWorld();

/** The list as the per-student functions compute it (what getAll did, one student at a time). */
async function listedOneByOne(academicYear) {
  const students = ctx.all(
    "SELECT id, name, matricule, fee_category, sponsor_name, sponsor_phone FROM students WHERE status = 'active' AND deleted_at IS NULL ORDER BY name",
  );
  const year = fees.normalizeAcademicYear(academicYear);
  const arrears = async (studentId) =>
    year
      ? Math.round(
          (await fees.getStudentPreviousYearsArrears(studentId, year))
            .filter((y) => y.balance > 0)
            .reduce((sum, y) => sum + y.balance, 0) * 100,
        ) / 100
      : 0;
  const listed = [];
  for (const student of students) {
    if (student.fee_category === 'EXEMPT') {
      listed.push({ ...student, totalDue: 0, totalPaid: 0, balance: 0 });
      continue;
    }
    const status = await fees.getStudentFeeStatus(student.id, academicYear);
    const { needsChoice } = await fees.resolveStudentFeeGroup(student.id);
    listed.push({
      ...student,
      totalDue: status.totalDue,
      totalPaid: status.totalPaid,
      balance: status.balance,
      previousYearsBalance: await arrears(student.id),
      needsFeeGroupChoice: needsChoice,
    });
  }
  return listed;
}

/** Every case the list shows, plus the students it leaves out. */
async function association() {
  // 2025-2026: billed annual 100 + June 30 at branch fees, partly paid.
  ctx.today(2026, 6, 10);
  ctx.branchFees(100, 30);
  const branch = await ctx.groupWithClass({ annual_fee: null, monthly_fee: null });
  const withArrears = await ctx.addStudent({ name: 'أ متأخر', classIds: [branch.classId] });
  await ctx.pay(withArrears, 45.5);

  // 2026-2027.
  ctx.today(2026, 10, 10);
  await ctx.invoke('student-fees:refreshStudentCharges', { studentId: withArrears });
  await ctx.pay(withArrears, 12.345, { academic_year: '2026-2027' });

  const dear = await ctx.groupWithClass({ annual_fee: 150, monthly_fee: 45.125 });
  const annual = await ctx.groupWithClass({ payment_frequency: 'ANNUAL', annual_fee: 300 });

  const withCredit = await ctx.addStudent({ name: 'ب رصيد', classIds: [branch.classId] });
  await ctx.pay(withCredit, 200);
  const exempt = await ctx.addStudent({
    name: 'ت معفى',
    classIds: [branch.classId],
    fee_category: 'EXEMPT',
  });
  const sponsored = await ctx.addStudent({
    name: 'ث مكفول',
    classIds: [dear.classId],
    fee_category: 'SPONSORED',
    sponsor_name: 'كافل',
    sponsor_phone: '22123456',
  });
  const twoGroups = await ctx.addStudent({
    name: 'ج فئتان',
    classIds: [branch.classId, dear.classId],
  });
  const chosen = await ctx.addStudent({
    name: 'ح مختار',
    classIds: [branch.classId, dear.classId],
  });
  await ctx.invoke('student-fees:setFeeGroup', {
    studentId: chosen,
    ageGroupId: branch.ageGroupId,
  });
  const annualPayer = await ctx.addStudent({ name: 'خ سنوي', classIds: [annual.classId] });
  // A standard class in one group and a special class (its own fee) in a dearer group. The
  // equivalence tests below compare the list's fee group flag with resolveStudentFeeGroup's for
  // this student too, so a change to which classes choose the fee group can't leave the list
  // behind.
  const specialClassId = await addClass(ctx, {
    age_group_id: dear.ageGroupId,
    fee_type: 'special',
    monthly_fee: 15,
  });
  const withSpecialClass = await ctx.addStudent({
    name: 'ص فصل خاص',
    classIds: [branch.classId, specialClassId],
  });
  const noClass = await ctx.addStudent({ name: 'د بلا فصل' });
  const noCharges = await ctx.addStudent({ name: 'ڤ بلا رسوم', classIds: [branch.classId] });
  ctx.run('DELETE FROM student_fee_charges WHERE student_id = ?', [noCharges]);
  const withCancelled = await ctx.addStudent({ name: 'ذ ملغى', classIds: [dear.classId] });
  ctx.run(
    "UPDATE student_fee_charges SET cancelled_at = '2026-10-10' WHERE student_id = ? AND fee_type = 'MONTHLY'",
    [withCancelled],
  );

  const inactive = await ctx.addStudent({
    name: 'ر غير نشط',
    classIds: [branch.classId],
    status: 'inactive',
  });
  const deleted = await ctx.addStudent({ name: 'ز محذوف', classIds: [branch.classId] });
  await ctx.invoke('students:delete', deleted);

  return {
    withArrears,
    withCredit,
    exempt,
    sponsored,
    twoGroups,
    chosen,
    annualPayer,
    withSpecialClass,
    noClass,
    noCharges,
    withCancelled,
    inactive,
    deleted,
  };
}

test('lists each active student with this year’s totals, earlier arrears and the fee group flag', async () => {
  const s = await association();

  const listed = await ctx.invoke('student-fees:getAll', '2026-2027');
  const byId = new Map(listed.map((row) => [row.id, row]));

  expect(listed.map((row) => row.name)).toEqual([...listed.map((row) => row.name)].sort());
  expect(byId.has(s.inactive)).toBe(false);
  expect(byId.has(s.deleted)).toBe(false);
  expect(byId.get(s.withArrears)).toMatchObject({
    totalDue: 130,
    totalPaid: 12.345,
    balance: 117.655,
    previousYearsBalance: 84.5,
    needsFeeGroupChoice: false,
  });
  expect(byId.get(s.withCredit)).toMatchObject({ totalDue: 130, totalPaid: 130, balance: -70 });
  expect(byId.get(s.exempt)).toEqual(
    expect.objectContaining({ fee_category: 'EXEMPT', totalDue: 0, totalPaid: 0, balance: 0 }),
  );
  expect(byId.get(s.sponsored)).toMatchObject({
    sponsor_name: 'كافل',
    sponsor_phone: '22123456',
    totalDue: 195.125,
  });
  expect(byId.get(s.twoGroups).needsFeeGroupChoice).toBe(true);
  expect(byId.get(s.chosen).needsFeeGroupChoice).toBe(false);
  expect(byId.get(s.annualPayer)).toMatchObject({ totalDue: 300, needsFeeGroupChoice: false });
  expect(byId.get(s.withCancelled)).toMatchObject({ totalDue: 150 });
  expect(byId.get(s.noCharges)).toMatchObject({
    totalDue: 0,
    totalPaid: 0,
    balance: 0,
    previousYearsBalance: 0,
    needsFeeGroupChoice: false,
  });
});

test.each([
  ['the academic year', '2026-2027'],
  ['a bare year', '2027'],
  ['no year', undefined],
])('gives what the per-student functions give, for %s', async (_label, academicYear) => {
  await association();

  const listed = await ctx.invoke('student-fees:getAll', academicYear);

  expect(listed).toEqual(await listedOneByOne(academicYear));
});

test('reads the database the same number of times for 3 students or 30', async () => {
  ctx.today(2026, 10, 10);
  ctx.branchFees(100, 30);
  const { classId } = await ctx.groupWithClass();
  const queriesToList = async () => {
    const spies = ['runQuery', 'getQuery', 'allQuery'].map((name) => jest.spyOn(db, name));
    try {
      await ctx.invoke('student-fees:getAll', '2026-2027');
      return spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  };

  for (let i = 0; i < 3; i++) await ctx.addStudent({ classIds: [classId] });
  const forThree = await queriesToList();
  for (let i = 0; i < 27; i++) await ctx.addStudent({ classIds: [classId] });
  const forThirty = await queriesToList();

  expect(forThirty).toBe(forThree);
});
