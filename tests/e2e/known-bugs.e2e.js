// Bugs found by the release 1.5.0 review (docs/dev/review-2026-12-release-1.5.0.md), not fixed
// yet, that only show in the running app. Each test describes the right behaviour and starts
// with `test.fail()`: Playwright reports it as failed once the bug is fixed. Then remove that
// line and move the test to the file of its screen.
const { test, expect, navigate, modal, setAppDate } = require('./fixtures');

test('finding 11: a receipt is printed from the top of the page, whole', async ({
  authedPage: page,
}) => {
  test.fail();
  await navigate(page, 'الشؤون المالية');
  await page.getByRole('tab', { name: 'المداخيل', exact: true }).click();
  await page.locator('.tab-pane.active').getByRole('button', { name: 'إضافة مدخول' }).click();
  const form = modal(page);
  await form.locator('input[name="voucher_number"]').fill('V-1');
  await form.locator('select[name="receipt_type"]').selectOption('تبرع');
  await form.locator('input[name="amount"]').fill('125.500');
  await form.locator('input[name="related_person_name"]').fill('متبرع كريم');
  await form.locator('textarea[name="description"]').fill('تبرع لفائدة الفرع');
  await form.getByRole('button', { name: 'حفظ' }).click();
  await expect(modal(page).locator('.modal-title')).toHaveText('وصل استلام');

  // The page as it is printed: an A4 sheet, 210 × 297 mm at 96 dpi.
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: 794, height: 1123 });
  const receipt = await page.locator('.voucher-print').boundingBox();

  expect(receipt.y).toBeLessThan(60);
  expect(receipt.y + receipt.height).toBeLessThanOrEqual(1123);
});

test('finding 27: when the session has ended, the next page is the login page', async ({
  authedPage: page,
  electronApp,
}) => {
  test.fail();
  // Sessions last eight hours.
  const later = new Date(Date.now() + 9 * 60 * 60 * 1000);
  await setAppDate(electronApp, page, later.toISOString());
  await navigate(page, 'شؤون الطلاب');

  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
});
