import { expect, test, type Page } from '@playwright/test';

/** Stock work on the live app: count, correct a lot, transfer, reorder, offers, and what a counter may do of it. */

test.use({ storageState: { cookies: [], origins: [] } });

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('stock@example.com');
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
}

test('live: count, correct, transfer, reorder and offers', async ({ page, browser }) => {
  page.on('dialog', (d) => void d.accept());
  const dialog = page.getByRole('dialog');
  await login(page);
  await page.getByLabel('Shop name').fill('Mojdi House');
  await page.getByLabel('State').selectOption({ label: 'Maharashtra' });
  await page.getByLabel('GST registration').selectOption('none');
  await page.getByLabel('Your name').fill('Asha');
  await page.getByRole('button', { name: 'Start the shop' }).click();
  await expect(page.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();

  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Add a person' }).click();
  await dialog.getByLabel('Name').fill('Priya');
  await dialog.getByLabel('4-digit PIN').fill('3333');
  await dialog.getByRole('button', { name: 'Save person' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByLabel('New place').fill('Godown');
  await page.getByLabel('Kind of place').selectOption('godown');
  await page.getByRole('button', { name: 'Add place' }).click();
  await expect(page.getByText('Godown (godown)')).toBeVisible();

  await page.goto('/#/stock-in');
  await page.getByRole('button', { name: 'New vendor or karigar' }).click();
  await dialog.getByLabel('Name').fill('Jaipur Mojdi');
  await dialog.getByRole('button', { name: 'Save vendor' }).click();
  await page.getByRole('button', { name: 'New design' }).click();
  await dialog.getByLabel('Name').fill('Velvet mojdi');
  await dialog.getByLabel('Colour', { exact: false }).first().fill('Maroon');
  await dialog.getByRole('button', { name: 'Save design' }).click();
  const card = page.getByRole('region', { name: 'Velvet mojdi' });
  await card.getByLabel('Pairs of size 8').fill('5');
  await card.getByLabel('Cost per pair').fill('600');
  await card.getByLabel('Selling price').fill('1000');
  await card.getByLabel('MRP').fill('1200');
  await card.getByLabel('Floor price').fill('800');
  await page.getByRole('button', { name: 'Save to stock' }).click();
  await expect(page.getByText(/Lot 1 saved: 5 pairs/)).toBeVisible();

  // Correct the lot: 6 pairs came, at another MRP
  await page.getByRole('button', { name: 'Correct lot 1' }).click();
  await dialog.getByLabel('Pairs received of size 8').fill('6');
  await dialog.getByLabel('MRP').fill('1300');
  await expect(dialog.getByLabel('The pairs are added or taken off at')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(dialog.getByText('Give a reason for the correction')).toBeVisible();
  await dialog.getByLabel('Reason for the correction').fill('Typed wrong');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Correct lot 1' }).click();
  await expect(dialog.getByText(/pairs 5 → 6, MRP ₹1,200\.00 → ₹1,300\.00/)).toBeVisible();
  await page.keyboard.press('Escape');

  // Count: one pair is missing. The place cannot change in the middle of a count.
  await page.goto('/#/stock');
  await page.getByRole('button', { name: 'Count stock' }).click();
  await page.getByLabel('Counted size 8 Maroon').fill('5');
  await expect(page.getByLabel('Working for')).toBeDisabled();
  await page.getByRole('button', { name: 'Review differences' }).click();
  await page.getByLabel(/Reason for Velvet mojdi/).selectOption('damaged');
  await page.getByRole('button', { name: 'Save count and correct stock' }).click();
  await expect(page.getByText('Count saved. The system now matches the shelf.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Past counts' })).toContainText('1 different');

  // Transfer: 3 sent, 2 arrive, 1 is written off
  await page.goto('/#/transfers');
  await page.getByRole('tab', { name: 'Find a size' }).click();
  await page.getByLabel('Find a size', { exact: true }).fill('velvet');
  await page.getByRole('button', { name: /Velvet mojdi/ }).click();
  await page.getByRole('button', { name: 'Move from here' }).click();
  await page.getByLabel('Pairs needed size 8').fill('3');
  await page.getByRole('button', { name: 'Save transfer' }).click();
  await expect(page.getByRole('heading', { name: 'TR-1' })).toBeVisible();
  await page.getByRole('button', { name: 'Fill all' }).click();
  await page.reload(); // what was picked stays in this browser
  await page.getByRole('button', { name: 'Open TR-1' }).click();
  await expect(page.getByLabel('Pairs to send size 8')).toHaveValue('3');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByLabel('Pairs received size 8')).toHaveValue('');
  await page.getByLabel('Pairs received size 8').fill('2');
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByText(/1 pair\(s\) short/)).toBeVisible();
  await page.getByLabel('1 pair short. Why?').selectOption('missing');
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByText('Short, to settle')).toBeVisible();
  await page.getByLabel('Reason for the loss').fill('Carton was torn');
  await page.getByRole('button', { name: 'Write off' }).click();
  await expect(page.getByText(/wrote off 1 pair: Carton was torn \(₹600\.00\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Delivery challan' }).click();
  await expect(dialog).toContainText('8×3');
  await page.keyboard.press('Escape');

  // Reorder: 4 pairs in both places, keep 10
  await page.goto('/#/reorder');
  await page.getByLabel('Minimum size 8').fill('10');
  await expect(page.getByLabel('Buy size 8')).toHaveValue('6');
  const days = page.getByLabel('Keep stock for how many days');
  await days.fill('45');
  await page.getByLabel('Count wholesale sales in the speed').check(); // both changes are kept
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(days).toHaveValue('45');
  await expect(page.getByLabel('Count wholesale sales in the speed')).toBeChecked();
  await expect(page.getByLabel('Minimum size 8')).toHaveValue('10');
  await page.getByRole('tab', { name: 'Purchase list (6)' }).click();
  await page.getByRole('button', { name: 'Mark as ordered' }).click();
  await expect(page.getByText('6 of 6 pairs to come')).toBeVisible();
  await page.getByRole('button', { name: 'Rest is not coming' }).click();
  await expect(page.getByRole('tab', { name: 'Purchase list (6)' })).toBeVisible();
  await page.getByRole('tab', { name: 'Broken sizes' }).click();
  await page.getByRole('tab', { name: 'Old stock' }).click();
  await expect(page.getByText('Pairs, 180 days and over')).toBeVisible();

  // Offers
  await page.goto('/#/offers');
  await page.getByRole('button', { name: 'New offer' }).click();
  await dialog.getByLabel('Name on the bill').fill('Diwali offer');
  await dialog.getByRole('button', { name: 'Save offer' }).click();
  await expect(page.getByRole('row', { name: /Diwali offer/ })).toContainText('Running');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByRole('row', { name: /Diwali offer/ })).toContainText('Stopped');
  await page.getByRole('button', { name: 'Diwali offer' }).click();
  await expect(dialog.getByLabel('Name on the bill')).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Percent off' }).fill('15');
  await dialog.getByRole('button', { name: 'Save offer' }).click();
  await expect(page.getByRole('row', { name: /Diwali offer/ })).toContainText('15% off');
  await expect(page.getByRole('row', { name: /Diwali offer/ })).toContainText('Stopped');

  // A counter asks for pairs and can cancel that; counting and sending are on the owner's login
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const counter = await context.newPage();
  await login(counter);
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await counter.getByRole('dialog').getByLabel('Name').fill('Front counter');
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.keyboard.type('3333');
  await expect(counter.getByText('Priya is at the counter')).toBeVisible();
  await counter.goto('/#/stock');
  await expect(counter.getByRole('heading', { name: 'Stock by size' })).toBeVisible();
  await expect(counter.getByRole('button', { name: 'Count stock' })).toHaveCount(0);
  await counter.goto('/#/transfers');
  await counter.getByRole('tab', { name: 'New transfer' }).click();
  await expect(counter.getByLabel('Working for')).toHaveCount(0);
  await counter.getByLabel('Add a design').fill('velvet');
  await counter.getByRole('button', { name: /Velvet mojdi/ }).click();
  await counter.getByLabel('Pairs needed size 8').fill('1');
  await counter.getByRole('button', { name: 'Save transfer' }).click();
  await expect(counter.getByRole('heading', { name: 'TR-2' })).toBeVisible();
  await expect(counter.getByText('The owner or a manager sends these pairs from their own login.')).toBeVisible();
  await expect(counter.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  await counter.getByLabel('Reason').fill('Not needed');
  await counter.getByRole('button', { name: 'Cancel transfer' }).click();
  await expect(counter.getByText(/Priya cancelled: Not needed/)).toBeVisible();
});
