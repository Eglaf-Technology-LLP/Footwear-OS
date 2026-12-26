import { expect, test, type Page } from '@playwright/test';
import { makeTagCode } from '../src/domain/tagCode';

/** A salesperson asks, the manager sends, the owner receives short and writes the lost pair off. */

async function person(page: Page, pin: string, current?: string) {
  if (current) await page.getByRole('button', { name: current, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}

test('send pairs to the godown, one goes missing', async ({ page }) => {
  await page.goto('/#/transfers');
  await person(page, '3333');
  await page.getByRole('tab', { name: 'Find a size' }).click();
  await page.getByLabel('Find a size', { exact: true }).fill('velvet');
  await page.getByRole('button', { name: /Velvet wedding mojdi/ }).click();
  await page.getByRole('row', { name: /Main Bazaar Store/ }).getByRole('button', { name: 'Move from here' }).click();
  await page.getByLabel('To', { exact: true }).selectOption('loc-godown');
  await page.getByLabel('Pairs needed size 8').fill('3');
  await page.getByRole('button', { name: 'Save transfer' }).click();

  // The salesperson scans one pair; a size nobody asked for is refused; only a manager can send.
  const scan = page.getByLabel('Scan a tag');
  await scan.fill(makeTagCode(1002, 1));
  await scan.press('Enter');
  await expect(page.getByText('Size 7: not asked, or already enough')).toBeVisible();
  await scan.fill(makeTagCode(1003, 4));
  await scan.press('Enter');
  await expect(page.getByLabel('Pairs to send size 8')).toHaveValue('1');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);

  await person(page, '2222', 'Priya');
  await page.getByRole('button', { name: 'Open TR-1' }).click();
  await expect(page.getByLabel('Pairs to send size 8')).toHaveValue('1'); // the scan was kept
  await page.getByRole('button', { name: 'Fill all' }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Only Godown or the owner can do this step.')).toBeVisible();

  await person(page, '1111', 'Imran');
  await expect(page.getByText('Pairs on the way', { exact: true }).locator('..')).toContainText('3');
  await page.getByRole('button', { name: 'Open TR-1' }).click();
  await page.getByLabel('Pairs received size 8').fill('2');
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByText('1 pair short. Choose the reason.')).toBeVisible();
  await page.getByLabel('1 pair short. Why?').selectOption('missing');
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByText('Short, to settle')).toBeVisible();
  await page.getByLabel('Reason for the loss').fill('Carton was torn');
  await page.getByRole('button', { name: 'Write off' }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await expect(page.getByText(/wrote off 1 pair: Carton was torn/)).toBeVisible();
  await page.getByRole('button', { name: 'Delivery challan' }).click();
  await expect(page.getByRole('dialog')).toContainText('8×3');
});
