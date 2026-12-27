import { expect, test, type Page } from '@playwright/test';

/** Karigar job work, wedding orders and vendor payments, each from start to end with a refusal. */

const SHOT = process.env.MAKING_SHOTS;
async function shot(page: Page, name: string) {
  if (!SHOT) return;
  await page.screenshot({ path: `${SHOT}/${name}-1366.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOT}/${name}-390.png` });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide, `${name} is wider than the phone`).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1366, height: 860 });
}

async function enterPin(page: Page, pin: string) {
  const lock = page.getByRole('heading', { name: 'Who is at the counter?' });
  await expect(lock).toBeVisible();
  await page.keyboard.type(pin);
  await expect(lock).toHaveCount(0);
}
async function openShift(page: Page) {
  await page.goto('/#/shift');
  await page.getByLabel('Number of ₹500 notes').fill('10');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await expect(page.getByText(/Shift opened/)).toBeVisible();
}
const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('karigar: material out, pairs in parts, wages settled', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await openShift(page);
  await page.goto('/#/karigar');
  await page.getByRole('tab', { name: 'Material' }).click();
  await page.getByRole('button', { name: 'Add the usual materials' }).click();
  await page.getByRole('button', { name: 'Buy material' }).click();
  const buy = page.getByRole('dialog', { name: 'Buy material' });
  await buy.getByLabel(/^Material/).selectOption({ label: 'Leather' });
  await buy.getByLabel(/^Quantity/).fill('40');
  await buy.getByLabel('Cost of all of it').fill('4000');
  await buy.getByRole('button', { name: 'Save material' }).click();
  await expect(page.getByRole('row', { name: /Leather/ })).toContainText('40 sq ft');
  await shot(page, 'karigar-material');

  await page.getByRole('button', { name: 'Give work' }).click();
  const give = page.getByRole('dialog', { name: 'Give work to a karigar' });
  await give.getByRole('combobox', { name: 'Karigar' }).selectOption({ label: 'Karigar Salim (Jaipur)' });
  await give.getByLabel('Design').selectOption({ label: 'Velvet wedding mojdi · WM-101' });
  await give.getByLabel('Wage per pair').fill('500');
  await give.getByLabel('Pairs of size 8').fill('4');
  await give.getByLabel(/^Leather/).fill('10');
  await give.getByLabel('Advance (optional)').fill('6000');
  await shot(page, 'karigar-give');
  await give.getByRole('button', { name: 'Give work' }).click();
  await expect(page.getByText(/drawer has only ₹1,000/)).toBeVisible(); // ₹4,000 went on leather
  await give.getByLabel('Advance (optional)').fill('800');
  await give.getByRole('button', { name: 'Give work' }).click();

  const job = page.getByRole('region', { name: 'Job 1' });
  await job.getByRole('button', { name: 'Receive pairs' }).click();
  const receive = page.getByRole('dialog', { name: 'Receive pairs of job 1' });
  await receive.getByLabel('Good pairs of size 8').fill('2');
  await expect(receive.getByLabel('Leather used')).toHaveValue('5'); // half the pairs, half the leather
  await expect(receive.getByText('cost ₹750.00 a pair')).toBeVisible();
  await expect(receive.getByLabel('Advance to cut now')).toHaveValue('800');
  await shot(page, 'karigar-receive');
  await receive.getByRole('button', { name: 'Receive pairs' }).click();
  await expect(job).toContainText('2 of 4');
  await shot(page, 'karigar-work');

  await job.getByRole('button', { name: 'Receive pairs' }).click();
  await receive.getByLabel('Good pairs of size 8').fill('1');
  await receive.getByLabel('Rejected pairs of size 8').fill('1');
  await receive.getByLabel('Why rejected').fill('Stitching open');
  await receive.getByRole('button', { name: 'Receive pairs' }).click();
  await expect(page.getByText('Pairs still to come').locator('..')).toContainText('0');

  await page.getByRole('tab', { name: 'Karigar accounts' }).click();
  await page.getByRole('button', { name: 'Karigar Salim (Jaipur)' }).click();
  const account = page.getByRole('dialog', { name: 'Karigar Salim (Jaipur)' });
  await expect(account.getByLabel('Amount to pay')).toHaveValue('700'); // 3 × ₹500 less ₹800
  await shot(page, 'karigar-account');
  await account.getByLabel('Paid by').selectOption('upi');
  await account.getByRole('button', { name: 'Final settlement' }).click();
  await expect(account.getByText('Nothing is due on either side.')).toBeVisible();
});

test('wedding order: booked, price approved on the phone, made, delivered on one bill', async ({ page, context }) => {
  await page.goto('/');
  await enterPin(page, '3333');
  await openShift(page);
  await page.goto('/#/orders');
  await page.getByRole('button', { name: 'New order' }).click();
  const form = page.getByRole('dialog', { name: 'New order' });
  await form.getByLabel('Customer mobile').fill('9822200001');
  await form.getByLabel('Customer name').fill('Meena Shah');
  await form.getByLabel('Function date').fill(day(20));
  await expect(form.getByLabel('Pairs ready by')).toHaveValue(day(17));
  const first = form.getByRole('region').nth(0);
  await first.getByLabel('Who will wear it').fill('Rohan');
  await first.getByLabel('Size').fill('9');
  await first.getByLabel(/^Design/).selectOption({ label: 'Velvet wedding mojdi · WM-101' });
  await expect(first.getByLabel(/^Price/)).toHaveValue('3200');
  await first.getByLabel(/^Embroidery/).fill('Name in gold thread');
  await first.getByLabel(/^Price/).fill('2700');
  await expect(form.getByText(/more than Priya may give/)).toBeVisible();
  await shot(page, 'orders-form');
  await form.getByRole('button', { name: 'Book order' }).click();

  const order = page.getByRole('dialog', { name: /Order O-0001/ });
  await expect(order.getByRole('button', { name: 'Take advance' })).toHaveCount(0);
  await order.getByRole('button', { name: 'Ask for approval' }).click();
  const phone = await context.newPage();
  await phone.goto('/#/owner');
  await expect(phone.getByText('₹500 off')).toBeVisible();
  await phone.getByRole('button', { name: 'Approve' }).click();
  await page.bringToFront();
  await order.getByRole('button', { name: 'Take advance' }).click();
  const step = order.getByRole('region', { name: 'Take advance' });
  await step.getByLabel('Take advance').fill('5000');
  await step.getByRole('button', { name: 'Save advance' }).click();
  await expect(page.getByText(/Only ₹2,700.00 is left/)).toBeVisible();
  await step.getByLabel('Take advance').fill('1000');
  await step.getByRole('button', { name: 'Save advance' }).click();
  await expect(order.getByText('Balance').locator('..')).toContainText('₹1,700');
  await expect(order.getByRole('button', { name: 'Send to karigar' })).toHaveCount(0); // a salesperson never sees wages
  await shot(page, 'orders-dialog');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Priya' }).click();
  await enterPin(page, '2222');
  await page.getByRole('region', { name: 'Booked' }).getByRole('button', { name: /Meena Shah/ }).click();
  await order.getByRole('button', { name: 'Send to karigar' }).click();
  const send = order.getByRole('region', { name: 'Send to karigar' });
  await send.getByRole('combobox', { name: 'Karigar' }).selectOption({ label: 'Karigar Salim (Jaipur)' });
  await send.getByLabel("Wage for Rohan's pair").fill('900');
  await send.getByRole('button', { name: 'Give the work' }).click();
  await order.getByRole('button', { name: 'Open job 1' }).click();
  await page.getByRole('region', { name: 'Job 1' }).getByRole('button', { name: 'Receive pairs' }).click();
  await page.getByLabel('Good pairs of size 9').fill('1');
  await page.getByRole('dialog').getByRole('button', { name: 'Receive pairs' }).click();

  await page.goto('/#/orders');
  await shot(page, 'orders-board');
  await page.getByRole('region', { name: 'Ready' }).getByRole('button', { name: /Meena Shah/ }).click();
  await order.getByRole('button', { name: 'Deliver and bill' }).click();
  const deliver = order.getByRole('region', { name: 'Deliver and bill' });
  await deliver.getByLabel('UPI').fill('700');
  await expect(deliver.getByText('Cash to take: ₹1,000.00')).toBeVisible();
  await shot(page, 'orders-deliver');
  await deliver.getByRole('button', { name: 'Save bill and hand over' }).click();
  await expect(order.getByText(/S1C1\/.* of ₹2,700.00|Bill/).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Delivered' })).toContainText('Meena Shah');
});

test('vendor payments: a bill paid in part, pairs sent back, freight paid', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await openShift(page);
  await page.goto('/#/stock-in');
  await page.getByRole('combobox', { name: 'Vendor or karigar' }).selectOption({ label: 'City Distributors' });
  await page.getByLabel(/Vendor's bill number/).fill('CD-77');
  await page.getByLabel('Freight').fill('100');
  await page.getByPlaceholder('Add a design: name, colour, number or old tag').fill('SD-501');
  await page.getByRole('button', { name: /Daily wear sandal/ }).click();
  await page.getByLabel(/size 8/i).first().fill('10');
  await page.getByLabel(/^Cost/).first().fill('300');
  await page.getByRole('button', { name: 'Save to stock' }).click();
  await expect(page.getByText(/10 pairs are in stock/).first()).toBeVisible();

  await page.goto('/#/payables');
  await expect(page.getByRole('row', { name: /City Distributors/ })).toContainText('₹3,000.00');
  await page.getByRole('button', { name: 'City Distributors' }).click();
  const vendor = page.getByRole('dialog', { name: 'City Distributors' });
  await vendor.getByText('Payment terms').click();
  await vendor.getByLabel(/Registered as a micro/).check();
  await vendor.getByRole('button', { name: 'Save terms' }).click();
  await vendor.getByRole('button', { name: /^Pay Lot/ }).click();
  await vendor.getByLabel('Amount').fill('1000');
  await vendor.getByRole('button', { name: 'Save payment' }).click();
  await expect(page.getByText('Enter the bank reference or cheque number')).toBeVisible();
  await vendor.getByLabel(/Bank reference/).fill('N361');
  await vendor.getByRole('button', { name: 'Save payment' }).click();
  await expect(vendor.getByText('We owe ₹2,000.00').first()).toBeVisible();
  await shot(page, 'payables-vendor');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert')).toContainText('City Distributors'); // 30 days is past the 15-day rule

  await page.getByRole('button', { name: 'Send pairs back' }).click();
  const back = page.getByRole('dialog', { name: /Send pairs back/ });
  await back.getByLabel('Lot').selectOption({ index: 1 });
  await back.getByLabel('Pairs back of size 8 Black').fill('11');
  await back.getByLabel('Reason').fill('Sole coming off');
  await back.getByRole('button', { name: 'Save debit note' }).click();
  await expect(page.getByText('Only 10 of these pairs are in stock here')).toBeVisible();
  await back.getByLabel('Pairs back of size 8 Black').fill('2');
  await expect(back.getByText('₹600.00')).toBeVisible();
  await shot(page, 'payables-return');
  await back.getByRole('button', { name: 'Save debit note' }).click();
  await expect(page.getByRole('dialog', { name: 'Debit note DN-0001' })).toContainText('Total ₹600.00');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Freight and packing' }).click();
  await page.getByRole('row', { name: /CD-77/ }).getByRole('button', { name: 'Pay' }).click();
  await page.getByLabel('Paid to').fill('City Roadways');
  await page.getByRole('button', { name: 'Save payment' }).click();
  await expect(page.getByText('No freight or packing to pay.')).toBeVisible();
  await page.getByRole('tab', { name: 'Bills to pay' }).click();
  await expect(page.getByRole('row', { name: /City Distributors/ })).toContainText('₹1,400.00');
  await shot(page, 'payables');
});
