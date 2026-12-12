const fs = require('fs');
const path = require('path');
const {
  test,
  expect,
  launchApp,
  setupSuperadmin,
  login,
  logout,
  dismissOnboarding,
} = require('./fixtures');
const { version } = require('../../package.json');

const TITLE = `ما الجديد في الإصدار ${version}`;

async function open(app) {
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return page;
}

test.describe('«ما الجديد» after an update', () => {
  // Manages its own launches: the notes depend on what the previous launch left behind.
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructured fixtures arg
  test('shows the new version’s notes once, before login, on the first launch after the update', async ({}) => {
    const { app, userDataDir } = await launchApp();
    const apps = [app];
    try {
      // A new installation: no notes.
      const page = await open(app);
      await setupSuperadmin(page);
      await login(page);
      await dismissOnboarding(page);
      await expect(page.locator('.topbar')).toBeVisible();
      await page.waitForTimeout(500);
      await expect(page.getByText(TITLE)).toHaveCount(0);
      await app.close();

      // The settings file as the previous version left it.
      const configPath = path.join(userDataDir, 'config.json');
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      config.whats_new_last_seen_version = '1.4.2';
      fs.writeFileSync(configPath, JSON.stringify(config));

      // First launch of the new version: the notes show on the login screen, before anyone logs in.
      const { app: updated } = await launchApp({ userDataDir });
      apps.push(updated);
      const page2 = await open(updated);
      const dialog = page2.getByRole('dialog', { name: TITLE });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'حسنًا' }).click();
      await expect(dialog).toBeHidden();
      await login(page2);

      // Not again: neither at the next login nor at the next launch.
      await logout(page2);
      await login(page2);
      await expect(page2.locator('.topbar')).toBeVisible();
      await page2.waitForTimeout(500);
      await expect(page2.getByText(TITLE)).toHaveCount(0);
      await updated.close();

      const { app: again } = await launchApp({ userDataDir });
      apps.push(again);
      const page3 = await open(again);
      await login(page3);
      await expect(page3.locator('.topbar')).toBeVisible();
      await page3.waitForTimeout(500);
      await expect(page3.getByText(TITLE)).toHaveCount(0);
    } finally {
      for (const a of apps) await a.close().catch(() => {});
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
