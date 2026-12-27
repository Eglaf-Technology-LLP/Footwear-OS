import { expect, test } from '@playwright/test';

test('a PIN typed faster than the screen is drawn loses no digit', async ({ page }) => {
  await page.goto('/#/counter');
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  const pin = await page.evaluate(() => {
    const m = /\b(\d{4})\b/.exec(document.body.innerText.split('Demo PINs')[1] ?? '');
    // All four keys in one go: nothing is drawn in between
    for (const key of m![1]!) window.dispatchEvent(new KeyboardEvent('keydown', { key }));
    return m![1]!;
  });
  expect(pin).toMatch(/^\d{4}$/);
  await expect(page.getByText(/is at the counter$/)).toBeVisible();
});
