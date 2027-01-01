/**
 * Films the guide on the real app: `node shoot.js <part>`, with part one of a (first run, settings,
 * users), b (introduction, teachers, students), c (classes, attendance), d (fees, money),
 * e (reports, backup). Each part works on its own data, so all can run at the same time.
 */
const fs = require('fs');
const path = require('path');
const { ADMIN, open, login, stopTour, api, sql } = require('./app');
const { Film } = require('./film');
const { work } = require('./paths');
const { steps: words } = require('./script');

const PARTS = ['a', 'b', 'c', 'd', 'e'];
const part = process.argv[2];
const only = process.argv[3]; // stops after this step, to try one quickly
// The part names the folders that are emptied below.
if (!PARTS.includes(part)) {
  console.error(`Usage: node shoot.js <${PARTS.join('|')}> [last step]`);
  process.exit(1);
}
const SCALE = Number(process.env.SCALE || 2);
const NOW = '2026-12-12T10:00:00';
const BRANCH = work('data', 'branch');
const USB = work('data', `usb-${part}`);

const TEACHER = { name: 'الأستاذ ياسين بن عمار', phone: '55000010' };
const STUDENT = { name: 'يوسف بن أحمد الورتاني', dob: '2017-03-14' };
const MATES = [
  { name: 'ريان بن سمير الورتاني', dob: '2018-05-02' },
  { name: 'محمد أمين بن فتحي الورتاني', dob: '2017-11-20' },
];
const CLASS = 'حلقة البراعم د';

class Done extends Error {}

(async () => {
  const dir = work('data', `shoot-${part}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(USB, { recursive: true, force: true });
  fs.mkdirSync(USB, { recursive: true });
  if (part === 'a') fs.mkdirSync(dir, { recursive: true });
  else fs.cpSync(BRANCH, dir, { recursive: true });

  const film = new Film(work('film', part), { scale: SCALE });
  const { app, page } = await open(dir, part === 'a' ? '2026-09-02T09:00:00' : NOW, {
    scale: SCALE,
  });
  page.setDefaultTimeout(9000);
  const side = (label) => page.locator('a.nav-link', { hasText: label });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const pane = page.locator('.tab-pane.active');
  const modal = page.locator('.modal.show').last();
  const dialogBox = modal.locator('.modal-content');
  const button = (name, root = page) => root.getByRole('button', { name });
  const settle = (ms = 500) => page.waitForTimeout(ms);
  const modalOpen = (title) => () =>
    modal.locator('.modal-title', { hasText: title }).waitFor({ timeout: 15000 });
  const noModal = () => page.locator('.modal.show').waitFor({ state: 'detached', timeout: 15000 });
  const closeModal = async () => {
    await page.keyboard.press('Escape');
    await noModal();
  };
  const step = async (id, run) => {
    if (!words[id]) throw new Error(`No words for ${id}`);
    await film.step(id, words[id], run);
    if (only === id) throw new Done();
  };
  const goTo = async (label) => {
    await side(label).click();
    await settle(900);
  };
  const openTab = async (name) => {
    await tab(name).click();
    await settle(700);
  };

  try {
    if (part === 'a') {
      await page.locator('#setup-username').waitFor({ timeout: 25000 });
      await film.use(app, page);
      await settle();
      await partA();
    } else {
      await login(page);
      await stopTour(page);
      // New students are registered on the day of the film, not on the computer's own date.
      await sql(
        app,
        `CREATE TEMP TRIGGER film_day AFTER INSERT ON students
          BEGIN UPDATE students SET enrollment_date = '${NOW.replace('T', ' ')}' WHERE id = NEW.id; END`,
      );
      await film.use(app, page);
      await settle(900);
      await { b: partB, c: partC, d: partD, e: partE }[part]();
    }
  } catch (e) {
    if (!(e instanceof Done)) throw e;
  } finally {
    film.save({ part });
    await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(USB, { recursive: true, force: true });
  }
  console.log(part, film.steps.length, 'steps,', film.count, 'pictures');

  // ================================================================ a: first run, settings, users
  async function partA() {
    await step('start-admin', async () => {
      const title = page.getByRole('heading', { name: 'إنشاء مدير النظام' });
      film.wait(1000);
      await film.frame([title, page.locator('input[name="setup-confirm-password"]')], {
        pad: 34,
        max: 1.4,
        ms: 1400,
      });
      film.at('«مدير النظام»');
      await film.ring(title, { ms: 2600 });
    });
    await step('start-password', async () => {
      await film.look(page.locator('input[name="setup-password"]'), { zoom: 1.6 });
      await film.type(page.locator('#setup-username'), ADMIN.username, { pictures: 5 });
      film.at('كلمة مرور قوية');
      await film.type(page.locator('input[name="setup-password"]'), ADMIN.password);
      film.at('وأعد كتابتها');
      await film.type(page.locator('input[name="setup-confirm-password"]'), ADMIN.password);
    });
    await step('start-key', async () => {
      const key = page.locator('input[name="setup-transfer-key"]');
      await film.reveal(key);
      await film.look(key, { zoom: 1.6 });
      await film.type(key, ADMIN.key);
      await film.type(page.locator('input[name="setup-confirm-transfer-key"]'), ADMIN.key);
      film.at('احفظه');
      await film.ring(key, { ms: 1800 });
    });
    await step('start-login', async () => {
      const create = button('إنشاء مدير النظام');
      await film.look(create, { zoom: 1.45, dy: -60 });
      await film.click(create, {
        until: () =>
          page.getByRole('heading', { name: 'تسجيل الدخول' }).waitFor({ timeout: 25000 }),
        settle: 600,
      });
      await film.clearToasts();
      film.at('ثم سجّل الدخول');
      await film.look(page.locator('.signin-card'), { zoom: 1.45 });
      await film.type(page.locator('#username'), ADMIN.username, { pictures: 4 });
      await film.type(page.locator('input[name="password"]'), ADMIN.password, { pictures: 8 });
      await film.look();
      await film.click(button('تسجيل الدخول'), {
        until: () => page.locator('.onboarding-guide').waitFor({ timeout: 25000 }),
        settle: 900,
        ms: 350,
      });
    });
    await step('start-tour', async () => {
      const guide = page.locator('.onboarding-guide');
      await film.look(guide, { zoom: 1.5 });
      film.at('تابعه أو أوقفه');
      await film.move(button('التالي', guide));
      film.wait(700);
      await film.click(button('إيقاف العرض', guide), {
        until: () => guide.waitFor({ state: 'hidden' }),
        settle: 500,
      });
      await film.look();
      film.at('ويمكنك العودة إليه');
      await film.ring(button('تشغيل دليل الإعداد'), { ms: 1800 });
    });
    await step('start-menu', async () => {
      await film.look(side('الفصول الدراسية'), { zoom: 1.35, dx: -40 });
      for (const label of ['شؤون الطلاب', 'الفصول الدراسية', 'الشؤون المالية', 'الإعدادات']) {
        await film.move(side(label), { fx: 0.62 });
        film.wait(330);
      }
    });

    await step('setup-names', async () => {
      await film.look();
      await film.click(side('الإعدادات'), {
        until: () =>
          page.getByRole('heading', { name: 'إعدادات النظام والنسخ الاحتياطي' }).waitFor(),
        settle: 700,
      });
      const branch = pane.locator('input[name="local_branch_name"]');
      const president = pane.locator('input[name="president_full_name"]');
      await film.frame([page.getByRole('tablist'), button('حفظ جميع التغييرات')]);
      await film.type(branch, 'فرع النور (نموذج)', { pictures: 9 });
      await film.type(president, 'عبد السلام بن حميدة', { pictures: 9 });
      await film.click(button('حفظ جميع التغييرات'));
      await film.toast('تم تحديث الإعدادات بنجاح');
      film.at('يظهر اسم الفرع');
      await film.clearToasts();
      await film.look(page.locator('.sidebar'), { zoom: 1.75, dy: -220 });
      const shown = page.locator('.sidebar').getByText('فرع النور (نموذج)');
      await film.shot({ ms: 200 });
      await film.ring(shown, { pad: 2, ms: 2200 });
    });
    await step('setup-fees', async () => {
      await film.look();
      await film.click(tab('إعدادات الرسوم'), { settle: 500 });
      const annual = pane.locator('input[name="annual_fee"]');
      const monthly = pane.locator('input[name="standard_monthly_fee"]');
      await film.frame([page.getByRole('tablist'), annual, monthly]);
      film.at('معلوم الترسيم');
      await film.type(annual, '20', { ms: 160 });
      film.at('ثم الرسوم الشهرية');
      await film.type(monthly, '25', { ms: 160 });
    });
    await step('setup-save', async () => {
      const save = button('حفظ جميع التغييرات');
      await film.look();
      await film.click(save);
      await film.toast('تم تحديث الإعدادات بنجاح');
    });
    await step('setup-ages', async () => {
      await film.reveal(tab('فئات عمرية'));
      await film.click(tab('فئات عمرية'), {
        until: () => pane.locator('tbody tr').first().waitFor(),
        settle: 500,
      });
      const table = pane.locator('table');
      await film.look(table, { zoom: 1.45, dy: -190 });
      film.at('نظام دفع');
      const head = (name) => table.locator('thead th', { hasText: name });
      const column = async (name) => {
        const h = await head(name).boundingBox();
        return { x: h.x, y: h.y, width: h.width, height: 768 - h.y - 14 };
      };
      await film.ring(await column('نظام الدفع'), { pad: 0, ms: 2200 });
      film.at('ويمكن أن تكون');
      await film.ring(await column('رسوم الفصل'), { pad: 0, ms: 2000 });
    });
    await step('setup-yearly', async () => {
      const row = pane.locator('tbody tr', { hasText: 'الرجال' });
      await film.reveal(row);
      await film.look();
      await film.click(button('تعديل', row), {
        until: modalOpen('تعديل الفئة العمرية'),
        settle: 500,
      });
      const frequency = modal.locator('select[name="payment_frequency"]');
      await film.look(frequency, { zoom: 1.55 });
      await film.choose(frequency, 'سنوي (يدفع مرة واحدة للسنة)');
      film.at('فاكتب ثمن السنة');
      const price = modal.locator('input[name="class_year_fee"]');
      await film.type(price, '200', { ms: 170 });
      film.at('يدفعه الطالب');
      await film.ring(price, { ms: 1800 });
      await film.click(button('حفظ', modal), { until: noModal, settle: 700 });
      await film.look();
    });

    await step('users-open', async () => {
      await film.look();
      await film.click(side('إدارة المستخدمين'), {
        until: () => page.locator('tbody tr').first().waitFor(),
        settle: 500,
      });
      film.at('يُنشئ مدير النظام');
      await film.click(button('إضافة مستخدم جديد'), {
        until: modalOpen('إضافة مستخدم جديد'),
        settle: 500,
      });
    });
    await step('users-form', async () => {
      const field = (name) => modal.locator(`input[name="${name}"]`);
      await film.look(field('username'), { zoom: 1.5, dx: -185, dy: 90 });
      await film.type(field('username'), 'amina', { pictures: 5 });
      await film.type(field('password'), 'Demo#Account-2026', { pictures: 8 });
      film.at('ثم الاسم واللقب');
      await film.reveal(field('last_name'));
      await film.look(field('last_name'), { zoom: 1.5, dx: 185, dy: 60 });
      await film.type(field('first_name'), 'أمينة', { pictures: 5 });
      await film.type(field('last_name'), 'بن صالح', { pictures: 6 });
      film.at('ورقم بطاقة');
      await film.type(field('national_id'), '01234561', { pictures: 6 });
      await film.type(field('phone_number'), '55000001', { pictures: 6 });
    });
    await step('users-role', async () => {
      const finance = modal.locator('#role-FinanceManager');
      const admin = modal.locator('#role-Administrator');
      const supervisor = modal.locator('#role-SessionSupervisor');
      await film.reveal(finance);
      await film.look(finance, { zoom: 1.7, dx: 60 });
      const line = async (box) => {
        const b = await box.locator('..').boundingBox();
        return { x: b.x + b.width - 150, y: b.y, width: 150, height: b.height };
      };
      film.at('«الهيئة المديرة»');
      await film.ring(await line(admin), { pad: 3 });
      film.at('و«مسؤول مالي»');
      await film.ring(await line(finance), { pad: 3 });
      film.at('و«مشرف حصص»');
      await film.ring(await line(supervisor), { pad: 3, ms: 1600 });
      await film.click(admin);
      await film.click(finance);
      if (await admin.isChecked()) throw new Error('Administrator is still ticked');
      if (!(await finance.isChecked())) throw new Error('FinanceManager is not ticked');
    });
    await step('users-save', async () => {
      const save = button('إضافة المستخدم', modal);
      await film.reveal(save, { block: 'end' });
      await film.look();
      await film.click(save, { until: noModal, settle: 500 });
      const row = page.locator('tbody tr', { hasText: 'amina' });
      await row.waitFor();
      film.at('فيصبح الحساب');
      const b = await row.boundingBox();
      // The right side of the row: number, name, user name and role.
      const shown = { x: b.x + b.width * 0.2, y: b.y, width: b.width * 0.8, height: b.height };
      await film.look(shown, { zoom: 1.4 });
      await film.ring(shown, { pad: 2, ms: 2000 });
    });
  }

  // ================================================================ b: introduction, teachers, students
  async function partB() {
    const details = async (name) => {
      const row = page.locator('table.students-table tbody tr', { hasText: name }).first();
      await row.getByRole('button', { name: 'عرض تفاصيل الطالب' }).click();
      await modalOpen('تفاصيل الطالب')();
      await settle(400);
    };
    await step('intro-home', async () => {
      film.at('حصص اليوم');
      const today = page.locator('.dashboard-panel', { hasText: 'فصول اليوم' });
      await film.look(today, { zoom: 1.3, ms: 1300 });
      film.at('وعدد الطلاب');
      await film.look(null, { ms: 900 });
      await film.reveal(page.locator('.card', { hasText: 'الإيرادات الشهرية' }).last(), {
        block: 'end',
        frames: 24,
      });
    });
    await goTo('شؤون الطلاب');
    await step('intro-students', async () => {
      film.wait(900);
      await details('آدم بن هادي الدريدي');
      await film.shot({ ms: 380 });
      const box = await dialogBox.boundingBox();
      const near = (y) =>
        film.frame({ x: box.x, y, width: box.width, height: 440 }, { pad: 14, ms: 900 });
      await near(box.y);
      film.at('وبيانات وليّه');
      await near((await modal.getByText('معلومات ولي الأمر').first().boundingBox()).y - 110);
      film.at('وما يحفظه');
      const known = modal.getByText('السور المحفوظة').first();
      await film.reveal(known);
      await near((await known.boundingBox()).y - 260);
      await film.shot();
    });
    await closeModal();
    await goTo('الفصول الدراسية');
    await step('intro-classes', async () => {
      const row = page.locator('tbody tr').first();
      await film.look(row, { zoom: 1.35, dy: 90, ms: 1300 });
      film.at('ومواعيد حصصه');
      await film.ring(row.locator('td').nth(3), { pad: 1 });
      film.at('وقائمة طلابه');
      film.ringOff();
      await row.locator('button').first().click();
      await modalOpen('إدارة الطلاب في فصل')();
      await settle(600);
      await film.shot({ ms: 380 });
      await film.look(dialogBox, { zoom: 1.5, dy: -20, ms: 900 });
    });
    await closeModal();
    await goTo('الحضور والغياب');
    await page.locator('#classSelect').selectOption({ label: 'حلقة البراعم أ' });
    await page.locator('table tbody tr').first().waitFor();
    await settle(500);
    await step('intro-attendance', async () => {
      const list = page.locator('table tbody');
      const b = await list.boundingBox();
      await film.look({ x: b.x, y: b.y, width: b.width, height: 330 }, { zoom: 1.4, ms: 1300 });
      const rows = list.locator('tr');
      await rows.nth(2).getByRole('button', { name: 'غياب' }).click();
      await film.shot({ ms: 160 });
      film.wait(500);
      await rows.nth(4).getByRole('button', { name: 'تأخر' }).click();
      await film.shot({ ms: 160 });
      film.at('وتبقى السجلات');
      const saved = page.locator('.card', { hasText: 'سجلات الحضور المحفوظة' }).last();
      await film.content({ ms: 1100 });
      await film.ring(saved, { pad: 2, ms: 1500 });
    });
    await goTo('الشؤون المالية');
    await openTab('رسوم الطلاب');
    await step('intro-fees', async () => {
      const box = (label) => pane.locator('.card', { hasText: label }).last();
      await film.content({ y: 90, ms: 1300 });
      film.at('من دفع،');
      await film.ring(box('عدد الطلاب المسددين'), { pad: 3 });
      film.at('ومن دفع جزءًا');
      await film.ring(box('الطلاب الذين دفعوا جزئياً'), { pad: 3 });
      film.at('ومن لم يدفع');
      await film.ring(box('الطلاب غير المسددين'), { pad: 3, ms: 1500 });
    });
    await openTab('لوحة التحكم');
    await pane.getByLabel('الفترة').selectOption('academicYear');
    await settle(700);
    await step('intro-money', async () => {
      await film.content({ y: 110, ms: 1400 });
      film.at('مع وصولات');
      await openTab('المداخيل');
      await pane.locator('tbody tr').first().getByRole('button', { name: /طباعة/ }).click();
      await modalOpen('وصل استلام')();
      await settle(500);
      await film.shot({ ms: 380 });
      await film.look(dialogBox, { zoom: 1.35, dy: -40, ms: 900 });
      film.at('وتقارير');
      await closeModal();
      await openTab('التقارير المالية');
      await film.shot({ ms: 380 });
      await film.content({ y: 110, ms: 900 });
    });

    await goTo('الرئيسية');
    await page.locator('.card', { hasText: 'الإيرادات الشهرية' }).last().waitFor();
    await step('teachers-later', async () => {
      film.wait(500);
      const stat = (label) => page.locator('.card', { hasText: label }).last();
      await film.reveal(stat('المعلمون'));
      await film.frame([stat('الطلاب النشطون'), stat('الفصول النشطة')], { pad: 16 });
      film.at('120 طالبًا');
      await film.ring(stat('الطلاب النشطون'), { pad: 3 });
      film.at('و8 معلمين');
      await film.ring(stat('المعلمون'), { pad: 3 });
      film.at('و9 فصول');
      await film.ring(stat('الفصول النشطة'), { pad: 3, ms: 1400 });
    });
    await step('teachers-open', async () => {
      await film.look();
      await film.click(side('شؤون المعلمين'), {
        until: () => page.locator('tbody tr').first().waitFor(),
        settle: 500,
      });
      film.at('واضغط');
      await film.click(button('إضافة معلم'), { until: modalOpen('إضافة معلم جديد'), settle: 500 });
    });
    await step('teachers-form', async () => {
      const name = modal.locator('input[name="name"]');
      const phone = modal.locator('input[name="contact_info"]');
      await film.look(phone, { zoom: 1.6, dx: -185, dy: 30 });
      await film.type(name, TEACHER.name);
      film.at('ورقم هاتفه');
      await film.type(phone, TEACHER.phone, { pictures: 8 });
      film.at('ثم اضغط');
      const save = button('إضافة المعلم', modal);
      await film.look();
      await film.reveal(save, { block: 'end' });
      await film.click(save, { until: noModal, settle: 300 });
      await film.toast(TEACHER.name);
    });

    await step('students-open', async () => {
      await film.look();
      await film.click(side('شؤون الطلاب'), {
        until: () => page.locator('table.students-table tbody tr').first().waitFor(),
        settle: 500,
      });
      film.at('اضغط «إضافة طالب»');
      await film.click(button('إضافة طالب'), { until: modalOpen('إضافة طالب جديد'), settle: 500 });
    });
    await step('students-form', async () => {
      const name = modal.locator('#formStudentName');
      const dob = modal.locator('#formStudentDob');
      const gender = modal.locator('#formStudentGender');
      await film.look(name, { zoom: 1.6, dx: -185, dy: 60 });
      await film.type(name, STUDENT.name);
      film.at('ثم تاريخ ميلاده');
      await film.set(dob, STUDENT.dob);
      film.at('منه يحسب');
      const age = modal.getByText('العمر: 9 سنوات');
      await age.waitFor();
      await film.ring(age, { ms: 1900 });
      film.at('ثم اختر الجنس');
      await film.choose(gender, 'ذكر');
    });
    await step('students-optional', async () => {
      const go = async (heading) => {
        const target = modal.getByRole('heading', { name: heading });
        await film.reveal(target, { block: 'start', frames: 16 });
      };
      await film.look(dialogBox, { zoom: 1.45, dy: -700, ms: 700 });
      film.at('وليّ الأمر');
      await go('معلومات ولي الأمر');
      film.at('والحالة الصحية');
      await go('معلومات الطوارئ والصحة');
      film.at('والمدرسة');
      await go('المعلومات الدراسية والمهنية');
      film.at('والسور');
      await go('معلومات الجمعية');
      film.wait(600);
    });
    await step('students-fee', async () => {
      const fee = modal.locator('#formFeeCategory');
      await film.reveal(fee);
      await film.look(fee, { zoom: 1.6, dx: -185, dy: 50 });
      await film.choose(fee, 'يستطيع الدفع');
      film.at('ويمكن منحه');
      await film.ring(modal.locator('#formDiscountPercentage'), { ms: 2000 });
    });
    await step('students-save', async () => {
      const save = button('إضافة الطالب', modal);
      await film.reveal(save, { block: 'end' });
      await film.look();
      await film.click(save, { until: noModal, settle: 300 });
      await film.toast(STUDENT.name);
      film.at('ويأخذ كل طالب');
      const cells = page.locator('table.students-table tbody tr td:nth-child(2)');
      const first = await cells.first().boundingBox();
      await film.content({ y: 768 });
      await film.ring({ ...first, height: 768 - first.y - 10 }, { pad: 0, ms: 1800 });
    });
    await step('students-search', async () => {
      const search = page.getByPlaceholder('البحث بالاسم أو الرقم التعريفي...');
      await film.content({ y: 100 });
      await film.type(search, 'يوسف بن احمد', { pictures: 8 });
      const row = page.locator('table.students-table tbody tr', { hasText: STUDENT.name });
      await row.waitFor();
      await settle(500);
      await film.shot();
      film.at('ثم افتح ملفه');
      const eye = row.getByRole('button', { name: 'عرض تفاصيل الطالب' });
      await film.click(eye, { until: modalOpen('تفاصيل الطالب'), settle: 500 });
      await film.look(dialogBox, { zoom: 1.4, dy: -130 });
    });
    await step('students-import', async () => {
      await closeModal();
      await film.look(null, { ms: 600 });
      await film.shot({ ms: 220 });
      film.at('فاستوردها');
      await film.click(button('استيراد البيانات'), {
        until: modalOpen('استيراد بيانات الطلاب'),
        settle: 500,
      });
      await film.look(dialogBox, { zoom: 1.5 });
      await film.ring(modal.getByRole('button', { name: 'بدء معالج الاستيراد' }), { ms: 1600 });
    });
  }

  // ================================================================ c: classes, attendance
  async function partC() {
    // The teacher and the student added in the chapters before.
    await api(page, 'addTeacher', {
      name: TEACHER.name,
      contact_info: TEACHER.phone,
      gender: 'Male',
    });
    for (const s of [STUDENT, ...MATES]) {
      const res = await api(page, 'addStudent', {
        name: s.name,
        date_of_birth: s.dob,
        gender: 'Male',
        status: 'active',
      });
      if (res && res.success === false) throw new Error(JSON.stringify(res));
    }
    await step('classes-open', async () => {
      await film.click(side('الفصول الدراسية'), {
        until: () => page.locator('tbody tr').first().waitFor(),
        settle: 500,
      });
      await film.click(button('إضافة فصل'), { until: modalOpen('إضافة فصل جديد'), settle: 500 });
      const name = modal.locator('input[name="name"]');
      const teacher = modal.locator('select[name="teacher_id"]');
      await film.frame([modal.locator('.modal-title'), name, teacher], { pad: 34 });
      film.at('ثم اكتب اسمه');
      await film.type(name, CLASS, { pictures: 9 });
      film.at('واختر المعلم');
      await film.choose(teacher, TEACHER.name);
    });
    await step('classes-age', async () => {
      const status = modal.locator('select[name="status"]');
      const age = modal.locator('select[name="age_group_id"]');
      await film.frame([status, age], { pad: 30 });
      await film.choose(status, 'نشط');
      film.at('ثم اختر الفئة');
      const label = (
        await age.locator('option', { hasText: 'الأطفال' }).first().innerText()
      ).trim();
      await film.choose(age, label);
    });
    await step('classes-time', async () => {
      const day = modal.locator('label', { hasText: 'اليوم' }).locator('..').locator('select');
      await film.reveal(day);
      await film.look(day, { zoom: 1.5, dx: -230, dy: 30 });
      await film.choose(day, 'السبت');
      const time = modal.locator('button:has-text("بعد صلاة العصر")').first();
      await film.click(time);
      film.at('ثم اضغط');
      const save = button('إضافة الفصل', modal);
      await film.look();
      await film.reveal(save, { block: 'end' });
      await film.click(save, { until: noModal, settle: 300 });
      await film.toast(CLASS);
    });
    const row = page.locator('tbody tr', { hasText: CLASS });
    await step('classes-enrol-open', async () => {
      await film.reveal(row);
      const manage = row.locator('button.btn-outline-primary').first();
      await film.content({ y: (await row.boundingBox()).y - 200 });
      film.at('اضغط زر');
      await film.move(manage);
      await film.ring(manage, { pad: 4, ms: 900 });
      await film.click(manage, { until: modalOpen('إدارة الطلاب في فصل'), settle: 700 });
      await film.look(dialogBox, { zoom: 1.5 });
    });
    await step('classes-enrol', async () => {
      const free = modal.locator('.enrollment-list').nth(1);
      await film.look(dialogBox, { zoom: 1.5 });
      for (const s of [STUDENT, ...MATES]) {
        const item = free.locator('.list-group-item', { hasText: s.name });
        await item.evaluate((el) => {
          el.parentElement.scrollTop = el.offsetTop - el.parentElement.offsetTop - 60;
          el.closest('.enrollment-list').scrollTop = Math.max(0, el.offsetTop - 60);
        });
        await film.shot({ ms: 220 });
        await film.click(item.locator('button.text-success'), { reveal: false, settle: 350 });
        await film.clearToasts();
      }
      film.at('ثم احفظ');
      await film.click(button('حفظ التغييرات', modal), { until: noModal, settle: 300 });
      await film.look();
      await film.toast('تم تحديث قائمة الطلاب بنجاح');
    });

    await step('attendance-open', async () => {
      await film.click(side('الحضور والغياب'), {
        until: () => page.getByRole('heading', { name: 'تسجيل الحضور والغياب' }).waitFor(),
        settle: 700,
      });
      const select = page.locator('#classSelect');
      await film.content({ y: 60 });
      film.at('واختر الفصل');
      await film.choose(select, 'حلقة البراعم ب');
      await settle(600);
      await film.shot();
      film.at('التاريخ هو');
      await film.ring(page.locator('input[type="date"]').first(), { ms: 1900 });
    });
    await step('attendance-mark', async () => {
      const rows = page.locator('table tbody tr');
      await film.frame(
        [page.getByRole('heading', { name: 'تعديل سجل الحضور' }), rows.nth(0), rows.nth(5)],
        { pad: 30 },
      );
      film.at('فغيّر حالة');
      await film.click(rows.nth(1).getByRole('button', { name: 'غياب' }));
      await film.click(rows.nth(3).getByRole('button', { name: 'تأخر' }));
    });
    await step('attendance-save', async () => {
      const save = button('حفظ التغييرات');
      await film.look(null, { ms: 700 });
      await film.reveal(save, { block: 'end' });
      await film.click(save, {
        until: () => page.locator('.alert-info').first().waitFor(),
        settle: 500,
      });
      await film.toast('تم حفظ سجل الحضور بنجاح');
      film.at('فيُغلق السجل');
      await film.clearToasts();
      const locked = page.locator('.alert-info', { hasText: 'محفوظ ومغلق' }).first();
      await film.reveal(locked);
      await film.shot();
      await film.content({ y: 60 });
      await film.ring(locked, { ms: 1700 });
      film.at('وتجد الحصص');
      const saved = page.locator('.card', { hasText: 'سجلات الحضور المحفوظة' }).last();
      await film.ring(saved, { pad: 2, ms: 1900 });
    });
  }

  // ================================================================ d: fees, money
  async function partD() {
    // Someone who paid a part and still owes December.
    const PAYER = 'آدم بن إبراهيم القاسمي';
    await step('fees-open', async () => {
      await film.click(side('الشؤون المالية'), {
        until: () => tab('رسوم الطلاب').waitFor(),
        settle: 800,
      });
      film.at('ثم «رسوم الطلاب»');
      await film.click(tab('رسوم الطلاب'), {
        until: () => pane.locator('tbody tr').first().waitFor(),
        settle: 600,
      });
      film.at('يُنشئ البرنامج');
      await film.content({ y: 100, ms: 1100 });
    });
    const table = pane.locator('table').first();
    await step('fees-table', async () => {
      await film.reveal(table, { block: 'start' });
      const b = await table.boundingBox();
      await film.look({ x: b.x, y: b.y, width: b.width, height: 300 }, { zoom: 1.4 });
      const column = async (name) => {
        const h = await table.locator('thead th', { hasText: name }).boundingBox();
        return { x: h.x, y: h.y, width: h.width, height: Math.min(b.height, 768 - h.y - 12) };
      };
      film.at('المبلغ المستحق');
      await film.ring(await column('إجمالي المستحق'), { pad: 0 });
      film.at('والمدفوع');
      await film.ring(await column('إجمالي المدفوع'), { pad: 0 });
      film.at('والمتبقي');
      await film.ring(await column('المبلغ المتبقي'), { pad: 0 });
      film.at('وحالة الدفع');
      await film.ring(await column('الحالة'), { pad: 0, ms: 1500 });
    });
    const row = pane.locator('tbody tr', { hasText: PAYER });
    const search = pane.getByPlaceholder('البحث بالاسم...');
    await step('fees-find', async () => {
      await film.reveal(search);
      await film.content({ y: (await search.boundingBox()).y - 200 });
      await film.type(search, 'آدم بن إبراهيم', { pictures: 8 });
      await row.waitFor();
      await settle(300);
      await film.shot();
      film.at('ثم اضغط');
      await film.click(row.locator('button.btn-success'), {
        until: modalOpen('تسجيل دفعة جديدة'),
        settle: 600,
      });
    });
    await step('fees-pay', async () => {
      const amount = modal.locator('input[type="number"]').first();
      const receipt = modal.getByPlaceholder('أدخل رقم الوصل');
      await film.look(amount, { zoom: 1.5, dx: -185, dy: 60 });
      await film.type(amount, '25', { ms: 170 });
      film.at('ثم رقم الوصل');
      await film.type(receipt, '0315', { pictures: 4, ms: 130 });
      film.at('واضغط');
      const save = button('تسجيل الدفعة', modal);
      await film.look();
      await film.reveal(save, { block: 'end' });
      await film.click(save, { until: noModal, settle: 300 });
      await film.toast('تم تسجيل الدفعة بنجاح');
      film.at('تُضاف الدفعة');
      await film.clearToasts();
      await film.shot();
      await film.look(row, { zoom: 1.4 });
      await film.ring(row, { pad: 2, ms: 2000 });
    });
    await step('fees-details', async () => {
      const eye = row.locator('button').first();
      await film.click(eye, { until: modalOpen('تفاصيل الرسوم'), settle: 600 });
      await film.look(dialogBox, { zoom: 1.45 });
      const line = (text) => modal.locator('tbody tr', { hasText: text }).first();
      film.at('معلوم الترسيم');
      await film.ring(line('معلوم الترسيم'), { pad: 1 });
      film.at('ورسوم كل شهر');
      const first = await line('سبتمبر').boundingBox();
      const last = await line('ديسمبر').boundingBox();
      await film.ring(
        { x: first.x, y: first.y, width: first.width, height: last.y + last.height - first.y },
        { pad: 1, ms: 1700 },
      );
    });
    await step('fees-history', async () => {
      await closeModal();
      await film.shot({ ms: 220 });
      await film.look(null, { ms: 600 });
      await film.click(row.locator('button.btn-success'), {
        until: modalOpen('تسجيل دفعة جديدة'),
        settle: 600,
      });
      const history = modal.getByText('سجل الدفعات السابقة');
      await film.reveal(history);
      const line = modal.locator('tbody tr').first();
      await film.look(line, { zoom: 1.5 });
      film.at('طباعة الوصل');
      const buttons = line.locator('button');
      const print = buttons.nth(1);
      await film.move(print);
      await film.ring(print, { pad: 4 });
      film.at('أو إلغاء');
      const cancel = line.getByRole('button', { name: 'إلغاء' });
      await film.move(cancel);
      await film.ring(cancel, { pad: 4, ms: 1500 });
    });

    await step('money-open', async () => {
      await closeModal();
      await film.look(null, { ms: 500 });
      await film.shot({ ms: 220 });
      await film.click(tab('المداخيل'), {
        until: () => pane.locator('tbody tr').first().waitFor(),
        settle: 500,
      });
      film.at('اضغط');
      await film.click(button('إضافة مدخول', pane), {
        until: modalOpen('إضافة مدخول'),
        settle: 500,
      });
    });
    await step('money-form', async () => {
      const field = (name) => modal.locator(`[name="${name}"]`);
      await film.look(field('receipt_type'), { zoom: 1.55, dy: 20 });
      await film.type(field('voucher_number'), 'M-021', { pictures: 5, ms: 110 });
      film.at('ونوع المدخول');
      await film.choose(field('receipt_type'), 'تبرع');
      film.at('والمبلغ');
      await film.type(field('amount'), '150', { ms: 150 });
      await film.type(field('related_person_name'), 'عائلة العياري', { pictures: 6 });
      film.at('ثم احفظ');
      await film.look();
      await film.click(button('حفظ', modal), { until: modalOpen('وصل استلام'), settle: 700 });
      await film.clearToasts();
      await film.shot();
      await film.look(dialogBox, { zoom: 1.35, dy: -60 });
      film.at('جاهزًا');
      await film.shot();
    });
    await step('money-expense', async () => {
      await closeModal();
      await film.look(null, { ms: 500 });
      await film.shot({ ms: 220 });
      await film.click(tab('المصاريف'), {
        until: () => pane.locator('tbody tr').first().waitFor(),
        settle: 500,
      });
      film.at('مع «إذن');
      await film.click(pane.locator('tbody tr').first().getByRole('button', { name: /طباعة/ }), {
        until: modalOpen('إذن بالدفع'),
        settle: 600,
      });
      await film.look(dialogBox, { zoom: 1.35, dy: -40 });
      film.wait(900);
    });
    await step('money-rule', async () => {
      await closeModal();
      await film.look(null, { ms: 500 });
      await film.shot({ ms: 220 });
      await film.click(button('إضافة مصروف', pane), {
        until: modalOpen('إضافة مصروف'),
        settle: 500,
      });
      const amount = modal.locator('[name="amount"]');
      const method = modal.locator('[name="payment_method"]');
      await film.look(method, { zoom: 1.5, dx: 170 });
      await film.type(amount, '900', { ms: 150 });
      await film.shot();
      film.at('اختر شيكًا');
      const label = (await method.locator('option').allInnerTexts()).map((x) => x.trim());
      console.log('    payment methods:', label.join(' | '));
      await film.choose(
        method,
        label.find((x) => /تحويل/.test(x)),
      );
      film.wait(700);
    });
    await step('money-stock', async () => {
      await page.keyboard.press('Escape');
      await settle(500);
      const leave = page
        .locator('.modal.show')
        .getByRole('button', { name: /مغادرة|إغلاق|تجاهل|نعم/ });
      if (await page.locator('.modal.show').count()) await leave.last().click();
      await noModal();
      await film.look(null, { ms: 500 });
      await film.shot({ ms: 220 });
      await film.click(tab('الجرد'), {
        until: () => pane.locator('tbody tr').first().waitFor(),
        settle: 500,
      });
      film.at('ويُسجَّل التبرع');
      await film.click(button('إضافة تبرع عيني', pane), {
        until: modalOpen('إضافة تبرع عيني'),
        settle: 500,
      });
      const field = (name) => modal.locator(`[name="${name}"]`);
      await film.look(dialogBox, { zoom: 1.5, dy: -20 });
      await film.type(field('item_name'), 'مصاحف مجلدة', { pictures: 7 });
      await film.pick(field('item_category'), { label: 'كتب ومراجع' });
      await film.type(field('quantity'), '20', { ms: 120 });
      await film.type(field('unit_value'), '15', { ms: 120 });
      await film.click(button('حفظ', modal), { until: noModal, settle: 600 });
      await film.look();
      await film.shot();
      const added = pane
        .locator('tbody tr', { hasText: '20' })
        .filter({ hasText: 'مصاحف' })
        .first();
      await added.waitFor();
      await film.ring(added, { pad: 2, ms: 1500 });
    });
  }

  // ================================================================ e: reports, backup
  async function partE() {
    await step('reports-board', async () => {
      await film.click(side('الشؤون المالية'), {
        until: () => pane.getByLabel('الفترة').waitFor(),
        settle: 800,
      });
      const period = pane.getByLabel('الفترة');
      const total = (name) => pane.locator('.card', { hasText: name }).last();
      await film.content({ y: 110 });
      film.at('المداخيل');
      await film.ring(total('إجمالي المداخيل'), { pad: 3 });
      film.at('والمصاريف');
      await film.ring(total('إجمالي المصاريف'), { pad: 3 });
      film.at('والرصيد');
      await film.ring(total('الرصيد الصافي'), { pad: 3, ms: 700 });
      film.at('في الفترة');
      const label = (await period.locator('option[value="academicYear"]').innerText()).trim();
      await film.choose(period, label);
      await settle(700);
      await film.shot();
      film.wait(1400);
    });
    await step('reports-word', async () => {
      await film.reveal(tab('التقارير المالية'));
      await film.click(tab('التقارير المالية'), { settle: 600 });
      const word = button('تصدير التقرير المالي (Word)', pane);
      await word.waitFor();
      await film.content({ y: 90 });
      const target = path.join(USB, 'التقرير المالي.docx');
      await app.evaluate(({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      }, target);
      await film.click(word, {
        until: () => pane.locator('.alert-success').first().waitFor(),
        settle: 500,
      });
      if (!fs.existsSync(target)) throw new Error('No Word report was written');
      fs.copyFileSync(target, work('film', 'report.docx'));
      film.at('وسجل المحاسبة');
      const excel = button('تصدير سجل المحاسبة (Excel)', pane);
      await film.reveal(excel);
      await film.content({ y: (await excel.boundingBox()).y - 260 });
      await film.ring(excel, { ms: 1100 });
      const stock = button('تصدير سجل الجرد (Excel)', pane);
      await film.reveal(stock);
      await film.content({ y: (await stock.boundingBox()).y - 260 });
      await film.ring(stock, { ms: 1100 });
    });

    // On a Windows computer the folder is on a drive such as E: — the path of this machine is not
    // what a user sees.
    const shownFolder = 'E:\\Backup-Noor';
    film.before = () =>
      page.evaluate(
        ({ roots, shown }) => {
          document.querySelectorAll('.tab-pane.active input[type="text"]').forEach((i) => {
            if (roots.some((r) => i.value.startsWith(r))) i.value = shown;
          });
          document.querySelectorAll('[data-section="last-backup"] [dir="ltr"]').forEach((d) => {
            const file = d.textContent.trim().split('/').pop();
            if (d.textContent.includes('/')) d.textContent = `${shown}\\${file}`;
          });
        },
        { roots: [work('data')], shown: shownFolder },
      );
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, USB);
    await goTo('الرئيسية');
    await page.locator('.card', { hasText: 'الإيرادات الشهرية' }).last().waitFor();
    await step('backup-open', async () => {
      film.at('افتح «الإعدادات»');
      await film.click(side('الإعدادات'), {
        until: () => tab('النسخ الاحتياطي').waitFor(),
        settle: 700,
      });
      await film.click(tab('النسخ الاحتياطي'), {
        until: () => page.locator('[data-section="make-backup"]').waitFor(),
        settle: 600,
      });
    });
    const card = page.locator('[data-section="make-backup"]');
    await step('backup-now', async () => {
      const choose = button('اختيار...', card);
      await film.reveal(choose);
      await film.frame([
        card.locator('p').first(),
        choose,
        page.locator('[data-section="last-backup"]'),
      ]);
      await film.click(choose, { settle: 700 });
      await film.clearToasts();
      await film.shot();
      film.at('ثم اضغط');
      await film.click(button('نسخ احتياطي الآن', card), {
        until: () =>
          page
            .locator('.Toastify__toast', { hasText: 'تم إنشاء النسخة الاحتياطية بنجاح' })
            .waitFor({ timeout: 30000 }),
        settle: 800,
      });
      await film.clearToasts();
      await film.shot();
      await film.ring(page.locator('[data-section="last-backup"]'), { pad: 3, ms: 1800 });
    });
    await step('backup-auto', async () => {
      const toggle = card.locator('#backup-enabled-switch');
      await film.reveal(toggle);
      const width = await card.boundingBox();
      await film.frame(
        { x: width.x, y: (await toggle.boundingBox()).y - 60, width: width.width, height: 330 },
        { pad: 14 },
      );
      await film.click(toggle);
      film.at('واختر التكرار');
      await film.choose(card.locator('select[name="backup_frequency"]'), 'أسبوعيًا');
      await film.set(card.locator('input[name="backup_time"]'), '18:00');
      await film.click(button('حفظ إعدادات النسخ التلقائي', card));
      await film.toast('تم تحديث الإعدادات بنجاح');
    });
    await step('backup-restore', async () => {
      const restore = button('استرجاع من نسخة احتياطية...');
      await film.reveal(restore);
      const width = await card.boundingBox();
      await film.frame(
        { x: width.x, y: (await restore.boundingBox()).y - 220, width: width.width, height: 320 },
        { pad: 14 },
      );
      film.at('واسترجع آخر نسخة');
      await film.move(restore);
      await film.ring(restore, { ms: 2200 });
    });
  }
})().catch((e) => {
  console.error(`[${part}] ${String(e.message).slice(0, 900)}`);
  process.exit(1);
});
