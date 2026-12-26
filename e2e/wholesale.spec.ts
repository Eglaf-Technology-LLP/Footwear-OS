import { expect, test, type Page } from '@playwright/test';

/** Price list, an order in sets, a part dispatch on udhaar to another state, and the papers. */

async function enterPin(page: Page, pin: string) {
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}

test('take an order in sets and send part of it', async ({ page }) => {
  await page.goto('/#/wholesale');
  await enterPin(page, '2222');
  await page.getByRole('tab', { name: 'Price lists' }).click();
  await expect(page.getByText('Highest cost')).toHaveCount(0); // a manager does not see cost
  const rate = page.getByLabel('List A rate of WM-101');
  await rate.fill('1000');
  await rate.press('Enter');
  await expect(page.getByText(/this rate is below cost\. Only the owner/)).toBeVisible();
  await expect(rate).toHaveValue('');
  await rate.fill('2400');
  await rate.press('Enter');
  await expect(page.getByText('List A of WM-101 saved')).toBeVisible();

  await page.getByRole('tab', { name: 'New order' }).click();
  await page.getByLabel('Retailer', { exact: true }).selectOption({ label: 'Royal Shoe House · 9811100003' });
  await page.getByLabel('Commission %').fill('2');
  await page.getByLabel('Add a design').fill('velvet');
  await page.getByLabel('Add a design').press('Enter');
  await expect(page.getByLabel('Rate per pair, no GST')).toHaveValue('2400');
  await page.getByLabel('Sets', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Fill sets' }).click();
  await expect(page.getByText(/25 pairs · ₹60,000\.00/)).toBeVisible();
  await page.getByRole('button', { name: 'Save order' }).click();

  // Only 4 pairs a size are in the shop
  await page.getByLabel('Carton 1 size 8').fill('5');
  await expect(page.getByRole('alert')).toContainText('only 4 here, not 5');
  await expect(page.getByRole('button', { name: 'Send and make invoice' })).toHaveCount(0);
  await page.getByLabel('Carton 1 size 8').fill('4');
  await page.getByRole('button', { name: 'Add carton' }).click();
  await page.getByRole('button', { name: 'Put all we have in carton 2' }).click();
  await expect(page.getByRole('button', { name: 'Carton 2 (16)' })).toBeVisible();
  await expect(page.getByText('₹50,400.00').first()).toBeVisible(); // 20 × 2,400 + 5%
  await expect(page.getByText(/make the e-way bill/)).toBeVisible();
  await page.getByLabel('Transporter', { exact: true }).selectOption({ label: 'City Roadways · 9811100006' });
  await page.getByLabel('LR number').fill('LR-778');
  await page.getByLabel('Cash received now').fill('400');
  await page.getByRole('button', { name: 'Send and make invoice' }).click();
  await expect(page.getByText(/Open the shift first/)).toBeVisible();
  await page.getByLabel('Cash received now').fill('');
  await page.getByRole('button', { name: 'Send and make invoice' }).click();
  await expect(page.getByText('Part sent')).toBeVisible();

  await page.getByRole('button', { name: 'Invoice', exact: true }).click();
  const paper = page.getByRole('dialog');
  await expect(paper).toContainText('CGST 2.5% + SGST 2.5%');
  await expect(paper).toContainText('6×4, 7×4, 8×4, 9×4, 10×4');
  await paper.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Packing list' }).click();
  await expect(paper).toContainText('2 of 2');
  await paper.getByRole('button', { name: 'Close' }).click();

  await page.getByLabel('Reason', { exact: true }).fill('Retailer took other stock');
  await page.getByRole('button', { name: 'Close the rest' }).click();
  await expect(page.getByText('Closed, rest not sent')).toBeVisible();
  await page.getByRole('button', { name: 'Wholesale', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Sent' }).click();
  await expect(page.getByRole('row', { name: /Royal Shoe House/ })).toContainText('₹960.00'); // 2% of 48,000
  await expect(page.getByText('E-way bill missing')).toBeVisible();
});
