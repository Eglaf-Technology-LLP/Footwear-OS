import { expect, test, type Page } from '@playwright/test';
import { makeTagCode } from '../src/domain/tagCode';

/**
 * Stock count and lot correction: a salesperson counts without seeing the system figure, a sale
 * during the count forces a recount, the owner saves the differences, then corrects a lot.
 */

const shots = 'docs/screenshots';
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click();

async function enterPin(page: Page, pin: string) {
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}

test('count the shelf, recount a sold size, correct a lot', async ({ page }) => {
  await page.goto('/#/stock');
  await enterPin(page, '3333');
  await page.getByRole('button', { name: 'Count stock' }).click();

  // Velvet mojdi: 4 pairs in each size. Size 8 (variant 1003): two scanned from lot 1, one from lot 4.
  const search = page.getByPlaceholder('Scan a tag, or find a design');
  for (const lot of [1, 1, 4]) {
    await search.fill(makeTagCode(1003, lot));
    await search.press('Enter');
  }
  const mojdi = page.getByRole('region', { name: 'Velvet wedding mojdi' });
  await expect(mojdi.getByLabel('Counted size 8 Maroon')).toHaveValue('3');
  await mojdi.getByLabel('Counted size 7 Maroon').fill('4');
  await mojdi.getByLabel('Counted size 9 Maroon').fill('5');
  await expect(page.getByText('3 sizes, 12 pairs counted')).toBeVisible();
  await page.screenshot({ path: `${shots}/11-count.png` });

  // A salesperson cannot see or save the differences
  await page.getByRole('button', { name: 'Review differences' }).click();
  await expect(page.getByText(/Ask the owner or a manager/)).toBeVisible();

  // Size 7 is sold while the count is open
  await nav(page, 'Shift & cash');
  await page.getByLabel('Number of ₹500 notes').fill('2');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await nav(page, 'Counter');
  await page.getByRole('button', { name: /Velvet wedding mojdi/ }).click();
  await page.getByRole('button', { name: /^7/ }).click();
  await page.getByRole('button', { name: /Save bill/ }).click();
  await page.getByRole('button', { name: 'New bill' }).click();

  await nav(page, 'Stock');
  await page.getByRole('button', { name: 'Priya' }).click();
  await enterPin(page, '1111');
  await page.getByRole('button', { name: 'Count stock' }).click();
  await page.getByRole('button', { name: 'Review differences' }).click();
  const save = page.getByRole('button', { name: 'Save count and correct stock' });
  await expect(page.getByText('Sold or changed after counting')).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Count again' }).click();
  await page.getByRole('button', { name: 'Back to counting' }).click();
  await mojdi.getByLabel('Counted size 7 Maroon').fill('3');
  await page.getByRole('button', { name: 'Review differences' }).click();

  await expect(page.getByRole('region', { name: 'Not counted' })).toContainText('2 size(s)'); // 6 and 10
  await page.getByLabel(/Reason for Velvet wedding mojdi, .* size 8/).selectOption('damaged');
  await page.screenshot({ path: `${shots}/12-count-review.png` });
  await expect(page.getByText('Missing at cost').locator('..')).toContainText('₹1,950'); // not cancelled by the extra pair
  await save.click();
  await expect(page.getByText('Count saved. The system now matches the shelf.')).toBeVisible();
  const past = page.getByRole('region', { name: 'Past counts' });
  await past.getByText(/3 sizes, 2 different/).click();
  await expect(past.getByText(/size 8 Maroon: 4 → 3 \(Damaged\)/)).toBeVisible();

  // Scanned lots were trusted: lot 1 keeps 2 pairs of size 8, lot 4 has 1
  await nav(page, 'Tags');
  await page.getByPlaceholder('Filter by design, size or colour').fill('WM-101 8');
  const inStock = (lot: string) => page.getByRole('row').filter({ hasText: lot }).getByRole('cell').nth(4);
  await expect(inStock('L1')).toHaveText('2');
  await expect(inStock('L4')).toHaveText('1');

  // The owner corrects lot 4
  await nav(page, 'Stock in');
  await page.getByRole('button', { name: 'Correct lot 4' }).click();
  const dialog = page.getByRole('dialog', { name: 'Correct lot 4' });
  await dialog.getByLabel('MRP').fill('3400');
  await dialog.getByLabel('Pairs received of size 6').fill('6');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(dialog.getByText('Give a reason for the correction')).toBeVisible();
  await dialog.getByLabel('Reason for the correction').fill('Typed the old MRP');
  await page.screenshot({ path: `${shots}/13-correct-lot.png` });
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByText(/tags on its pairs are wrong/)).toBeVisible();
  await page.getByRole('button', { name: 'Correct lot 4' }).click();
  await expect(dialog.getByText(/Size 6 Maroon: pairs 2 → 6, MRP ₹3,200\.00 → ₹3,400\.00/)).toBeVisible();
  await page.keyboard.press('Escape');

  // A manager may count, but not correct a lot
  await page.getByRole('button', { name: 'Rakesh' }).click();
  await enterPin(page, '2222');
  await expect(page.getByRole('heading', { name: 'Lots received' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Correct lot 4' })).toHaveCount(0);
});
