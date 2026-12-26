import { expect, test, type Page } from '@playwright/test';

/** A minimum makes a suggestion, the list is shared, and ordered pairs are not suggested twice. */

async function person(page: Page, pin: string, current?: string) {
  if (current) await page.getByRole('button', { name: current, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}

test('plan buying from a minimum', async ({ page }) => {
  await page.goto('/#/reorder');
  await person(page, '2222');
  const sandal = page.getByRole('region', { name: 'Daily wear sandal' });
  await sandal.getByLabel('Minimum for every size of Daily wear sandal').fill('6');
  await expect(sandal.getByLabel('Buy size 8')).toHaveValue('2');
  await expect(sandal.getByText('No sale in 90 days. Minimum 6. Keep 6. In stock 4. Buy 6 − 4 = 2.').first()).toBeVisible();
  await sandal.getByLabel('Buy size 6').fill('0');
  const days = page.getByLabel('Keep stock for how many days');
  await days.fill('0');
  await days.blur();
  await expect(page.getByText('Days must be 1 to 365')).toBeVisible();
  await expect(days).toHaveValue('30');
  await page.getByLabel('Show only what to buy').check();

  await page.getByRole('tab', { name: 'Purchase list (8)' }).click();
  const vendor = page.getByRole('region', { name: 'City Distributors' });
  await expect(vendor).toContainText('7×2, 8×2, 9×2, 10×2 = 8');
  await expect(vendor.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /wa\.me\/\?text=Order%20from/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^purchase-list-.*\.csv$/);
  await vendor.getByRole('button', { name: 'Mark as ordered' }).click();
  await expect(page.getByText('8 of 8 pairs to come')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Purchase list (0)' })).toBeVisible();
  await expect(page.getByText(/You typed 0, so these are left out: Daily wear sandal Black size 6/)).toBeVisible();
  await page.getByRole('button', { name: 'Put them back' }).click();
  await expect(page.getByRole('tab', { name: 'Purchase list (2)' })).toBeVisible();

  await page.getByRole('tab', { name: 'Broken sizes' }).click();
  await expect(page.getByText('No broken sizes here.')).toBeVisible();
  await page.getByRole('tab', { name: 'Old stock' }).click();
  await expect(page.getByText('Pairs, 180 days and over')).toBeVisible();
  await expect(page.getByText(/Money stuck/)).toHaveCount(0);
  await person(page, '1111', 'Imran');
  await page.getByRole('tab', { name: 'Old stock' }).click();
  await expect(page.getByText('Money stuck, 90 to 179 days')).toBeVisible();
});
