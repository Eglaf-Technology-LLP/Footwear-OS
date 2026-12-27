import { expect, test, type Page } from '@playwright/test';

/**
 * The live app from the first login to a closed shift, on a stand-in for Supabase that runs the real
 * migrations: the owner starts the shop on a phone, the shop computer becomes a counter, sells with
 * no internet, asks for a discount, and sends everything.
 */

const shots = 'docs/screenshots';
test.use({ storageState: { cookies: [], origins: [] } });

async function login(page: Page, password = 'test-password') {
  await page.getByLabel('E-mail').fill('owner@example.com');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click();

/** Refreshes now instead of at the next 20-second turn. */
const refresh = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event('online')));

test('live: first login to a closed shift', async ({ browser }) => {
  // 1. The owner's phone: a wrong password, then a new shop
  const phoneContext = await browser.newContext({ viewport: { width: 420, height: 860 } });
  const phone = await phoneContext.newPage();
  await phone.goto('/');
  await expect(phone.getByRole('heading', { name: 'Footwear OS' })).toBeVisible();
  await phone.screenshot({ path: `${shots}/40-login.png` });
  await login(phone, 'wrong');
  await expect(phone.getByRole('alert')).toHaveText('Wrong e-mail or password');
  await login(phone);
  await expect(phone.getByRole('heading', { name: 'Start your shop' })).toBeVisible();
  await phone.getByLabel('Shop name').fill('Mojdi House');
  await phone.getByLabel('State').selectOption({ label: 'Maharashtra' });
  await phone.getByLabel('GSTIN').fill('27ABCDE1234F1Z6');
  await phone.getByLabel('Your name').fill('Asha');
  await phone.getByRole('button', { name: 'Start the shop' }).click();
  await expect(phone.getByRole('alert')).toContainText('Check the GSTIN');
  await phone.getByLabel('GST registration').selectOption('none');
  await phone.getByRole('button', { name: 'Start the shop' }).click();
  await expect(phone.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await expect(phone.getByText('Not connected to the database yet')).toHaveCount(0);

  // 2. Staff with a PIN
  await phone.goto('/#/settings');
  await expect(phone.getByText('Before the first bill')).toBeVisible();
  await phone.getByRole('button', { name: 'Add a person' }).click();
  const dialog = phone.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Priya');
  await dialog.getByLabel('4-digit PIN').fill('3333');
  await dialog.getByRole('button', { name: 'Save person' }).click();
  await expect(phone.getByRole('button', { name: 'Priya' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await phone.screenshot({ path: `${shots}/41-live-settings.png`, fullPage: true });

  // 3. First stock
  await phone.goto('/#/stock-in');
  await phone.getByRole('button', { name: 'Old stock already in the shop' }).click();
  await phone.getByRole('button', { name: 'New design' }).click();
  await dialog.getByLabel('Name').fill('Velvet mojdi');
  await dialog.getByLabel('Colour', { exact: false }).first().fill('Maroon');
  await dialog.getByRole('button', { name: 'Save design' }).click();
  const card = phone.getByRole('region', { name: 'Velvet mojdi' });
  await card.getByLabel('Pairs of size 8').fill('5');
  await card.getByLabel('Cost per pair').fill('600');
  await card.getByLabel('Selling price').fill('1000');
  await card.getByLabel('MRP').fill('1200');
  await card.getByLabel('Floor price').fill('800');
  await phone.getByRole('button', { name: 'Save to stock' }).click();
  await expect(phone.getByText(/Lot 1 saved: 5 pairs/)).toBeVisible();

  // 4. The shop computer becomes a counter; the owner's login ends on it
  const shopContext = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const counter = await shopContext.newPage();
  await counter.goto('/');
  await login(counter);
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/counter');
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await counter.getByRole('dialog').getByLabel('Name').fill('Front counter');
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await expect(counter.getByText('Demo PINs')).toHaveCount(0);
  await counter.keyboard.type('1234');
  await expect(counter.getByText('Wrong PIN')).toBeVisible();
  await counter.keyboard.type('3333');
  await expect(counter.getByText('Priya is at the counter')).toBeVisible();

  // A second tab would number bills twice
  const second = await shopContext.newPage();
  await second.goto('/');
  await expect(second.getByRole('heading', { name: 'Already open in another tab' })).toBeVisible();
  await second.close();

  // 5. Shift and a bill with no internet, kept through a reload
  const badge = counter.getByRole('button', { name: /^(Online|Offline|Sending|\d+ refused)/ });
  await expect(badge).toHaveText('Online');
  await counter.waitForFunction(() => navigator.serviceWorker.controller !== null || navigator.serviceWorker.ready.then(() => true));
  await shopContext.setOffline(true);
  await nav(counter, 'Shift & cash');
  await counter.getByLabel('Number of ₹500 notes').fill('2');
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await nav(counter, 'Counter');
  const sell = async () => {
    await counter.getByRole('button', { name: /Velvet mojdi MJ-101/ }).click();
    await counter.getByRole('dialog').getByRole('button', { name: /^8/ }).click();
  };
  await sell();
  await counter.getByRole('button', { name: /Save bill/ }).click();
  await expect(counter.getByRole('dialog', { name: /Bill S1C1\/\d{4}\/000001/ })).toBeVisible();
  await counter.getByRole('button', { name: 'New bill' }).click();
  await expect(badge).toHaveText('Offline · 2 to send');
  await counter.screenshot({ path: `${shots}/42-live-offline.png` });
  await counter.reload();
  await expect(badge).toHaveText('Offline · 2 to send');
  await shopContext.setOffline(false);
  await expect(badge).toHaveText('Online', { timeout: 30_000 });

  // 6. A discount above Priya's limit, answered from the owner's phone
  await sell();
  await counter.locator('aside').getByRole('button', { name: /₹1,000/ }).first().click();
  await counter.getByLabel('Final price per pair').fill('900');
  await counter.getByRole('button', { name: 'Use this price' }).click();
  await counter.locator('aside').getByRole('button', { name: 'Send for approval' }).click();
  await phone.goto('/#/owner');
  await expect(phone.getByText('Priya asks')).toBeVisible({ timeout: 15_000 });
  await phone.getByRole('button', { name: 'Approve' }).click();
  await expect(counter.getByText('Approved by Asha')).toBeVisible({ timeout: 15_000 });
  await counter.getByRole('button', { name: /Save bill/ }).click();
  await counter.getByRole('button', { name: 'New bill' }).click();
  await expect(badge).toHaveText('Online');
  await refresh(phone);
  await expect(phone.getByText('₹1,900').first()).toBeVisible({ timeout: 30_000 });

  // 7. Close: ₹1,000 float + ₹1,000 + ₹900
  await nav(counter, 'Shift & cash');
  await counter.getByLabel('Number of ₹500 notes').fill('5');
  await counter.getByLabel('Number of ₹200 notes').fill('2');
  await counter.getByRole('button', { name: 'Close shift' }).click();
  await expect(counter.getByText('Cash matches')).toBeVisible();
  await expect(badge).toHaveText('Online');
  await badge.click();
  await expect(counter.getByText('Everything from this device is on the server.')).toBeVisible();
  await counter.getByRole('button', { name: 'Close', exact: true }).click();

  // 8. The owner allows udhaar; the counter sells on it, takes money back and takes a pair back
  await phone.goto('/#/parties');
  await phone.getByRole('button', { name: 'Add' }).click();
  await dialog.getByLabel('Name').fill('Riya');
  await dialog.getByLabel('Mobile').fill('9876500001');
  await dialog.getByLabel('Udhaar limit').fill('5000');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(phone.getByRole('button', { name: 'Riya', exact: true })).toBeVisible();
  await refresh(counter);
  await counter.reload(); // the page of the closed shift goes
  await counter.getByLabel('Number of ₹500 notes').fill('2');
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await nav(counter, 'Counter');
  await sell();
  await counter.getByPlaceholder('Customer mobile (for WhatsApp bill)').fill('9876500001');
  await expect(counter.getByText('Riya', { exact: true })).toBeVisible({ timeout: 30_000 });
  await counter.getByRole('button', { name: 'Udhaar', exact: true }).click();
  await counter.getByRole('button', { name: /Save bill/ }).click();
  await counter.getByRole('button', { name: 'New bill' }).click();
  await expect(badge).toHaveText('Online');
  await counter.goto('/#/parties');
  await counter.getByLabel('Find a party').fill('9876500001');
  await counter.getByRole('button', { name: 'Riya', exact: true }).click();
  const paper = counter.getByRole('dialog');
  await expect(paper.getByText('Owes ₹1,000.00')).toBeVisible();
  await paper.getByLabel('Amount received').fill('400');
  await paper.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(paper.getByText('Owes ₹600.00')).toBeVisible();
  await expect(paper.getByText('Received from Riya')).toBeVisible();
  await counter.screenshot({ path: `${shots}/43-live-udhaar.png` });
  await counter.keyboard.press('Escape');

  await counter.goto('/#/bills');
  await counter.getByRole('row', { name: /000001/ }).getByRole('button', { name: 'Return' }).click();
  await counter.getByLabel(/Pairs of Velvet mojdi/).selectOption('1');
  await expect(counter.getByText("Money back is given from the owner's or a manager's own login")).toBeVisible();
  await counter.getByRole('button', { name: 'Take back' }).click();
  await expect(counter.getByRole('dialog', { name: /Return RS1C1/ })).toBeVisible();
  await counter.screenshot({ path: `${shots}/44-live-return.png` });
  await counter.getByRole('button', { name: 'Bill the new pair' }).click();
  await sell();
  await expect(counter.getByText('₹1,000.00 left')).toBeVisible();
  await counter.getByRole('button', { name: /Save bill/ }).click();
  await counter.getByRole('button', { name: 'New bill' }).click();
  await expect(badge).toHaveText('Online');

  // Cash back from the owner's phone goes out of the counter's drawer
  await refresh(phone);
  await phone.goto('/#/returns');
  await phone.getByLabel(/Find the bill/).fill('2');
  await phone.getByRole('button', { name: 'Search old bills and other counters' }).click();
  await phone.getByRole('button', { name: /000002/ }).click();
  await phone.getByLabel(/Pairs of Velvet mojdi/).selectOption('1');
  await phone.getByLabel('Give back as').selectOption('cash');
  await expect(phone.getByLabel('Cash from the drawer of')).toBeVisible();
  await phone.getByRole('button', { name: 'Take back' }).click();
  await expect(phone.getByRole('dialog', { name: /Return RS1C1/ })).toBeVisible();
  await phone.keyboard.press('Escape');
  await refresh(counter);

  // ₹1,000 float + ₹400 received - ₹900 given back
  await nav(counter, 'Shift & cash');
  await counter.getByLabel('Number of ₹500 notes').fill('1');
  await counter.getByRole('button', { name: 'Close shift' }).click();
  await expect(counter.getByText('Cash matches')).toBeVisible();
  await expect(badge).toHaveText('Online');

  // 9. Screens of the owner stay closed on a counter, and the owner can turn the counter off
  await counter.goto('/#/backup');
  await expect(counter.getByRole('heading', { name: 'Backup is not on this login' })).toBeVisible();
  phone.on('dialog', (d) => void d.accept());
  await phone.goto('/#/settings');
  await phone.getByRole('button', { name: 'Turn off' }).click();
  await expect(phone.getByText('Front counter is turned off')).toBeVisible();
  await refresh(counter);
  await expect(counter.getByRole('heading', { name: 'This counter is turned off' })).toBeVisible({ timeout: 30_000 });
});
