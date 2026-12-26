import { expect, test, type Page } from '@playwright/test';

async function enterPin(page: Page, pin: string) {
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}

test('an online order goes from the catalog to a bill', async ({ context }) => {
  const shop = await context.newPage();
  await shop.goto('/#/online');
  await enterPin(shop, '1111');
  await expect(shop.getByText(/works only in this browser/)).toBeVisible();
  await shop.getByRole('tab', { name: 'Catalog and link' }).click();
  await shop.getByRole('button', { name: 'Show all designs' }).click();
  await shop.getByRole('checkbox', { name: /Offer delivery/ }).check();
  await shop.getByRole('button', { name: 'Save settings' }).click();
  await expect(shop.getByText('Settings saved')).toBeVisible();

  // The customer, on a phone, with no PIN
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 800 });
  await phone.goto('/#/catalog');
  await phone.getByRole('button', { name: 'Mojdi', exact: true }).click();
  await phone.getByLabel('My size').selectOption('6');
  await expect(phone.getByText('Zari groom mojdi')).toHaveCount(0);
  await phone.getByRole('button', { name: /Velvet wedding mojdi/ }).click();
  await phone.getByRole('button', { name: 'Size 8' }).click();
  await expect(phone.getByText('Available at Main Bazaar Store')).toBeVisible();
  await phone.getByRole('button', { name: 'Add to bag' }).click();
  await phone.getByRole('button', { name: 'See bag, 1 pair' }).click();
  await phone.getByRole('button', { name: 'Place order' }).click();
  await expect(phone.getByRole('alert')).toHaveText('Enter your name');
  await phone.getByLabel('Your name').fill('Neha Shah');
  await phone.getByLabel(/^Mobile/).fill('9822200001');
  await phone.getByRole('button', { name: 'Place order' }).click();
  const status = phone.getByRole('region', { name: 'Order status' });
  await expect(status).toContainText('We have your order');
  await expect(status).toContainText('₹3,200');
  const no = (await status.locator('b').first().textContent())!;
  await phone.getByLabel('Mobile used for the order').fill('9822200002');
  await phone.getByRole('button', { name: 'Show my order' }).click();
  await expect(phone.getByRole('alert')).toHaveText('No order with this number and mobile');
  await expect(status).toHaveCount(0);
  await phone.getByLabel('Mobile used for the order').fill('9822200001');
  await phone.getByRole('button', { name: 'Show my order' }).click();
  await expect(status).toBeVisible();

  // The shop accepts, and the counter no longer offers that pair
  await shop.bringToFront();
  await shop.getByRole('tab', { name: 'Open (1)' }).click();
  const order = shop.getByRole('region', { name: `Order ${no}` });
  await expect(order).toContainText('Neha Shah · 9822200001');
  await order.getByRole('button', { name: 'Accept' }).click();
  await expect(order).toContainText('Pairs kept aside');
  await expect(status).toContainText('kept aside for you');

  // Cash needs an open shift
  await order.getByRole('button', { name: 'Make the bill' }).click();
  await shop.getByRole('button', { name: 'Save bill' }).click();
  await expect(shop.getByText(/Open the shift first/)).toBeVisible();
  await shop.getByLabel('Paid by').selectOption('upi');
  await shop.getByRole('button', { name: 'Save bill' }).click();
  await expect(shop.getByText(/Bill S1C1\/\d{4}\/000001 saved/)).toBeVisible();
  await expect(status).toContainText('Done. Thank you!');
  await shop.getByRole('tab', { name: 'Finished' }).click();
  await expect(order).toContainText('S1C1/');
});
