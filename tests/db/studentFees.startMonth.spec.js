// An association whose academic year does not start in September: the year, the months billed
// and the order a payment settles them follow the configured start month (here October).

const { useFeeWorld } = require('./helpers/feeWorld');

const ctx = useFeeWorld();

beforeEach(() => {
  ctx.setSettings({ academic_year_start_month: 10 });
  ctx.branchFees(100, 30);
});

const yearsAndMonths = (studentId) =>
  ctx.charges(studentId).map((c) => [c.fee_type, c.academic_year, c.billing_month]);

describe('an academic year that starts in October', () => {
  test('September is the last month of the year that is ending', async () => {
    ctx.today(2026, 9, 15);
    const { classId } = await ctx.groupWithClass();

    const studentId = await ctx.addStudent({ classIds: [classId] });

    expect(yearsAndMonths(studentId)).toEqual([
      ['ANNUAL', '2025-2026', null],
      ['MONTHLY', '2025-2026', '2025-2026-09'],
    ]);
  });

  test('October opens the new year', async () => {
    ctx.today(2026, 10, 5);
    const { classId } = await ctx.groupWithClass();

    const studentId = await ctx.addStudent({ classIds: [classId] });

    expect(yearsAndMonths(studentId)).toEqual([
      ['ANNUAL', '2026-2027', null],
      ['MONTHLY', '2026-2027', '2026-2027-10'],
    ]);
  });

  test('the next month billed from the September generation day belongs to the new year', async () => {
    ctx.today(2026, 9, 3);
    const { classId } = await ctx.groupWithClass();
    const studentId = await ctx.addStudent({ classIds: [classId] });

    ctx.today(2026, 9, 25);
    await ctx.invoke('fee-charges:runManualCheck');

    expect(yearsAndMonths(studentId).filter(([type]) => type === 'MONTHLY')).toEqual([
      ['MONTHLY', '2025-2026', '2025-2026-09'],
      ['MONTHLY', '2026-2027', '2026-2027-10'],
    ]);
  });

  test('a payment settles the annual fee, then October onwards, and September last', async () => {
    ctx.today(2026, 11, 10);
    // Billed the 100 TND annual fee and November on creation; three more months are added out
    // of billing order.
    const studentId = await ctx.addStudent();
    const insert = (feeType, billingMonth, amount) =>
      ctx.run(
        `INSERT INTO student_fee_charges
           (student_id, charge_date, fee_type, description, amount, academic_year, status,
            billing_month)
         VALUES (?, '2026-11-01', ?, ?, ?, '2026-2027', 'UNPAID', ?)`,
        [studentId, feeType, feeType, amount, billingMonth],
      );
    insert('MONTHLY', '2026-2027-09', 30);
    insert('MONTHLY', '2026-2027-01', 30);
    insert('MONTHLY', '2026-2027-10', 30);

    await ctx.pay(studentId, 175, { academic_year: '2026-2027' });

    const status = Object.fromEntries(
      ctx
        .all(
          `SELECT COALESCE(billing_month, fee_type) AS charge, status FROM student_fee_charges
           WHERE student_id = ? AND fee_type != 'CREDIT'`,
          [studentId],
        )
        .map((row) => [row.charge, row.status]),
    );
    expect(status).toEqual({
      ANNUAL: 'PAID',
      '2026-2027-10': 'PAID',
      '2026-2027-11': 'PAID',
      '2026-2027-01': 'PARTIALLY_PAID',
      '2026-2027-09': 'UNPAID',
    });
  });
});
