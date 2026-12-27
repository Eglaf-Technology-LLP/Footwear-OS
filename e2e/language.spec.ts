import { expect, test, type Page } from '@playwright/test';

/** One device in Hindi, then in Gujarati: the screens change, what is saved and printed does not. */
const pick = (page: Page, id: string) => page.locator('select[lang], select').filter({ has: page.locator('option[value="gu"]') }).first().selectOption(id);
const saved = (page: Page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k !== 'fos-lang').map(([, v]) => v).join('\n'));

test('a sale and a return in Hindi', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#/shift');
  await pick(page, 'hi');
  await expect(page.getByRole('heading', { name: 'काउंटर पर कौन है?' })).toBeVisible();
  await page.keyboard.type('1111');
  await page.getByLabel('₹500 के कितने नोट').first().fill('4');
  await page.getByRole('button', { name: 'शिफ़्ट खोलें', exact: true }).click();
  await expect(page.getByText(/शिफ़्ट खुली/).first()).toBeVisible();

  await page.goto('/#/counter');
  await page.getByRole('button', { name: /Kolhapuri chappal/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^8/ }).click();
  await page.getByPlaceholder('ग्राहक का मोबाइल (WhatsApp बिल के लिए)').fill('9811100002');
  await page.getByRole('button', { name: /बिल सेव करें/ }).click();
  const paper = page.getByRole('dialog');
  await expect(paper.getByText(/Paid: Cash/).first()).toBeVisible(); // the customer's bill
  await page.screenshot({ path: 'docs/screenshots/65-hindi-bill.png' });
  await page.getByRole('button', { name: 'नया बिल' }).click();

  await page.goto('/#/bills');
  await page.getByRole('button', { name: 'वापसी', exact: true }).first().click();
  await page.getByLabel(/Kolhapuri chappal/).first().selectOption('1');
  await page.getByRole('button', { name: 'वापस लें', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('CREDIT NOTE').first()).toBeVisible();

  expect(await saved(page)).not.toMatch(/[\u0900-\u097f\u0a80-\u0aff]/);
  expect(errors).toEqual([]);
});

test('Gujarati on a phone, kept for the next opening, and back to English', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/counter');
  await pick(page, 'gu');
  await expect(page.getByRole('heading', { name: 'કાઉન્ટર પર કોણ છે?' })).toBeVisible();
  await page.keyboard.type('3333');
  await expect(page.getByRole('heading', { name: 'કાઉન્ટર પર કોણ છે?' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'કાઉન્ટર પર કોણ છે?' })).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('lang', 'gu');
  for (const route of ['counter', 'shift', 'returns', 'missed', 'repairs', 'bills', 'stock']) {
    await page.goto(`/#/${route}`);
    await expect(page.locator('main')).toContainText(/[\u0a80-\u0aff]/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route).toBeLessThanOrEqual(0);
  }
  await page.goto('/#/counter');
  await page.screenshot({ path: 'docs/screenshots/66-gujarati-phone.png' });
  await pick(page, 'en');
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Counter', exact: true })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/[\u0a80-\u0aff]/);
});
