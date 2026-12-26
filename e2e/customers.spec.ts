import { expect, test, type Page } from '@playwright/test';

async function enterPin(page: Page, pin: string) {
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}

test('sizes are remembered, messages go only to people who said yes, and a person can be deleted', async ({ page, context }) => {
  await context.route('https://wa.me/**', (route) => route.fulfill({ body: 'WhatsApp' }));
  await page.goto('/#/customers');
  await enterPin(page, '3333');

  // A salesperson finds one customer and cannot list or export
  const search = page.getByLabel('Mobile or name');
  await search.fill('98111');
  await expect(page.getByText('Type the full mobile number')).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await search.fill('9811100002');
  const amit = page.getByRole('region', { name: 'Customer Amit Joshi' });
  await expect(amit).toContainText('Amit: size 9');
  await expect(amit.getByRole('button', { name: /Give them their data/ })).toHaveCount(0);
  await amit.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByRole('dialog').getByLabel(/^Mobile/)).toBeDisabled();
  await page.getByRole('button', { name: 'Add a family member' }).click();
  await page.getByLabel('Family member 2').fill('Papa');
  await page.getByLabel('Size of member 2').fill('10');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await expect(amit).toContainText('Papa: size 10');
  await amit.getByRole('button', { name: 'Customer said yes' }).click();
  await expect(amit).toContainText(/Said yes to messages on .* written by Priya/);

  // The owner messages people who wear 10
  await page.getByRole('button', { name: 'Priya', exact: true }).click();
  await enterPin(page, '1111');
  await page.getByRole('tab', { name: 'WhatsApp messages' }).click();
  await page.getByLabel('Wears size').fill('10');
  await page.getByLabel(/^Campaign name/).fill('New mojdi');
  await page.getByLabel(/^Message/).fill('Namaste {name}, new mojdi are here');
  await page.getByRole('button', { name: 'Start for 1 customer(s)' }).click();
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'WhatsApp Amit Joshi' }).click();
  await popup;
  await page.bringToFront();
  await expect(page.getByText(/^Opened /)).toBeVisible();
  await expect(page.getByRole('button', { name: 'WhatsApp Amit Joshi' })).toHaveCount(0);

  // Deletion on request
  await page.getByRole('tab', { name: 'Find a customer' }).click();
  await page.getByRole('button', { name: 'Amit Joshi' }).click();
  await amit.getByRole('button', { name: 'Delete on request' }).click();
  await page.getByRole('button', { name: 'Delete customer' }).click();
  await expect(page.getByText(/Customer deleted/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Amit Joshi' })).toHaveCount(0);
});
