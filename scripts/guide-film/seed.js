// Fills a fictional branch, through the app's own API and clock, from September to 12 December 2026.
const fs = require('fs');
const path = require('path');
const { ADMIN, open, setDate, setupAdmin, login, stopTour, api, sql } = require('./app');
const { work } = require('./paths');
const { buildStudents, TEACHERS } = require('../../tests/e2e/realworld/data');

const OWN = work('data', 'branch');
const DIR = path.resolve(process.argv[2] || OWN);
// It starts from an empty folder, and empties only its own: a mistyped path must not delete
// someone's files.
if (DIR !== OWN && fs.existsSync(DIR) && fs.readdirSync(DIR).length > 0) {
  console.error(`${DIR} is not empty. Name a new or empty folder, or none to use ${OWN}.`);
  process.exit(1);
}
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });

// Small generator, so every run gives the same branch.
let state = 77;
const rnd = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
const chance = (p) => rnd() < p;
const pick = (list) => list[Math.floor(rnd() * list.length)];

const must = (what, res) => {
  if (!res || res.success === false) throw new Error(`${what}: ${JSON.stringify(res)}`);
  return res;
};

const BRANCH = {
  regional_association_name: 'الفرع الجهوي',
  local_branch_name: 'فرع النور (نموذج)',
  president_full_name: 'عبد السلام بن حميدة',
};
const USERS = [
  ['amina', 'أمينة', 'بن صالح', '01234561', '55000001', 'FinanceManager'],
  ['karim', 'كريم', 'الزواري', '01234562', '55000002', 'SessionSupervisor'],
  ['hedi', 'الهادي', 'المستيري', '01234563', '55000003', 'Administrator'],
];
const day = (d, time) => ({ day: d, time, timeMode: 'prayer', prayerTime: time });
const ASR = 'بعد صلاة العصر';
const MAGHRIB = 'بعد صلاة المغرب';
const ISHA = 'بعد صلاة العشاء';
const CLASSES = [
  {
    name: 'حلقة البراعم أ',
    group: 'children',
    age: 'الأطفال',
    teacher: 0,
    n: 18,
    days: [day('Saturday', ASR), day('Wednesday', ASR)],
  },
  {
    name: 'حلقة البراعم ب',
    group: 'children',
    age: 'الأطفال',
    teacher: 5,
    n: 18,
    days: [day('Saturday', ASR), day('Tuesday', ASR)],
  },
  {
    name: 'حلقة البراعم ج',
    group: 'children',
    age: 'الأطفال',
    teacher: 6,
    n: 12,
    days: [day('Sunday', ASR)],
  },
  {
    name: 'حلقة الناشئين',
    group: 'youth-boys',
    age: 'الناشئون (ذكور)',
    teacher: 1,
    n: 12,
    days: [day('Saturday', MAGHRIB), day('Thursday', MAGHRIB)],
  },
  {
    name: 'حلقة الناشئات',
    group: 'youth-girls',
    age: 'الناشئون (إناث)',
    teacher: 6,
    n: 12,
    days: [day('Saturday', ASR)],
  },
  {
    name: 'حلقة الشباب',
    group: 'young-men',
    age: 'الشباب (ذكور)',
    teacher: 2,
    n: 8,
    days: [day('Friday', MAGHRIB)],
  },
  {
    name: 'حلقة الشابات',
    group: 'young-women',
    age: 'الشباب (إناث)',
    teacher: 7,
    n: 8,
    days: [day('Sunday', ASR)],
  },
  {
    name: 'حلقة الرجال',
    group: 'men',
    age: 'الرجال',
    teacher: 3,
    n: 14,
    days: [day('Saturday', ISHA), day('Monday', ISHA)],
  },
  {
    name: 'حلقة النساء',
    group: 'women',
    age: 'النساء',
    teacher: 6,
    n: 14,
    days: [day('Thursday', ASR)],
  },
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let receipt = 0;
const nextReceipt = () => String((receipt += 1)).padStart(4, '0');
let voucher = 0;
const nextVoucher = () => String((voucher += 1)).padStart(3, '0');

(async () => {
  const t0 = Date.now();
  const say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
  const { app, page } = await open(DIR, '2026-09-02T09:00:00');
  try {
    await setupAdmin(page);
    await login(page);
    await stopTour(page);

    const profile = await api(page, 'getProfile');
    must(
      'profile',
      await api(page, 'updateProfile', {
        profileData: {
          ...Object.fromEntries(
            Object.entries(profile).filter(([k]) =>
              ['username', 'email', 'phone_number', 'national_id'].includes(k),
            ),
          ),
          first_name: ADMIN.firstName,
          last_name: ADMIN.lastName,
          national_id: '01234560',
          phone_number: '55000000',
          status: 'active',
        },
      }),
    );
    const { settings } = await api(page, 'getSettings');
    must(
      'settings',
      await api(page, 'updateSettings', {
        ...settings,
        ...BRANCH,
        annual_fee: '20',
        standard_monthly_fee: '25',
      }),
    );
    const { ageGroups } = await api(page, 'getAgeGroups');
    const men = ageGroups.find((g) => g.name === 'الرجال');
    must(
      'men pay yearly',
      await api(page, 'updateAgeGroup', men.id, {
        name: men.name,
        description: men.description || '',
        min_age: men.min_age,
        max_age: men.max_age,
        gender: men.gender,
        payment_frequency: 'ANNUAL',
        annual_fee: null,
        monthly_fee: null,
        class_year_fee: 200,
        is_active: true,
      }),
    );
    for (const [username, first, last, cin, phone, role] of USERS) {
      must(
        username,
        await api(page, 'addUser', {
          username,
          password: 'Demo#Account-2026',
          first_name: first,
          last_name: last,
          national_id: cin,
          phone_number: phone,
          roles: [role],
          employment_type: 'volunteer',
          need_guide: false,
        }),
      );
    }
    say('settings and users');

    for (const t of TEACHERS) {
      must(
        t.name,
        await api(page, 'addTeacher', {
          name: t.name,
          contact_info: t.phone,
          gender: t.gender,
          specialization: pick(['تحفيظ', 'تجويد', 'تحفيظ وتجويد']),
          years_of_experience: 3 + Math.floor(rnd() * 15),
        }),
      );
    }
    const teachers = (await api(page, 'getTeachers', {})).teachers;
    const surahs = await api(page, 'getSurahs');
    const surahList = surahs.surahs || surahs;
    const students = buildStudents();
    const surahIds = surahList.map((s) => s.id);
    const special = {};
    let index = 0;
    for (const s of students) {
      index += 1;
      const known =
        s.group === 'children' ? 4 + Math.floor(rnd() * 14) : 10 + Math.floor(rnd() * 27);
      const extra = {};
      if (index % 31 === 7) Object.assign(extra, { fee_category: 'EXEMPT' });
      else if (index % 29 === 11)
        Object.assign(extra, {
          fee_category: 'SPONSORED',
          sponsor_name: 'عبد المجيد الكريم',
          sponsor_phone: '55000009',
        });
      else if (index % 19 === 5)
        Object.assign(extra, { discount_percentage: 50, discount_reason: 'أخوان في الفرع' });
      const res = must(
        s.name,
        await api(page, 'addStudent', {
          name: s.name,
          date_of_birth: s.dob,
          gender: s.gender,
          contact_info: s.phone,
          status: 'active',
          surahIds: surahIds.slice(-known),
          ...(s.group === 'children' || s.group.startsWith('youth')
            ? { parent_name: `${s.name.split(/ بن | بنت /)[1]}`, parent_contact: s.phone }
            : {}),
          ...extra,
        }),
      );
      s.id = res.studentId || res.id || res.student?.id;
      special[s.id] = extra;
    }
    if (students.some((s) => !s.id)) {
      const all = (await api(page, 'getStudents', { page: 1, limit: 500 })).students;
      for (const s of students) s.id = all.find((x) => x.name === s.name).id;
    }
    say(`${students.length} students`);

    const classIds = {};
    for (const c of CLASSES) {
      const added = must(
        c.name,
        await api(page, 'addClass', {
          name: c.name,
          teacher_id: teachers.find((t) => t.name === TEACHERS[c.teacher].name).id,
          status: 'active',
          capacity: 25,
          age_group_id: ageGroups.find((g) => g.name === c.age).id,
          schedule: JSON.stringify(c.days),
          start_date: '2026-09-07',
          end_date: '2027-06-30',
          class_type: '',
        }),
      );
      const list =
        (await api(page, 'getClasses', {})).classes || (await api(page, 'getClasses', {}));
      classIds[c.name] = added.id || added.classId || list.find((x) => x.name === c.name).id;
      c.id = classIds[c.name];
      const free = students.filter((s) => s.group === c.group && !s.taken).slice(0, c.n);
      free.forEach((s) => {
        s.taken = true;
        s.className = c.name;
      });
      c.students = free;
      must(
        `enrol ${c.name}`,
        await api(
          page,
          'updateEnrollments',
          c.id,
          free.map((s) => s.id),
        ),
      );
    }
    say('classes and enrolments', CLASSES.map((c) => c.students.length).join('+'));

    // ---------------------------------------------------------------- the months
    const accounts = await api(page, 'getAccounts');
    const cash = (accounts.accounts || accounts)[0].id;
    const income = (date, amount, type, person, description, method = 'CASH') =>
      api(page, 'addTransaction', {
        type: 'INCOME',
        category: 'التبرعات النقدية',
        receipt_type: type,
        amount,
        transaction_date: date,
        description,
        payment_method: method,
        check_number: method === 'CHECK' ? `40${nextVoucher()}` : '',
        voucher_number: `M-${nextVoucher()}`,
        account_id: cash,
        related_person_name: person,
      });
    const expense = (date, amount, category, person, description, method = 'CASH') =>
      api(page, 'addTransaction', {
        type: 'EXPENSE',
        category,
        amount,
        transaction_date: date,
        description,
        payment_method: method,
        check_number: method === 'CHECK' ? `40${nextVoucher()}` : '',
        voucher_number: `P-${nextVoucher()}`,
        account_id: cash,
        related_person_name: person,
      });
    const money = {
      '2026-09': [
        () => income('2026-09-05', 400, 'تبرع', 'فاعل خير', 'تبرع بمناسبة افتتاح السنة'),
        () => income('2026-09-12', 180, 'انخراط', 'أعضاء الفرع', 'معاليم الانخراط'),
        () => expense('2026-09-03', 350, 'كراء وفواتير', 'مالك المحل', 'كراء شهر سبتمبر'),
        () => expense('2026-09-10', 220, 'لوازم مكتبية وصيانة', 'مكتبة الحي', 'دفاتر وأقلام'),
        () => expense('2026-09-28', 900, 'منح ومرتبات', 'المعلمون', 'منح شهر سبتمبر', 'TRANSFER'),
      ],
      '2026-10': [
        () => income('2026-10-09', 250, 'تبرع', 'عائلة الهمامي', 'تبرع نقدي'),
        () => income('2026-10-17', 160, 'نشاط', 'الأولياء', 'رحلة تعليمية'),
        () => expense('2026-10-03', 350, 'كراء وفواتير', 'مالك المحل', 'كراء شهر أكتوبر'),
        () =>
          expense('2026-10-17', 140, 'الفعاليات والتكوين والتنقلات', 'شركة النقل', 'حافلة الرحلة'),
        () => expense('2026-10-28', 900, 'منح ومرتبات', 'المعلمون', 'منح شهر أكتوبر', 'TRANSFER'),
      ],
      '2026-11': [
        () => income('2026-11-06', 800, 'تبرع', 'فاعل خير', 'تبرع لفائدة المسابقة', 'CHECK'),
        () => income('2026-11-14', 120, 'انخراط', 'أعضاء الفرع', 'معاليم الانخراط'),
        () => expense('2026-11-03', 350, 'كراء وفواتير', 'مالك المحل', 'كراء شهر نوفمبر'),
        () => expense('2026-11-21', 420, 'المسابقات والجوائز', 'مكتبة الحي', 'جوائز مسابقة الحفظ'),
        () => expense('2026-11-28', 900, 'منح ومرتبات', 'المعلمون', 'منح شهر نوفمبر', 'TRANSFER'),
      ],
      '2026-12': [
        () => income('2026-12-04', 300, 'تبرع', 'عائلة الشابي', 'تبرع نقدي'),
        () => expense('2026-12-03', 350, 'كراء وفواتير', 'مالك المحل', 'كراء شهر ديسمبر'),
        () => expense('2026-12-08', 85, 'نفقات متنوعة', 'محل الحي', 'مواد تنظيف'),
      ],
    };
    // Who pays when: most every month, some late, a few never.
    const habits = new Map(
      students.map((s, i) => [
        s.id,
        i % 10 < 6 ? 'monthly' : i % 10 < 8 ? 'late' : i % 10 === 8 ? 'part' : 'never',
      ]),
    );
    const months = ['2026-09', '2026-10', '2026-11', '2026-12'];
    for (const month of months) {
      const start = month === '2026-09' ? '2026-09-04' : `${month}-02`;
      await setDate(app, page, `${start}T09:00:00`);
      if (await page.locator('.topbar').count()) await page.reload();
      await page.waitForTimeout(300);
      if (
        await page
          .getByRole('heading', { name: 'تسجيل الدخول' })
          .count()
          .catch(() => 0)
      )
        await login(page);
      else {
        await page.waitForTimeout(800);
        if (await page.getByRole('heading', { name: 'تسجيل الدخول' }).count()) await login(page);
      }
      await stopTour(page).catch(() => {});
      await api(page, 'studentFeesGenerateAllCharges', undefined, true);
      // Payments are typed on the 27th of the month (the 12th in December) with their own days.
      const last = month === '2026-12' ? 11 : 27;
      await setDate(app, page, `${month}-${String(last).padStart(2, '0')}T09:30:00`);
      await page.reload();
      await page.waitForTimeout(600);
      if (await page.getByRole('heading', { name: 'تسجيل الدخول' }).count()) await login(page);
      for (const run of money[month]) must('money', await run());
      let paid = 0;
      for (const s of students.filter((x) => x.className)) {
        const habit = habits.get(s.id);
        if (special[s.id].fee_category === 'EXEMPT') continue;
        const st = await api(page, 'studentFeesGetBalanceSummary', s.id);
        const due = Number(st?.balance ?? st?.data?.balance ?? st?.totalBalance ?? NaN);
        if (Number.isNaN(due)) throw new Error(`balance shape: ${JSON.stringify(st)}`);
        if (due <= 0) continue;
        let amount = 0;
        if (habit === 'monthly') amount = month === '2026-12' && chance(0.4) ? 0 : due;
        else if (habit === 'late')
          amount = month === '2026-09' ? 20 : month === '2026-11' ? due : 0;
        else if (habit === 'part') amount = Math.min(due, month === '2026-09' ? 20 : 15);
        else amount = 0;
        amount = Math.min(amount, due);
        if (amount <= 0) continue;
        const d = 3 + Math.floor(rnd() * (last - 4));
        must(
          'payment',
          await api(page, 'studentFeesRecordPayment', {
            student_id: s.id,
            amount,
            payment_method: 'CASH',
            receipt_number: nextReceipt(),
            payment_date: `${month}-${String(d).padStart(2, '0')}`,
          }),
        );
        paid += 1;
      }
      say(month, `${paid} payments`);
    }

    // Attendance of every session since the start of the classes.
    let sessions = 0;
    for (const c of CLASSES) {
      const d = new Date(2026, 8, 7);
      while (d <= new Date(2026, 11, 11)) {
        if (c.days.some((x) => x.day === WEEKDAYS[d.getDay()])) {
          const records = {};
          c.students.forEach((s, i) => {
            const r = rnd();
            records[s.id] =
              r < (i % 9 === 4 ? 0.25 : 0.06) ? 'absent' : r < 0.12 ? 'late' : 'present';
          });
          must(
            'attendance',
            await api(page, 'saveAttendance', { classId: c.id, date: iso(d), records }),
          );
          sessions += 1;
        }
        d.setDate(d.getDate() + 1);
      }
    }
    say(`${sessions} sessions of attendance`);

    const stock = [
      ['مصاحف مجلدة', 'كتب ومراجع', 60, 15, 'شراء', 'جديد'],
      ['سبورة بيضاء', 'أخرى', 5, 90, 'شراء', 'جديد'],
      ['كراسي', 'أخرى', 80, 25, 'شراء', 'مقبول'],
      ['طاولات', 'أخرى', 24, 70, 'شراء', 'مقبول'],
      ['حاسوب مكتبي', 'إلكترونيات', 1, 1200, 'شراء', 'جديد'],
    ];
    const cats = await api(page, 'getInKindCategories', {});
    say('in-kind categories:', JSON.stringify((cats.categories || cats).map((x) => x.name)));
    for (const [item_name, category, quantity, unit_value, src, cond] of stock) {
      await api(page, 'addInventoryItem', {
        item_name,
        category,
        quantity,
        unit_value,
        acquisition_date: '2026-09-05',
        acquisition_source: src,
        condition_status: cond,
        location: 'مقر الفرع',
        notes: '',
      });
    }
    // The database dates a new student itself, with the computer's clock: they came in September.
    await sql(
      app,
      `UPDATE students SET enrollment_date =
        datetime('2026-09-02 09:00:00', '+' || (id * 7 % 9) || ' days', '+' || (id * 13 % 480) || ' minutes')`,
    );

    // A backup of the day before the filming, on a "USB key" that stays empty of anything else.
    const usb = work('data', 'usb');
    fs.rmSync(usb, { recursive: true, force: true });
    fs.mkdirSync(usb, { recursive: true });
    await setDate(app, page, '2026-12-11T12:00:00');
    const now = (await api(page, 'getSettings')).settings;
    must('backup folder', await api(page, 'updateSettings', { ...now, backup_path: usb }));
    must('backup', await api(page, 'runBackup', { ...now, backup_path: usb }));
    say('backup', fs.readdirSync(usb).join(' '));

    const totals = await api(page, 'studentFeesGetAll');
    const rows = totals.students || totals.data || totals;
    const by = {};
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      const k = r.payment_status || r.status || r.fee_status || '?';
      by[k] = (by[k] || 0) + 1;
    });
    say('fees rows', Array.isArray(rows) ? rows.length : typeof rows, JSON.stringify(by));
    say(
      'summary',
      JSON.stringify(
        await api(page, 'getFinancialSummary', { startDate: '2026-09-01', endDate: '2026-12-31' }),
      ).slice(0, 700),
    );
  } finally {
    await app.close().catch(() => {});
  }
  say('done', DIR);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
