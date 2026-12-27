import { expect, test, type Page } from '@playwright/test';

/** Exchange, udhaar, held bills, offers, staff and opening with no internet. */

async function enterPin(page: Page, pin: string) {
  const lock = page.getByRole('heading', { name: 'Who is at the counter?' });
  await expect(lock).toBeVisible();
  await page.keyboard.type(pin);
  await expect(lock).toHaveCount(0);
}
async function openShift(page: Page) {
  await page.goto('/#/shift');
  await page.getByLabel('Number of ₹500 notes').fill('4');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await expect(page.getByText(/Shift opened/)).toBeVisible();
}
async function pick(page: Page, name: RegExp, size: RegExp) {
  await page.getByRole('button', { name }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: size }).click();
}
const mobile = (page: Page) => page.getByPlaceholder('Customer mobile (for WhatsApp bill)');

test('exchange: the pair comes back and the credit note pays for the next', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '3333');
  await openShift(page);
  await page.goto('/#/counter');
  await pick(page, /Kolhapuri chappal/, /^8/);
  await mobile(page).fill('9811100002');
  await expect(page.getByText('Amit Joshi')).toBeVisible();
  await page.getByRole('button', { name: /Save bill/ }).click();
  await page.getByRole('button', { name: 'New bill' }).click();

  await page.goto('/#/bills');
  await page.getByRole('button', { name: 'Return' }).click();
  await expect(page.getByLabel('Give back as').getByRole('option')).toHaveCount(1); // no cash back for a salesperson
  await page.getByLabel(/Pairs of Kolhapuri chappal/).selectOption('1');
  await page.getByRole('button', { name: 'Take back' }).click();
  await page.getByRole('button', { name: 'Bill the new pair' }).click();

  await expect(page.getByText('₹1,099.00 left')).toBeVisible();
  await pick(page, /Punjabi juti/, /^5/); // ₹1,299
  await expect(page.getByText('Left to pay').locator('..')).toContainText('₹200.00');
  await expect(page.getByText('Customer pays the difference').locator('..')).toContainText('₹200.00');
  await page.getByRole('button', { name: /Save bill/ }).click();
  await expect(page.getByRole('dialog').getByText('Paid: Credit note ₹1,099.00 + Cash ₹200.00').first()).toBeVisible();
  await page.goto('/#/bills');
  await expect(page.getByText('Pairs returned')).toBeVisible();
});

test('udhaar: inside the limit, then paid back into the drawer', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await openShift(page);
  await page.goto('/#/counter');
  await pick(page, /Velvet wedding mojdi/, /^8/);
  await mobile(page).fill('9811100002');
  await page.getByRole('button', { name: 'Udhaar', exact: true }).click();
  await page.getByRole('button', { name: /Save bill/ }).click();
  await expect(page.getByText(/Udhaar limit crossed: Amit Joshi/)).toBeVisible();
  await mobile(page).fill('9811100001'); // Sunita, ₹5,000
  await page.getByLabel('Cash paid now').fill('200');
  await page.getByRole('button', { name: /Save bill/ }).click();
  await page.getByRole('button', { name: 'New bill' }).click();

  await page.goto('/#/parties');
  await page.getByRole('button', { name: 'Sunita Verma' }).click();
  const account = page.getByRole('dialog', { name: 'Sunita Verma' });
  await expect(account.getByText('Owes ₹3,000.00')).toBeVisible();
  await account.getByLabel('Amount received').fill('4000');
  await account.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByText('Sunita Verma owes only ₹3,000.00')).toBeVisible();
  await account.getByLabel('Amount received').fill('1000');
  await account.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(account.getByText('Owes ₹2,000.00')).toBeVisible();
});

test('offer and held bill: any change to the bill removes the discount', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await page.goto('/#/offers');
  await page.getByRole('button', { name: 'New offer' }).click();
  await page.getByLabel('Name on the bill').fill('Shaadi offer');
  await page.getByRole('button', { name: 'Save offer' }).click();
  await page.goto('/#/counter');
  await pick(page, /Kolhapuri chappal/, /^8/);
  await page.getByRole('button', { name: /Shaadi offer: ₹109\.00 off/ }).click();
  await expect(page.getByText('Shaadi offer applied: ₹109.00 off')).toBeVisible();
  await pick(page, /Kolhapuri chappal/, /^9/);
  await expect(page.getByText(/Shaadi offer applied/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Shaadi offer: ₹219\.00 off/ })).toBeVisible();
  await page.getByRole('button', { name: 'Hold this bill' }).click();
  await expect(page.getByText('Scan the tag, or tap the photo and the size.')).toBeVisible();
  await page.getByRole('button', { name: /2 pair\(s\)/ }).click();
  await expect(page.getByText('2 item(s)')).toBeVisible();
});

test('settings: a new person logs in, the owner page stays closed to them, demo is removed', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Add a person' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Meena');
  await page.getByLabel('4-digit PIN').fill('3333');
  await page.getByRole('button', { name: 'Save person' }).click();
  await expect(page.getByText('Someone else already uses this PIN')).toBeVisible();
  await page.getByLabel('4-digit PIN').fill('5555');
  await page.getByRole('button', { name: 'Save person' }).click();
  await page.getByRole('button', { name: 'Rakesh' }).first().click();
  await enterPin(page, '5555');
  await expect(page.getByText('Meena cannot open this page. Ask the owner.')).toBeVisible();
  await page.getByRole('banner').getByRole('button', { name: 'Meena' }).click();
  await enterPin(page, '1111');
  await page.getByLabel('Type START to confirm').fill('start');
  await page.getByRole('button', { name: 'Remove demo and start' }).click();
  await expect(page.getByText(/First change your own PIN/)).toBeVisible();
  await page.getByRole('cell', { name: 'Rakesh' }).getByRole('button').click();
  await page.getByLabel('4-digit PIN').fill('2580');
  await page.getByRole('button', { name: 'Save person' }).click();
  await page.getByRole('button', { name: 'Remove demo and start' }).click();
  await expect(page.getByText('Your shop is ready')).toBeVisible();
  await page.goto('/#/stock');
  await expect(page.getByText('Pairs in stock').locator('..')).toContainText('0');
  await page.goto('/#/menu');
  await expect(page.getByText(/No backup was ever saved/)).toBeVisible();
  // A real shop: nothing on screen can wipe it, and the owner's page needs the owner's PIN.
  await expect(page.getByRole('button', { name: 'Reset demo data' })).toHaveCount(0);
  await page.getByRole('banner').getByRole('button', { name: 'Rakesh' }).click();
  await page.goto('/#/owner');
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await expect(page.getByText('Demo PINs')).toHaveCount(0);
  for (let i = 0; i < 5; i++) await page.keyboard.type('9999');
  await expect(page.getByText(/Too many wrong PINs/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type('2580');
  await expect(page.getByText(/Too many wrong PINs/)).toBeVisible();
});

test('opens and bills with no internet', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await context.setOffline(true);
  await page.reload();
  await enterPin(page, '3333');
  await openShift(page);
  await page.goto('/#/counter');
  await pick(page, /Kolhapuri chappal/, /^8/);
  await page.getByRole('button', { name: /Save bill/ }).click();
  await expect(page.getByRole('dialog', { name: /Bill S1C1/ })).toBeVisible();
});

test('the demo has the first screen, quotations, collection and day end too', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await enterPin(page, '1111');
  await openShift(page);
  await page.goto('/#/counter');
  await pick(page, /Velvet wedding mojdi/, /^8/);
  await mobile(page).fill('9811100001');
  await page.keyboard.press('Alt+q');
  const box = page.getByRole('dialog');
  await box.getByLabel('Price of line 1').fill('1500');
  await box.getByRole('button', { name: 'Save quotation' }).click();
  await expect(box).toContainText('Not a tax invoice');
  await expect(box).toContainText('Sunita Verma');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+5');
  await page.keyboard.press('F9');
  await box.getByRole('button', { name: 'A4 / A5 invoice' }).click();
  // Udhaar is open, so the code asks for exactly that
  await expect(box.getByRole('img', { name: /UPI|QR/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'New bill' }).click();
  await page.goto('/#/counter');
  await mobile(page).fill('9811100001');
  await expect(page.getByText(/Bought last, mostly size 8/)).toBeVisible();

  await page.goto('/#/home');
  await expect(page.getByRole('button', { name: /^Sold today/ })).toContainText('1 bill, 1 pair');
  await page.getByRole('button', { name: /^Customers owe us/ }).click();
  await page.getByRole('tab', { name: 'Everyone who owes' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Sunita Verma' })).toBeVisible();
  await page.getByRole('button', { name: /Remind 1 customer/ }).click();
  await expect(box).toContainText('Namaste Sunita Verma');
  await box.getByRole('button', { name: 'Skip' }).click();
  await page.goto('/#/quotes');
  await page.getByRole('tab', { name: 'All' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Sunita Verma' })).toContainText('Billed');
  await page.goto('/#/day-end');
  await expect(page.getByText('1 bill, 1 pair').first()).toBeVisible();
  expect(errors).toEqual([]);
});
