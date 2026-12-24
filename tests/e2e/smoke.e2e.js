const {
  test,
  expect,
  setupSuperadmin,
  login,
  dismissOnboarding,
  logout,
  navigate,
  setAppDate,
} = require('./fixtures');

test.describe('smoke', () => {
  test('first run: create superadmin, log in, reach the dashboard', async ({ page }) => {
    await setupSuperadmin(page);
    await login(page);
    await dismissOnboarding(page);

    await expect(page.locator('.topbar')).toBeVisible();
    await expect(page.locator('main.content-area')).toBeVisible();
    await expect(page.locator('.onboarding-guide')).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe('#/');
  });

  test('authedPage fixture: logout returns to the login form', async ({ authedPage }) => {
    await logout(authedPage);
    await expect(authedPage.locator('#username')).toBeVisible();
  });

  test('logout in the first-run session shows the login form, not setup again', async ({
    page,
  }) => {
    await setupSuperadmin(page);
    await login(page);
    await dismissOnboarding(page);
    await page.locator('button.logout-btn').click();
    await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'إنشاء مدير النظام' })).toHaveCount(0);
  });

  test('once the session has ended, the next page is the login page', async ({
    authedPage: page,
    electronApp,
  }) => {
    // Sessions last eight hours.
    const later = new Date(Date.now() + 9 * 60 * 60 * 1000);
    await setAppDate(electronApp, page, later.toISOString());
    await navigate(page, 'شؤون الطلاب');

    await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  });
});
