// Random school years through the real IPC handlers. Every few days a small branch opens the app
// (which bills what is due) and does some of what a branch does: payments, refunds, voids,
// donations, expenses, discounts, changes of students and classes… After each step the money must
// add up:
//   - what a student paid is what their charges received, and each charge has the right status;
//   - the fee transactions are the payments and the refunds, no more and no less;
//   - each account holds its opening balance plus its transactions;
//   - the dashboard, the Excel summary, the Word report and the cash ledger agree on any period;
//   - the fees list and the student's details agree;
//   - each student is billed what `expectedFees` works out on its own from the written rules.
//
// The random numbers come from the seed, so a failure happens again with the same seed. To try
// others: SIM_SEEDS=21,22 npm run test:db -- --runTestsByPath tests/db/moneySimulation.spec.js
// The default ones were chosen because they notice when a rule of the yearly classes is broken.
const { useFeeWorld } = require('./helpers/feeWorld');
const { addAgeGroup, addClass } = require('./helpers/fixtures');
const { registerInventoryHandlers } = require('../../src/main/handlers/inventoryHandlers');
const { onAppStartup } = require('../../src/main/feeChargeScheduler');
const { internalGetSettingsHandler } = require('../../src/main/services/settingsStore');
const { getFinancialSummaryData } = require('../../src/main/services/financialExportService');
const { getWordReportData } = require('../../src/main/services/financialWordExportService');
const { getCashLedgerData } = require('../../src/main/services/cashLedgerExport');
const { recomputeAccountBalances } = require('../../src/main/services/finance/accounts');

const ctx = useFeeWorld();

beforeAll(() => registerInventoryHandlers());

const SEEDS = (process.env.SIM_SEEDS || '1,3,108').split(',').map(Number);
const DAYS = Number(process.env.SIM_DAYS || 840);
const STUDENTS = 20;
const REGISTRATION = 'ANNUAL';
const CLASS_YEAR = 'CLASS_YEAR';
const YEARS = ['2024-2025', '2025-2026', '2026-2027'];
// Next month is billed from this day (the default charge_generation_day).
const BILLED_AHEAD_FROM = 25;

// What the app may refuse during a run. Anything else, an SQL error for example, is a problem.
const EXPECTED_REFUSALS = [
  'هذا الطالب محذوف. استعِده أولاً لتسجيل دفعة له.',
  'لا يمكن إلغاء أو استرجاع هذه الدفعة لأن رصيدها الزائد استُعمل في دفعة لاحقة.',
  'لا يمكن حذف دفعة مسترجعة',
  'هذه العملية مرتبطة برسوم الطلاب.',
];

const near = (a, b, tolerance = 0.0011) => Math.abs((a || 0) - (b || 0)) < tolerance;
const sum = (list, read) => list.reduce((total, item) => total + read(item), 0);
const pad = (number) => String(number).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 10);

function academicYear(d) {
  const first = d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1;
  return `${first}-${first + 1}`;
}

/** A small seeded random generator (mulberry32): the same seed gives the same numbers. */
function randomFrom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { below, chance: (p) => next() < p, pick: (list) => list[below(list.length)] };
}

/** The classes a student is in that count for their fees now. */
const openClasses = (studentId) =>
  ctx.all(
    `SELECT c.id, c.fee_type, c.monthly_fee AS class_fee, g.id AS group_id, g.payment_frequency,
            g.annual_fee, g.monthly_fee, g.class_year_fee
     FROM class_students cs
     JOIN classes c ON c.id = cs.class_id
     JOIN age_groups g ON g.id = c.age_group_id
     WHERE cs.student_id = ? AND c.status = 'active' AND c.deleted_at IS NULL`,
    [studentId],
  );

/**
 * What a student owes for a month and for a school year today (the registration fee, and the year of
 * a class paid yearly), from the tables and the rules of the user guide, without the app's own fee
 * code. Null for a student who pays nothing. `yearlyFee` is the fee of the class before a discount.
 * `yearBilled` is the class paid yearly, ended or deleted since, whose year they were billed for,
 * with the type and the amount of that charge ({ classId, type, amount }, see yearBilledTo).
 */
function expectedFees(studentId, yearBilled) {
  const student = ctx.get('SELECT * FROM students WHERE id = ?', [studentId]);
  if (student.deleted_at || student.status !== 'active' || student.fee_category === 'EXEMPT') {
    return null;
  }
  const setting = (key) =>
    Number(ctx.get('SELECT value FROM settings WHERE key = ?', [key])?.value) || 0;
  const branch = { annual: setting('annual_fee'), monthly: setting('standard_monthly_fee') };
  const classes = openClasses(studentId);
  const standard = classes.filter((c) => c.fee_type === 'standard');
  const paysYearly = standard.some((c) => c.payment_frequency === 'ANNUAL');

  // The age group the fees come from: that of a standard class if there is one. Between several,
  // the one chosen for the student, else one that pays yearly, else the most expensive.
  const candidates = (standard.length ? standard : classes).map((c) => {
    const yearly = paysYearly && c.payment_frequency === 'ANNUAL';
    return {
      id: c.group_id,
      yearly,
      annual: c.annual_fee ?? branch.annual,
      monthly: c.monthly_fee ?? branch.monthly,
      classYear: yearly ? c.class_year_fee || 0 : 0,
    };
  });
  const [dearest] = [...candidates].sort(
    (a, b) =>
      b.yearly - a.yearly ||
      (a.yearly ? b.annual + b.classYear - a.annual - a.classYear : 0) ||
      b.monthly - a.monthly ||
      b.annual - a.annual,
  );
  const group = candidates.find((g) => g.id === student.fee_age_group_id) ||
    dearest || { ...branch, classYear: 0 };

  const base = classes.length === 0 || standard.length > 0 ? group.monthly : 0;
  const special = sum(classes, (c) => (c.fee_type === 'special' ? c.class_fee : 0));
  const discount = student.discount_percentage || 0;
  // Only a discounted fee is rounded, to 2 decimals.
  const discounted = (fee) => (discount ? Math.round(fee * (1 - discount / 100) * 100) / 100 : fee);
  if (yearBilled) {
    // That year covers them: only a class with its own fee adds months to it.
    const its = ctx.get(
      `SELECT g.payment_frequency, g.annual_fee, g.class_year_fee FROM classes c
       JOIN age_groups g ON g.id = c.age_group_id WHERE c.id = ?`,
      [yearBilled.classId],
    );
    const paidYearly = its.payment_frequency === 'ANNUAL';
    const registration = its.annual_fee ?? branch.annual;
    const yearlyFee = paidYearly ? its.class_year_fee || 0 : 0;
    const monthly = discounted(special);
    const far = (fee) => Math.abs(yearBilled.amount - discounted(fee));
    if (
      yearBilled.type === CLASS_YEAR ||
      // Billed the year as the annual fee, before the class had a yearly fee of its own.
      (yearlyFee > 0 && far(yearlyFee) <= far(registration))
    ) {
      const classYear = yearlyFee ? discounted(yearlyFee) : yearBilled.amount;
      return { registration: discounted(registration), classYear, monthly, yearlyFee };
    }
    // The registration fee was all the class asked for.
    const amount = paidYearly && registration ? discounted(registration) : yearBilled.amount;
    return { registration: amount, classYear: 0, monthly, yearlyFee };
  }
  return {
    registration: discounted(group.annual),
    classYear: discounted(group.classYear),
    monthly: paysYearly ? 0 : discounted(base + special),
    yearlyFee: group.classYear,
  };
}

/** Runs one branch from September 2024 and returns what went wrong. */
async function simulate(seed) {
  const random = randomFrom(seed);
  const problems = [];
  const steps = [];
  let now;
  let documentNumber = 0;

  const setDay = (day) => {
    now = day;
    ctx.today(day.getFullYear(), day.getMonth() + 1, day.getDate());
  };
  const report = (what, detail) =>
    problems.push({ seed, day: isoDate(now), what, detail, after: steps.slice(-3) });

  /** Calls a channel; returns null when the app refuses, which must be for a known reason. */
  async function step(channel, ...args) {
    try {
      const result = await ctx.invoke(channel, ...args);
      steps.push(`${isoDate(now)} ${channel} ${JSON.stringify(args)}`);
      return result;
    } catch (error) {
      if (!EXPECTED_REFUSALS.some((message) => error.message.startsWith(message))) {
        report(`${channel} was refused`, { args, message: error.message });
      }
      return null;
    }
  }

  // --- the branch ---
  setDay(new Date(2024, 8, 2, 10));
  ctx.branchFees(30, 40, {
    auto_charge_generation_enabled: 'true',
    charge_generation_day: BILLED_AHEAD_FROM,
    academic_year_start_month: 9,
  });
  const groups = [
    await addAgeGroup(ctx, { min_age: 5, max_age: 12 }),
    await addAgeGroup(ctx, { min_age: 13, max_age: 17, monthly_fee: 27.5, annual_fee: 0 }),
    await addAgeGroup(ctx, { min_age: 18, payment_frequency: 'ANNUAL', class_year_fee: 300 }),
  ];
  const classes = [];
  for (const age_group_id of groups) {
    classes.push(await addClass(ctx, { age_group_id }));
    classes.push(await addClass(ctx, { age_group_id, fee_type: 'special', monthly_fee: 33.333 }));
  }
  const bank = await ctx.invoke('accounts:add', { name: 'البنك', type: 'BANK' });
  const accounts = [1, bank.id];
  // A deleted class is offered nowhere until it is restored.
  const offeredClass = () =>
    random.pick(ctx.all('SELECT id FROM classes WHERE deleted_at IS NULL ORDER BY id'))?.id;
  const students = [];
  const newStudent = async () =>
    students.push(
      await ctx.addStudent({
        classIds: random.chance(0.8) ? [offeredClass()].filter(Boolean) : [],
        fee_category: random.pick(['CAN_PAY', 'CAN_PAY', 'CAN_PAY', 'SPONSORED', 'EXEMPT']),
        discount_percentage: random.pick([0, 0, 0, 15, 50, 100]),
      }),
    );
  for (let i = 0; i < STUDENTS; i += 1) await newStudent();

  // --- changes of a student's situation ---
  const classesOf = (id) =>
    ctx
      .all(
        `SELECT cs.class_id FROM class_students cs JOIN classes c ON c.id = cs.class_id
         WHERE cs.student_id = ? AND c.deleted_at IS NULL ORDER BY cs.class_id`,
        [id],
      )
      .map((row) => row.class_id);
  const situation = (id) =>
    JSON.stringify([
      ctx.get(
        `SELECT status, fee_category, discount_percentage, fee_age_group_id, deleted_at
         FROM students WHERE id = ?`,
        [id],
      ),
      classesOf(id),
    ]);

  // --- the students billed the whole year of a class paid yearly ---
  // Noted here from the rules, not from what the app writes down about it: student id →
  // { year, classId, type, amount, paid }, with a null classId when it cannot be told from outside.
  const yearsBilled = new Map();
  const yearlyCharge = (id, type) =>
    ctx.get(
      `SELECT fee_type AS type, amount, amount_paid FROM student_fee_charges
       WHERE student_id = ? AND fee_type = ? AND academic_year = ?`,
      [id, type, academicYear(now)],
    );
  /** The class's year or, when nothing else is asked for the class, the registration fee. */
  const chargeOfTheYear = (id) => yearlyCharge(id, CLASS_YEAR) ?? yearlyCharge(id, REGISTRATION);
  // The months that had a payment once (ids of their charges).
  const monthsPaidOnce = new Set();
  const isIn = (id, classId) =>
    ctx.all('SELECT 1 FROM class_students WHERE student_id = ? AND class_id = ?', [id, classId])
      .length > 0;

  function noteYearsBilled() {
    const year = academicYear(now);
    for (const id of students) {
      const charge = chargeOfTheYear(id);
      // The class's year is removed when it is not owed any more.
      if (!charge || (yearsBilled.get(id)?.type === CLASS_YEAR && charge.type !== CLASS_YEAR)) {
        yearsBilled.delete(id);
      }
      const usual = expectedFees(id);
      // Nothing is billed again to a student who is away, exempt or deleted.
      if (!charge || !usual) continue;
      const noted = yearsBilled.get(id);
      const before = noted?.year === year ? noted : null;
      const paid = charge.amount_paid > 0;
      const open = openClasses(id);
      const standard = open.filter((c) => c.fee_type === 'standard');
      const yearly = standard.filter((c) => c.payment_frequency === 'ANNUAL');
      let classId = before?.classId ?? null;
      if (yearly.length > 0) {
        if (charge.type === REGISTRATION && !before) {
          // It pays for no year when the class has its own fee or asks for nothing, or when it was
          // paid before joining the class, which asks for more. That payment cancelled, it does
          // once it is billed again.
          if (usual.yearlyFee > 0 || !(usual.registration > 0)) continue;
          if (charge.amount < usual.registration - 0.0005) continue;
          if (!paid && !near(charge.amount, usual.registration)) continue;
        }
        // The class's year is that of the class they are in, also when it was paid for another one.
        if (!paid || charge.type === CLASS_YEAR) {
          classId = yearly.length === 1 ? yearly[0].id : null;
        } else if (!yearly.some((c) => c.id === classId)) classId = null;
      } else if (!before) {
        continue;
      } else if (!paid) {
        const left = classId !== null && !isIn(id, classId);
        const byTheMonth = open.some((c) => c.id === classId);
        if ((left || byTheMonth) && !before.paid) {
          // They left the class before paying anything, or it is paid by the month now.
          yearsBilled.delete(id);
          continue;
        }
        // In another class, or their payment was cancelled after one of these: a cancelled payment
        // bills nothing again until something changes.
        if (left || byTheMonth || standard.length > 0) classId = null;
      }
      yearsBilled.set(id, { year, classId, type: charge.type, amount: charge.amount, paid });
    }
  }

  function takeNotes() {
    noteYearsBilled();
    ctx
      .all("SELECT id FROM student_fee_charges WHERE fee_type = 'MONTHLY' AND amount_paid > 0")
      .forEach(({ id }) => monthsPaidOnce.add(id));
  }

  /** The year that covers a student now, undefined when none does, null when it cannot be told. */
  function yearBilledTo(id) {
    const noted = yearsBilled.get(id);
    if (noted?.year !== academicYear(now)) return undefined;
    if (openClasses(id).some((c) => c.fee_type === 'standard' || c.id === noted.classId)) {
      return undefined;
    }
    if (noted.classId === null) return null;
    // Taken out of the class before paying anything for it: billed as a student without a class.
    const charge = yearlyCharge(id, CLASS_YEAR) ?? yearlyCharge(id, noted.type);
    return charge?.amount_paid > 0 || isIn(id, noted.classId) ? noted : undefined;
  }

  /** The unpaid charges of this month and this year must be what the student owes now. */
  function checkBilledNow(id, what) {
    const yearBilled = yearBilledTo(id);
    const expected = yearBilled === null ? null : expectedFees(id, yearBilled);
    if (!expected) return;
    const month = ctx.get(
      `SELECT amount, amount_paid FROM student_fee_charges
       WHERE student_id = ? AND fee_type = 'MONTHLY' AND billing_month = ?`,
      [id, `${academicYear(now)}-${pad(now.getMonth() + 1)}`],
    );
    if (!month?.amount_paid && !near(month?.amount, expected.monthly)) {
      report(`${what}: this month`, { id, billed: month?.amount, expected: expected.monthly });
    }
    for (const [type, owed] of [
      [REGISTRATION, expected.registration],
      [CLASS_YEAR, expected.classYear],
    ]) {
      const charge = yearlyCharge(id, type);
      if (!charge?.amount_paid && !near(charge?.amount, owed)) {
        report(`${what}: ${type} of this year`, { id, billed: charge?.amount, expected: owed });
      }
    }
  }

  // Saving the same situation again rebills nothing, so only a real change is checked.
  async function changeStudent(id, what, action) {
    const before = situation(id);
    await action();
    if (situation(id) !== before) checkBilledNow(id, what);
  }

  async function saveStudentForm(id, changes) {
    const fields = Object.fromEntries(
      Object.entries(await ctx.invoke('students:getById', id)).filter(
        ([key, value]) => value !== null && !['classes', 'surahs', 'hizbs'].includes(key),
      ),
    );
    const classIds = classesOf(id);
    await changeStudent(id, Object.keys(changes)[0], () =>
      step('students:update', id, { ...fields, classIds, ...changes }),
    );
  }

  // --- changes of a class ---
  const classRow = (id) =>
    ctx.get(
      `SELECT c.*, c.status = 'active' AND c.deleted_at IS NULL AS counts,
              c.fee_type = 'standard' AND g.payment_frequency = 'ANNUAL' AS paid_yearly
       FROM classes c JOIN age_groups g ON g.id = c.age_group_id WHERE c.id = ?`,
      [id],
    );

  /**
   * A class that starts to count for its students (opened, restored), moves to another age group
   * or starts being paid differently bills them the month and the year they owe now. One that
   * ends, or only gets another fee, leaves what they were billed. The month billed ahead follows
   * in every case (see checkNewMonth).
   */
  async function changeClass(id, what, action) {
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const billed = ctx.all(
      `SELECT c.id, c.student_id, c.amount FROM student_fee_charges c
       JOIN class_students cs ON cs.student_id = c.student_id
       WHERE cs.class_id = ? AND c.fee_type != 'CREDIT' AND COALESCE(c.billing_month, '') != ?`,
      [id, `${academicYear(next)}-${pad(next.getMonth() + 1)}`],
    );
    const before = classRow(id);
    await action();
    const after = classRow(id);
    const paidDifferently =
      !before.counts ||
      before.age_group_id !== after.age_group_id ||
      before.paid_yearly !== after.paid_yearly;
    if (after.counts && paidDifferently) {
      ctx
        .all('SELECT student_id AS id FROM class_students WHERE class_id = ?', [id])
        .forEach((student) => checkBilledNow(student.id, what));
      return;
    }
    for (const charge of billed) {
      const left = ctx.get('SELECT amount FROM student_fee_charges WHERE id = ?', [charge.id]);
      if (left?.amount !== charge.amount) report(`${what}: a charge changed`, { charge, left });
    }
  }

  async function saveClassForm(changes) {
    const row = classRow(offeredClass() ?? classes[0]);
    if (row.deleted_at) return;
    const { name, status, age_group_id, fee_type, monthly_fee } = { ...row, ...changes };
    await changeClass(row.id, `class ${Object.keys(changes)[0]}`, () =>
      step('classes:update', row.id, {
        name,
        status,
        age_group_id,
        fee_type,
        monthly_fee: fee_type === 'special' ? monthly_fee || 45 : null,
      }),
    );
  }

  // --- money ---
  const recentDay = (days) => isoDate(addDays(now, -random.below(days)));
  const transaction = (type) => ({
    type,
    category: random.pick(
      type === 'INCOME' ? ['التبرعات النقدية', 'مداخيل أخرى'] : ['كراء وفواتير', 'منح ومرتبات'],
    ),
    ...(type === 'INCOME' ? { receipt_type: random.pick(['تبرع', 'انخراط', 'نشاط']) } : {}),
    amount: random.pick([5, 12.345, 50, 99.999, 480]),
    transaction_date: recentDay(20),
    payment_method: 'CASH',
    voucher_number: `V${(documentNumber += 1)}`,
    account_id: random.pick(accounts),
    description: 'عملية',
  });
  const anyRow = (sql) => random.pick(ctx.all(sql));

  const moneySteps = {
    async pay() {
      const id = random.pick(students);
      const year = random.chance(0.8) ? academicYear(now) : random.pick(YEARS);
      const amount = random.pick([5, 10.5, 27.5, 33.333, 40, 73.333, 100, 250, 300, 640]);
      documentNumber += 1;
      const payment = await step('student-fees:recordPayment', {
        student_id: id,
        amount,
        academic_year: year,
        account_id: random.pick(accounts),
        payment_date: random.chance(0.2) ? recentDay(40) : isoDate(now),
        // More than 500 is not allowed in cash.
        ...(amount > 500
          ? { payment_method: 'CHECK', check_number: `C${documentNumber}` }
          : { payment_method: 'CASH' }),
        ...(random.chance(0.6) ? { receipt_number: `R${documentNumber}` } : {}),
        ...(random.chance(0.2) ? { class_id: offeredClass() } : {}),
      });
      if (!payment || payment.class_id || ctx.credit(id) < 0.0005) return;
      const unpaid = ctx.all(
        `SELECT id FROM student_fee_charges
         WHERE student_id = ? AND academic_year = ? AND fee_type != 'CREDIT'
           AND amount > amount_paid + 0.0005 AND cancelled_at IS NULL`,
        [id, year],
      );
      if (unpaid.length) report('credit is kept while the year has unpaid charges', { id, year });
    },
    async voidPayment() {
      const payment = anyRow('SELECT id FROM student_payments WHERE voided_at IS NULL');
      if (payment) await step('student-fees:deletePayment', { paymentId: payment.id });
    },
    async refundPayment() {
      const payment = anyRow(
        'SELECT id FROM student_payments WHERE voided_at IS NULL AND refunded = 0',
      );
      if (payment) await step('student-fees:refundPayment', { paymentId: payment.id });
    },
    income: () => step('transactions:add', transaction('INCOME')),
    expense: () => step('transactions:add', transaction('EXPENSE')),
    async inKindDonation() {
      const quantity = 1 + random.below(9);
      const unit_value = random.pick([10, 12.5, 7.777]);
      const item = { item_name: `صنف ${(documentNumber += 1)}`, category: 'كتب', quantity };
      const value = quantity * unit_value;
      await step('inventory:add-in-kind', {
        transaction: {
          type: 'INCOME',
          category: 'التبرعات العينية',
          amount: value,
          transaction_date: isoDate(now),
          description: JSON.stringify({ ...item, unit_value, total_value: value }),
          payment_method: 'CASH',
          voucher_number: '',
          account_id: 1,
        },
        item: { ...item, unit_value, acquisition_date: isoDate(now), condition_status: 'New' },
      });
    },
    async editTransaction() {
      const row = anyRow(
        `SELECT * FROM transactions
         WHERE voided_at IS NULL AND category NOT IN ('رسوم الطلاب', 'استرجاع رسوم', 'التبرعات العينية')`,
      );
      if (!row) return;
      await step('transactions:update', row.id, {
        ...transaction(row.type),
        category: row.category,
        transaction_date: row.transaction_date,
        voucher_number: row.voucher_number,
        amount: random.pick([7.7, 60, 250.25]),
      });
    },
    async voidTransaction() {
      const row = anyRow('SELECT id FROM transactions WHERE voided_at IS NULL');
      if (row) await step('transactions:delete', row.id);
    },
    refreshOne: () =>
      step('student-fees:refreshStudentCharges', { studentId: random.pick(students) }),
    refreshAll: () => step('student-fees:refreshAllStudentCharges', {}),
  };

  // --- people, classes and fees ---
  const branchSteps = {
    discount: () =>
      saveStudentForm(random.pick(students), {
        discount_percentage: random.pick([0, 10, 25, 33, 50, 100]),
      }),
    feeCategory: () =>
      saveStudentForm(random.pick(students), {
        fee_category: random.pick(['CAN_PAY', 'SPONSORED', 'EXEMPT']),
      }),
    status: () =>
      saveStudentForm(random.pick(students), {
        status: random.pick(['active', 'active', 'inactive', 'on_leave']),
      }),
    classesOfStudent: () =>
      saveStudentForm(random.pick(students), {
        classIds: [
          ...new Set(Array.from({ length: random.below(3) }, offeredClass).filter(Boolean)),
        ],
      }),
    async enrolment() {
      const classId = offeredClass();
      const id = random.pick(students);
      const { status, deleted_at } = ctx.get('SELECT * FROM students WHERE id = ?', [id]);
      if (!classId || deleted_at || status !== 'active') return;
      const enrolled = ctx
        .all('SELECT student_id FROM class_students WHERE class_id = ?', [classId])
        .map((row) => row.student_id);
      const studentIds = enrolled.includes(id)
        ? enrolled.filter((other) => other !== id)
        : [...enrolled, id];
      await changeStudent(id, 'enrolment', () =>
        step('classes:updateEnrollments', { classId, studentIds }),
      );
    },
    async deleteOrRestore() {
      const id = random.pick(students);
      const { deleted_at } = ctx.get('SELECT deleted_at FROM students WHERE id = ?', [id]);
      if (deleted_at) await changeStudent(id, 'restore', () => step('students:restore', id));
      else if (random.chance(0.4)) await step('students:delete', id);
    },
    async chooseFeeGroup() {
      const id = random.pick(students);
      const { groups: choices } = await ctx.invoke('student-fees:getFeeGroup', id);
      if (!choices?.length) return;
      const ageGroupId = random.chance(0.3) ? null : random.pick(choices).id;
      await changeStudent(id, 'fee group', () =>
        step('student-fees:setFeeGroup', { studentId: id, ageGroupId }),
      );
    },
    classFee: () =>
      saveClassForm({
        monthly_fee: random.pick([20, 33.333, 60]),
        fee_type: random.pick(['special', 'special', 'standard']),
      }),
    classStatus: () =>
      saveClassForm({ status: random.pick(['active', 'active', 'pending', 'completed']) }),
    classAgeGroup: () => saveClassForm({ age_group_id: random.pick(groups) }),
    async deleteOrRestoreClass() {
      const id = random.pick(classes);
      if (classRow(id).deleted_at) {
        await changeClass(id, 'class restored', () => step('classes:restore', id));
      } else if (random.chance(0.5)) {
        await changeClass(id, 'class deleted', () => step('classes:delete', id));
      }
    },
    async feesOfAgeGroup() {
      const group = ctx.get('SELECT * FROM age_groups WHERE id = ?', [random.pick(groups)]);
      await step('ageGroups:update', group.id, {
        name: group.name,
        min_age: group.min_age,
        max_age: group.max_age,
        gender: group.gender,
        payment_frequency: group.payment_frequency,
        annual_fee: random.pick([null, 0, 50, 300]),
        monthly_fee: random.pick([null, 25, 27.5, 45]),
        class_year_fee: random.pick([null, 250, 300, 320]),
      });
    },
    async resetCharges() {
      await step('student-fees:resetCharges');
      students.forEach((id) => checkBilledNow(id, 'reset'));
    },
    generateCharges: () =>
      step('student-fees:generateAllCharges', academicYear(now), random.chance(0.5)),
    async newStudent() {
      if (students.length < STUDENTS * 1.5) await newStudent();
    },
  };
  const { pay, ...otherMoneySteps } = moneySteps;
  // Payments are what a branch does most.
  const moneyChoices = [...Array(7).fill(pay), ...Object.values(otherMoneySteps)];
  const branchChoices = Object.values(branchSteps);

  // --- what must hold after every step ---
  function checkCharges() {
    for (const id of students) {
      const { paid } = ctx.get(
        `SELECT COALESCE(SUM(amount), 0) AS paid FROM student_payments
         WHERE student_id = ? AND voided_at IS NULL AND refunded = 0`,
        [id],
      );
      const { received } = ctx.get(
        `SELECT COALESCE(SUM(amount_paid), 0) AS received FROM student_fee_charges
         WHERE student_id = ?`,
        [id],
      );
      if (!near(paid, received, 0.002)) report('payments and charges', { id, paid, received });
    }
    const wrong = ctx.all(
      `SELECT * FROM student_fee_charges
       WHERE amount_paid < 0 OR (fee_type != 'CREDIT' AND amount > 0 AND (
         amount_paid > amount + 0.0005
         OR (status = 'PAID') != (amount_paid >= amount - 0.0005)
         OR (status = 'UNPAID') != (amount_paid = 0)))`,
    );
    if (wrong.length) report('status of a charge', wrong[0]);
  }

  function checkTransactions() {
    const booked = ctx.get(
      `SELECT COALESCE(SUM(CASE WHEN category = 'رسوم الطلاب' THEN amount END), 0) AS fees,
              COALESCE(SUM(CASE WHEN category = 'استرجاع رسوم' THEN amount END), 0) AS refunds
       FROM transactions WHERE voided_at IS NULL`,
    );
    const recorded = ctx.get(
      `SELECT COALESCE(SUM(amount), 0) AS fees,
              COALESCE(SUM(CASE WHEN refunded = 1 THEN amount END), 0) AS refunds
       FROM student_payments WHERE voided_at IS NULL`,
    );
    if (!near(booked.fees, recorded.fees) || !near(booked.refunds, recorded.refunds)) {
      report('fee transactions and payments', { booked, recorded });
    }
    const accountRows = ctx.all(
      `SELECT a.id, a.current_balance, a.initial_balance + COALESCE((
         SELECT SUM(CASE WHEN type = 'INCOME' THEN amount ELSE -amount END)
         FROM transactions WHERE account_id = a.id AND voided_at IS NULL), 0) AS expected
       FROM accounts a`,
    );
    accountRows
      .filter((row) => !near(row.current_balance, row.expected))
      .forEach((row) => report('account balance', row));

    // Everything in stock came with an in-kind donation that is not cancelled.
    const stock = ctx.get(
      `SELECT COALESCE(SUM(quantity), 0) AS quantity, COALESCE(SUM(total_value), 0) AS value
       FROM inventory_items WHERE deleted_at IS NULL`,
    );
    const donated = ctx.get(
      `SELECT COALESCE(SUM(json_extract(description, '$.quantity')), 0) AS quantity,
              COALESCE(SUM(amount), 0) AS value
       FROM transactions WHERE category = 'التبرعات العينية' AND voided_at IS NULL`,
    );
    if (stock.quantity !== donated.quantity || !near(stock.value, donated.value, 0.05)) {
      report('stock and in-kind donations', { stock, donated });
    }
  }

  async function checkReports() {
    const from = new Date(2024, 8 + random.below(30), 1);
    const to = new Date(from.getFullYear(), from.getMonth() + 1 + random.below(12), 0);
    const period = { startDate: isoDate(from), endDate: isoDate(to) };
    const dashboard = await ctx.invoke('financial:get-summary', period);
    const excel = await getFinancialSummaryData(period);
    const word = await getWordReportData(period);
    const ledger = await getCashLedgerData(period);
    const totals = (r) => [r.totalIncome, r.totalExpenses];
    const cash = (r) => [r.openingCash, r.closingCash];
    const same = (a, b) => a.every((value, i) => near(value, b[i]));
    if (!same(totals(dashboard), totals(excel)) || !same(totals(dashboard), totals(word))) {
      report('totals of the reports', { period, excel: totals(excel), word: totals(word) });
    }
    if (!same(cash(ledger), cash(excel))) {
      report('cash of the reports', { period, ledger: cash(ledger), excel: cash(excel) });
    }
    const tables = {
      dashboard: [dashboard.incomeByCategory, dashboard.expensesByCategory],
      excel: [excel.income, excel.expenses],
      word: [word.income, word.expenses],
    };
    for (const [name, lines] of Object.entries(tables)) {
      const added = lines.map((table) => sum(table, (line) => line.total));
      if (!added.every((total, i) => near(total, totals(dashboard)[i], 0.01))) {
        report(`lines of the report (${name})`, { period, added, totals: totals(dashboard) });
      }
    }
  }

  async function checkFeesList() {
    const year = random.pick(YEARS.filter((y) => y <= academicYear(now)));
    const list = await ctx.invoke('student-fees:getAll', year);
    const amounts = (r) => [r.balance, r.totalPaid, r.previousYearsBalance];
    for (const row of list.filter((r) => r.fee_category !== 'EXEMPT')) {
      const details = await ctx.invoke('student-fees:getBalanceSummary', row.id, year);
      if (!amounts(row).every((value, i) => near(value, amounts(details)[i], 0.011))) {
        report('fees list and details', { id: row.id, year, list: amounts(row), details });
      }
    }
  }

  /** The month the app has just reached was billed what each student owes. */
  function checkNewMonth(billingMonth) {
    for (const id of students) {
      const rows = ctx.all(
        `SELECT id, amount FROM student_fee_charges
         WHERE student_id = ? AND fee_type = 'MONTHLY' AND billing_month = ?
           AND cancelled_at IS NULL`,
        [id, billingMonth],
      );
      const yearBilled = yearBilledTo(id);
      // A month paid ahead keeps what was agreed when it was paid, also once the payment is
      // cancelled, for the branch to type the right one.
      if (rows.some((row) => monthsPaidOnce.has(row.id)) || yearBilled === null) continue;
      const billed = sum(rows, (row) => row.amount);
      const expected = expectedFees(id, yearBilled)?.monthly || 0;
      if (!near(billed, expected)) report('new month', { id, billingMonth, billed, expected });
    }
  }

  // --- the school years ---
  const lastDay = addDays(now, DAYS);
  let month = null;
  while (now < lastDay && problems.length === 0) {
    const { settings } = await internalGetSettingsHandler();
    await onAppStartup(settings); // the branch opens the app
    takeNotes();
    const thisMonth = `${academicYear(now)}-${pad(now.getMonth() + 1)}`;
    if (month && month !== thisMonth) checkNewMonth(thisMonth);
    month = thisMonth;

    for (let i = 1 + random.below(4); i > 0 && problems.length === 0; i -= 1) {
      await random.pick(random.chance(0.3) ? branchChoices : moneyChoices)();
      takeNotes();
      checkCharges();
      checkTransactions();
      await checkReports();
      await checkFeesList();
    }
    setDay(addDays(now, 1 + random.below(4)));
  }

  const balances = () => ctx.all('SELECT id, ROUND(current_balance, 3) AS balance FROM accounts');
  const before = balances();
  await recomputeAccountBalances();
  if (JSON.stringify(balances()) !== JSON.stringify(before)) report('recomputed balances', before);

  return { problems, steps: steps.length };
}

test.each(SEEDS)(
  'the money adds up after every step of random school years (seed %i)',
  async (seed) => {
    ctx.expectErrorLogs();
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const { problems, steps } = await simulate(seed);

    process.stderr.write.mockRestore();
    expect(problems.slice(0, 3)).toEqual([]);
    expect(steps).toBeGreaterThan(DAYS / 3);
  },
  120000,
);
