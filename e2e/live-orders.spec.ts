import { expect, test, type Page } from '@playwright/test';

/** Wedding orders, karigar work and wholesale on the live app: a counter and the owner's own login. */

test.use({ storageState: { cookies: [], origins: [] } });

/** Refreshes now instead of at the next 20-second turn. */
const refresh = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event('online')));
const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('orders@example.com');
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
}

test('live: wedding order, karigar and wholesale', async ({ browser }) => {
  test.setTimeout(150_000);
  // The owner's login: a shop, a salesperson, ten pairs and a retailer
  const office = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
  const box = office.getByRole('dialog');
  await login(office);
  await office.getByLabel('Shop name').fill('Mojdi House');
  await office.getByLabel('State').selectOption({ label: 'Maharashtra' });
  await office.getByLabel('GST registration').selectOption('none');
  await office.getByLabel('Your name').fill('Asha');
  await office.getByRole('button', { name: 'Start the shop' }).click();
  await expect(office.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await office.goto('/#/settings');
  await office.getByRole('button', { name: 'Add a person' }).click();
  await box.getByLabel('Name').fill('Priya');
  await box.getByLabel('4-digit PIN').fill('3333');
  await box.getByRole('button', { name: 'Save person' }).click();
  await expect(box).toHaveCount(0);
  await office.goto('/#/stock-in');
  await office.getByRole('button', { name: 'Old stock already in the shop' }).click();
  await office.getByRole('button', { name: 'New design' }).click();
  await box.getByLabel('Name').fill('Velvet mojdi');
  await box.getByLabel('Colour', { exact: false }).first().fill('Maroon');
  await box.getByRole('button', { name: 'Save design' }).click();
  const card = office.getByRole('region', { name: 'Velvet mojdi' });
  await card.getByLabel('Pairs of size 8').fill('10');
  await card.getByLabel('Cost per pair').fill('600');
  await card.getByLabel('Selling price').fill('1000');
  await card.getByLabel('MRP').fill('1200');
  await card.getByLabel('Floor price').fill('800');
  await office.getByRole('button', { name: 'Save to stock' }).click();
  await expect(office.getByText(/Lot 1 saved: 10 pairs/)).toBeVisible();
  await office.goto('/#/parties');
  await office.getByRole('button', { name: 'Add' }).click();
  await box.getByLabel('Type').selectOption('retailer');
  await box.getByLabel('Name').fill('Royal Shoes');
  await box.getByLabel('Mobile').fill('9811100003');
  await box.getByLabel('Udhaar limit').fill('50000');
  await box.getByLabel('State').selectOption({ label: 'Maharashtra' });
  await box.getByRole('button', { name: 'Save' }).click();
  await office.getByRole('tab', { name: 'Retailers' }).click();
  await expect(office.getByRole('button', { name: 'Royal Shoes', exact: true })).toBeVisible();

  // The shop's counter, with an open shift
  const counter = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
  await login(counter);
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await counter.getByRole('dialog').getByLabel('Name').fill('Front counter');
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.keyboard.type('3333');
  await expect(counter.getByText('Priya is at the counter')).toBeVisible();
  const badge = counter.getByRole('button', { name: /^(Online|Offline|Sending|\d+ refused)/ });
  await counter.goto('/#/shift');
  await counter.getByLabel('Number of ₹500 notes').fill('10');
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await expect(badge).toHaveText('Online');

  // 1. Wedding order: the price waits for the owner, then advance, a pair kept, and the bill
  await counter.goto('/#/orders');
  await counter.getByRole('button', { name: 'New order' }).click();
  const form = counter.getByRole('dialog', { name: 'New order' });
  await form.getByLabel('Customer mobile').fill('9822200001');
  await form.getByLabel('Customer name').fill('Meena Shah');
  await form.getByLabel('Function date').fill(day(20));
  const pair = form.getByRole('region').nth(0);
  await pair.getByLabel('Who will wear it').fill('Rohan');
  await pair.getByLabel('Size').fill('8');
  await pair.getByLabel(/^Design/).selectOption({ index: 1 });
  await pair.getByLabel('Colour').fill('Maroon');
  await pair.getByLabel(/^Price/).fill('850');
  await form.getByRole('button', { name: 'Book order' }).click();
  const order = counter.getByRole('dialog', { name: /Order O-0001/ });
  await expect(order.getByRole('button', { name: 'Take advance' })).toHaveCount(0);
  await order.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(order.getByText(/Waiting for the answer/)).toBeVisible();
  await office.goto('/#/owner');
  await refresh(office);
  await expect(office.getByText(/Order O-0001 of ₹1,000/)).toBeVisible({ timeout: 30_000 });
  await office.getByRole('button', { name: 'Approve' }).click();
  await order.getByRole('button', { name: 'Take advance' }).click({ timeout: 30_000 });
  const step = order.getByRole('region', { name: 'Take advance' });
  await step.getByLabel('Take advance').fill('5000');
  await step.getByRole('button', { name: 'Save advance' }).click();
  await expect(counter.getByText(/Only ₹850/)).toBeVisible();
  await step.getByLabel('Take advance').fill('350');
  await step.getByRole('button', { name: 'Save advance' }).click();
  await expect(order.getByText('Balance').locator('..')).toContainText('₹500');
  await expect(order.getByRole('button', { name: 'Send to karigar' })).toHaveCount(0);
  await order.getByRole('button', { name: 'Take from stock' }).click();
  await order.getByRole('button', { name: 'Deliver and bill' }).click();
  const deliver = order.getByRole('region', { name: 'Deliver and bill' });
  await expect(deliver.getByText('Cash to take: ₹500.00')).toBeVisible();
  await deliver.getByRole('button', { name: 'Save bill and hand over' }).click();
  await expect(order.getByText(/Print it again from Bills/)).toBeVisible();
  await counter.keyboard.press('Escape');
  await expect(counter.getByRole('region', { name: 'Delivered' })).toContainText('Meena Shah');
  await counter.goto('/#/bills');
  await expect(counter.getByRole('row', { name: /S1C1\/\d{4}\/000001/ })).toContainText('₹850');
  await expect(badge).toHaveText('Online');

  // 2. Karigar: material, work, finished pairs and wages. Cash goes through the counter's drawer.
  await refresh(office);
  await office.goto('/#/karigar');
  await office.getByRole('button', { name: 'New karigar' }).click();
  await box.getByLabel('Name').fill('Salim');
  await box.getByRole('button', { name: /Save|Add/ }).click();
  await expect(box).toHaveCount(0);
  await office.getByRole('tab', { name: 'Material' }).click();
  await office.getByRole('button', { name: 'Add the usual materials' }).click();
  await office.getByRole('button', { name: 'Buy material' }).click();
  const buy = office.getByRole('dialog', { name: 'Buy material' });
  await buy.getByLabel(/^Material/).selectOption({ label: 'Leather' });
  await buy.getByLabel(/^Quantity/).fill('40');
  await buy.getByLabel('Cost of all of it').fill('400');
  await buy.getByRole('button', { name: 'Save material' }).click();
  await expect(office.getByRole('row', { name: /Leather/ })).toContainText('40 sq ft');
  await office.getByRole('button', { name: 'Give work' }).click();
  const give = office.getByRole('dialog', { name: 'Give work to a karigar' });
  await give.getByRole('combobox', { name: 'Karigar' }).selectOption({ label: 'Salim' });
  await give.getByLabel('Design').selectOption({ index: 1 });
  await give.getByLabel('Wage per pair').fill('300');
  await give.getByLabel('Pairs of size 8').fill('2');
  await give.getByLabel(/^Leather/).fill('10');
  await give.getByRole('button', { name: 'Give work' }).click();
  const job = office.getByRole('region', { name: 'Job 1' });
  await job.getByRole('button', { name: 'Receive pairs' }).click();
  const receive = office.getByRole('dialog', { name: 'Receive pairs of job 1' });
  await receive.getByLabel('Good pairs of size 8').fill('2');
  await receive.getByRole('button', { name: 'Receive pairs' }).click();
  await expect(receive).toHaveCount(0);
  await office.getByRole('tab', { name: 'Karigar accounts' }).click();
  await office.getByRole('button', { name: 'Salim' }).click();
  const account = office.getByRole('dialog', { name: 'Salim' });
  await expect(account.getByLabel('Amount to pay')).toHaveValue('600');
  await account.getByRole('button', { name: 'Pay wages' }).click();
  await expect(account.getByText('Nothing is due on either side.')).toBeVisible();
  await office.keyboard.press('Escape');

  // 3. Wholesale: the first invoice needs an office series, made on the same screen
  await office.goto('/#/wholesale');
  await office.getByRole('tab', { name: 'New order' }).click();
  await office.getByLabel('Retailer', { exact: true }).selectOption({ index: 1 });
  await office.getByLabel('Add a design').fill('velvet');
  await office.getByLabel('Add a design').press('Enter');
  await office.getByLabel('Rate per pair, no GST').fill('700');
  await office.getByLabel('Pairs ordered size 8').fill('4');
  await office.getByRole('button', { name: 'Save order' }).click();
  await office.getByLabel('Carton 1 size 8').fill('3');
  const send = office.getByRole('button', { name: 'Send and make invoice' });
  await send.click();
  await expect(office.getByText(/number series/).first()).toBeVisible();
  await office.getByRole('button', { name: 'Make the series' }).click();
  await expect(office.getByRole('region', { name: 'Office invoice numbers' })).toHaveCount(0);
  await send.click();
  await expect(office.getByText('Part sent')).toBeVisible();
  await office.getByRole('button', { name: 'Invoice', exact: true }).click();
  await expect(box).toContainText('Royal Shoes');
  await box.getByRole('button', { name: 'Close' }).click();
  await office.getByLabel('Reason', { exact: true }).fill('Enough for now');
  await office.getByRole('button', { name: 'Close the rest' }).click();
  await expect(office.getByText('Closed, rest not sent')).toBeVisible();

  // The drawer knows what the office paid: 5,000 + 850 - 400 - 600
  await refresh(counter);
  await counter.goto('/#/shift');
  await counter.getByLabel('Number of ₹500 notes').fill('9');
  await counter.getByLabel('Number of ₹200 notes').fill('1');
  await counter.getByLabel('Number of ₹50 notes').fill('3');
  await counter.getByRole('button', { name: 'Close shift' }).click();
  await expect(counter.getByText('Cash matches')).toBeVisible();
});
