import { expect, test, type Page } from '@playwright/test';

/** On the live app: stock from a file, history, size matrix, adjustment, stock on a day, prices, vendor orders, shelves, and what a counter sees. */

test.use({ storageState: { cookies: [], origins: [] } });

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('stockplus@example.com');
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
}
const csv = (name: string, rows: string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
const HEAD = 'Design no.,Design name,Category,Colour,Size,Pairs,Cost,Selling price,MRP,Floor price,HSN';

test('live: file, history, matrix, adjustment, any day, prices, vendor order and shelf', async ({ page, browser }) => {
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

  // A vendor and the old stock from files. One row is wrong, so nothing can be saved until it is right.
  await page.goto('/#/stock-import');
  const file = page.getByLabel('Excel or CSV file');
  await page.getByRole('tab', { name: 'Vendors and customers' }).click();
  await file.setInputFiles(csv('vendors.csv', ['Name,Mobile', 'Jaipur Mojdi,9876543210']));
  await page.getByRole('button', { name: 'Add 1 vendors' }).click();
  await expect(page.getByText('1 vendors added')).toBeVisible();
  await page.getByRole('tab', { name: 'Stock', exact: true }).click();
  await file.setInputFiles(csv('stock.csv', [HEAD, 'MJ-201,Velvet mojdi,Mojdi,Maroon,8,5,600,1000,1200,800,6405', 'MJ-201,,,Maroon,9,4,600,1300,1200,800,']));
  await expect(page.getByText('Selling price ₹1,300.00 is above the MRP ₹1,200.00')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bring in 2 rows' })).toBeDisabled();
  await file.setInputFiles(csv('stock.csv', [HEAD, 'MJ-201,Velvet mojdi,Mojdi,Maroon,8,5,600,1000,1200,800,6405', 'MJ-201,,,Maroon,9,4,600,1000,1200,800,']));
  await page.getByRole('button', { name: 'Bring in 2 rows' }).click();
  await expect(page.getByText('Lot 1 saved: 9 pairs are in stock')).toBeVisible();

  // Shelf
  await page.goto('/#/stock');
  await page.getByRole('button', { name: 'Shelf of Velvet mojdi' }).click();
  await dialog.getByRole('textbox').fill('B3');
  await dialog.getByRole('button', { name: 'Save shelf' }).click();
  await expect(page.getByText('Shelf B3', { exact: true })).toBeVisible();

  // Two pairs are damaged, one comes back
  await page.getByRole('tab', { name: 'Adjustments' }).click();
  await page.getByLabel('Reason').selectOption('damaged');
  await page.getByLabel('Find the pairs').fill('velvet');
  await page.getByRole('button', { name: /Velvet mojdi/ }).click();
  await page.getByLabel('Pairs of size 8').fill('2');
  await page.getByLabel('Note (optional)').fill('Rain');
  await page.getByRole('button', { name: /^Save 2 pairs at/ }).click();
  await expect(page.getByText('SA-1 saved: 2 pairs taken off the stock')).toBeVisible();
  await page.getByRole('button', { name: 'SA-1', exact: true }).click();
  await expect(dialog).toContainText('At cost -₹1,200.00');
  await dialog.getByLabel('Why take it back').fill('Dried well');
  await dialog.getByRole('button', { name: 'Take back' }).click();
  await expect(page.getByText('SA-1 is taken back by SA-2')).toBeVisible();

  // Its history
  await page.getByRole('tab', { name: 'Sizes', exact: true }).click();
  await page.getByRole('button', { name: 'History of Velvet mojdi' }).click();
  const history = page.getByRole('region', { name: 'Item history' });
  await expect(history.getByRole('row', { name: /Old stock entered/ })).toHaveCount(2);
  await expect(history.getByRole('row', { name: /Stock adjustment: damaged/ })).toContainText('Rain');
  await expect(history.getByRole('row', { name: /Stock adjustment: taken back/ })).toContainText('Asha');

  // Stock today beside the books
  await page.getByRole('tab', { name: 'Stock on a day' }).click();
  await expect(page.getByText(/stock ₹5,400\.00, stock account in the books ₹5,400\.00\. They agree\./)).toBeVisible();
  await page.getByRole('tab', { name: 'From day to day' }).click();
  await expect(page.getByRole('region', { name: 'Pairs by reason' }).getByRole('row', { name: /Stock adjustment/ })).toContainText('2');

  // Size matrix: both places side by side
  await page.getByRole('tab', { name: 'Size matrix' }).click();
  await expect(page.getByRole('region', { name: 'Velvet mojdi' }).getByRole('row', { name: /Godown/ })).toContainText('0');

  // Prices: 9.5% more, ending in 9
  await page.goto('/#/price-change');
  await page.getByLabel('By how much').fill('30');
  await expect(page.getByText('2 cannot be saved: see the last column.')).toBeVisible();
  await page.getByLabel('By how much').fill('9.5');
  await page.getByLabel('Round to').selectOption('9');
  await page.getByRole('button', { name: 'Save the new prices' }).click();
  await dialog.getByRole('button', { name: 'Change 2 prices' }).click();
  await expect(page.getByText('2 prices are changed')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Last price changes' })).toContainText('Raise by 9.5%');

  // An order to the vendor, a part of it comes
  await page.goto('/#/reorder');
  await page.getByLabel('Minimum size 9').fill('6');
  await expect(page.getByLabel('Buy size 9')).toHaveValue('2');
  await page.getByRole('tab', { name: 'Low stock' }).click();
  await expect(page.getByRole('region', { name: 'Low stock' }).getByRole('row', { name: /MJ-201/ })).toContainText('6');
  await page.getByRole('tab', { name: 'Orders to vendors' }).click();
  await page.getByLabel('Vendor of the order').selectOption({ index: 1 });
  await page.getByLabel('Add a design to the order').fill('velvet');
  await page.getByRole('button', { name: /Velvet mojdi/ }).click();
  await page.getByLabel('Order size 9').fill('6');
  await page.getByRole('button', { name: 'Save order of 6 pairs' }).click();
  await expect(page.getByText(/PO-1 saved/)).toBeVisible();
  await page.goto('/#/stock-in');
  await page.getByLabel('Vendor or karigar', { exact: true }).selectOption({ index: 1 });
  await expect(page.getByText(/PO-1, 6 pairs/)).toBeVisible();
  await page.getByRole('button', { name: 'Fill in these pairs' }).click();
  const card = page.getByRole('region', { name: 'Velvet mojdi' });
  await expect(card.getByLabel('Pairs of size 9')).toHaveValue('6');
  await card.getByLabel('Pairs of size 9').fill('4');
  await card.getByLabel('Cost per pair').fill('600');
  await page.getByRole('button', { name: 'Save to stock' }).click();
  await expect(page.getByText(/Lot 2 saved: 4 pairs/)).toBeVisible();
  await page.goto('/#/reorder');
  await page.getByRole('tab', { name: 'Orders to vendors' }).click();
  await expect(page.getByRole('region', { name: 'Orders to vendors' }).getByRole('row', { name: /PO-1/ })).toContainText('Part received');
  await page.getByRole('button', { name: 'PO-1', exact: true }).click();
  await expect(dialog.getByRole('link', { name: 'Ask for the rest' })).toHaveAttribute('href', /wa\.me\/919876543210.*2/);
  await dialog.getByRole('button', { name: 'Print' }).click();
  await expect(dialog).toContainText('Purchase order PO-1');
  await page.keyboard.press('Escape');

  // A counter sees the shelf, the matrix and the history, but no value, no adjustment and no price change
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
  await expect(counter.getByText('Shelf B3', { exact: true })).toBeVisible();
  await expect(counter.getByRole('tab', { name: 'Stock on a day' })).toHaveCount(0);
  await expect(counter.getByRole('tab', { name: 'Adjustments' })).toHaveCount(0);
  await counter.getByRole('tab', { name: 'Size matrix' }).click();
  await expect(counter.getByRole('region', { name: 'Velvet mojdi' }).getByRole('row', { name: /Godown/ })).toBeVisible();
  await counter.getByRole('tab', { name: 'Item history' }).click();
  await counter.getByLabel('Find an item').fill('velvet');
  await counter.getByRole('button', { name: /Velvet mojdi/ }).click();
  await expect(counter.getByRole('region', { name: 'Item history' }).getByRole('row', { name: /Received/ })).toContainText('Lot 2');
  await expect(counter.getByText('₹')).toHaveCount(0);
  await counter.goto('/#/price-change');
  await expect(counter.getByRole('button', { name: 'Save the new prices' })).toHaveCount(0);
});
