import { expect, test, type Page } from '@playwright/test';

/**
 * Stock entry, end to end: a salesperson is refused; the owner adds a karigar and a new design with
 * a photo, receives a lot, prints its tags, and the new pair is scanned at the counter.
 */

const shots = 'docs/screenshots';
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click();

async function enterPin(page: Page, pin: string) {
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
}

test('stock in: new design to a scanned pair', async ({ page }) => {
  await page.goto('/#/stock-in');
  await enterPin(page, '3333');
  await expect(page.getByText('Only the owner or a manager can enter stock')).toBeVisible();
  await page.getByRole('button', { name: 'Priya' }).click();
  await enterPin(page, '1111');
  await expect(page.getByRole('heading', { name: 'Stock in' })).toBeVisible();

  // Nothing typed: refused with reasons
  await page.getByRole('button', { name: 'Save to stock' }).click();
  await expect(page.getByText(/Choose the vendor or karigar\. Add at least one design/)).toBeVisible();

  await page.getByRole('button', { name: 'New vendor or karigar' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Karigar Yusuf');
  await page.getByRole('button', { name: 'Save vendor' }).click();
  await expect(page.getByLabel('Vendor or karigar', { exact: true })).toHaveValue(/.+/);
  await page.getByLabel('Freight').fill('120');

  await page.getByRole('button', { name: 'New design' }).click();
  const dialog = page.getByRole('dialog', { name: 'New design' });
  await dialog.getByLabel('Name').fill('Peacock bridal juti');
  await dialog.getByLabel('Category').selectOption('juti');
  await expect(dialog.getByLabel('Design number')).toHaveValue('JT-302');
  await dialog.getByLabel('Colour', { exact: false }).first().fill('Neela');
  await dialog.getByLabel('Photo', { exact: true }).setInputFiles(`${shots}/07-tags.png`);
  await expect(dialog.getByRole('button', { name: 'Remove photo' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save design' }).click();

  const card = page.getByRole('region', { name: 'Peacock bridal juti' });
  await card.getByLabel('Pairs of size 5').fill('2');
  await card.getByLabel('Pairs of size 6').fill('4');
  await card.getByLabel('Cost per pair').fill('900');
  await card.getByLabel('Selling price').fill('1800');
  await card.getByLabel('MRP').fill('1800');
  await card.getByLabel('Floor price').fill('1900');
  await page.getByRole('button', { name: 'Save to stock' }).click();
  await expect(card.getByText('The floor price is above the selling price')).toBeVisible();
  await card.getByLabel('Floor price').fill('1400');
  await expect(card.getByText(/Landed cost ₹920\.00/)).toBeVisible(); // ₹900 + ₹120 / 6

  // The typed purchase survives leaving the page
  await nav(page, 'Stock');
  await nav(page, 'Stock in');
  await expect(card.getByLabel('Pairs of size 6')).toHaveValue('4');
  await expect(page.getByText('Correct the marked fields first')).toHaveCount(0);
  await page.screenshot({ path: `${shots}/10-stock-in.png` });
  await page.getByRole('button', { name: 'Save to stock' }).click();
  await expect(page.getByText(/Lot 10 saved: 6 pairs/)).toBeVisible();

  // Tags open on this lot, one per pair
  await page.getByRole('button', { name: 'Print 6 tags' }).click();
  await expect(page.getByText('Showing lot 10 only')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print 6 tags' })).toBeVisible();
  const code = (await page.getByRole('button', { name: /^\d{12}$/ }).first().textContent())!.trim();

  // The new pair is found by its Hindi colour, shows its photo, and scans
  await nav(page, 'Counter');
  const search = page.getByPlaceholder(/Search "mojdi kaali 8"/);
  await search.fill('jutti neela');
  const tile = page.getByRole('button', { name: /Peacock bridal juti/ });
  await expect(tile).toContainText('6 pairs');
  await expect(tile.locator('img')).toBeVisible();
  await search.fill(code);
  await search.press('Enter');
  await expect(page.getByText(/Lot 10 · scanned/)).toBeVisible();
});

test('data saved before stock entry existed keeps working', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111'); // the first change writes the data to storage
  await expect(page.getByText('Rakesh is at the counter')).toBeVisible();
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('fos-data-v1') ?? 'null') ?? null;
    if (!saved) throw new Error('nothing saved');
    delete saved.state.purchases;
    delete saved.state.vendors;
    saved.state.settings.businessName = 'Old Shop';
    saved.version = 1;
    localStorage.setItem('fos-data-v1', JSON.stringify(saved));
  });
  await page.goto('/#/stock-in');
  await page.reload();
  await expect(page.getByText('Old Shop')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Lots received' }).getByText('L9')).toBeVisible();
});
