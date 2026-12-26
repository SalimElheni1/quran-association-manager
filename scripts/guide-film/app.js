// Opens the real, built app for the seed and for the filming.
const crypto = require('crypto');
const { _electron: electron } = require('@playwright/test');
const { REPO } = require('./paths');

const ADMIN = {
  username: 'admin',
  password: 'Noor#Branch-2026',
  key: 'noor-demo-key-2026',
  firstName: 'ناجي',
  lastName: 'العامري',
};

/** Starts the app on a data folder, with its clock at `now`. */
async function open(dir, now, { args = [], scale } = {}) {
  const env = {
    ...process.env,
    QBM_E2E: '1',
    QBM_E2E_USER_DATA: dir,
    QBM_E2E_NOW: now,
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    LC_ALL: 'fr_FR.UTF-8', // the few dates the app writes in the computer's own way
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    cwd: REPO,
    args: [
      '.',
      '--password-store=basic',
      '--lang=fr', // dates as they show on a Tunisian Windows: day/month/year
      ...(scale ? [`--force-device-scale-factor=${scale}`] : []),
      ...args,
    ],
    env,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.clock.setFixedTime(new Date(now));
  return { app, page };
}

async function setDate(app, page, iso) {
  await app.evaluate((_, when) => global.__qbmE2ESetNow(when), iso);
  await page.clock.setFixedTime(new Date(iso));
}

async function setupAdmin(page, admin = ADMIN) {
  await page.locator('#setup-username').fill(admin.username, { timeout: 20000 });
  await page.locator('input[name="setup-password"]').fill(admin.password);
  await page.locator('input[name="setup-confirm-password"]').fill(admin.password);
  await page.locator('input[name="setup-transfer-key"]').fill(admin.key);
  await page.locator('input[name="setup-confirm-transfer-key"]').fill(admin.key);
  await page.getByRole('button', { name: 'إنشاء مدير النظام' }).click();
}

async function login(page, user = ADMIN) {
  await page.getByRole('heading', { name: 'تسجيل الدخول' }).waitFor({ timeout: 25000 });
  await page.locator('#username').fill(user.username);
  await page.locator('input[name="password"]').fill(user.password);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await page.locator('.topbar').waitFor({ timeout: 20000 });
}

async function stopTour(page) {
  const stop = page.getByRole('button', { name: 'إيقاف العرض' });
  try {
    await stop.waitFor({ state: 'visible', timeout: 3000 });
  } catch {
    return;
  }
  await stop.click();
  await page.locator('.onboarding-guide').waitFor({ state: 'hidden' });
}

/** Calls the app's own API, as its pages do. */
const api = (page, fn, ...args) =>
  page.evaluate(([f, a]) => window.electronAPI[f](...a), [fn, args]);

/** Runs one statement in the app's own open database (dates that SQLite writes by itself). */
const sql = (app, statement) =>
  app.evaluate(
    async (_, [file, text]) => {
      const db = process.mainModule.require(file);
      await db.dbExec(db.getDb(), text);
    },
    [`${REPO}/src/db/db.js`, statement],
  );

module.exports = { ADMIN, open, setDate, setupAdmin, login, stopTour, api, sql };
