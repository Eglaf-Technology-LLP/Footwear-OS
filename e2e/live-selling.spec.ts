import { expect, test, type Page } from '@playwright/test';

/**
 * The owner's first screen, quotations, invoices, collection and day end on the live app.
 * The shop is this test's own: every e-mail is another shop.
 */

test.use({ storageState: { cookies: [], origins: [] } });

const DATABASE = `http://localhost:${Number(process.env.PW_PORT ?? 4173) + 26}`;
const EMAIL = 'selling@example.com';

async function login(page: Page) {
  await page.getByLabel('E-mail').fill(EMAIL);
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
}
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
const said = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
const dialog = (page: Page) => page.getByRole('dialog');
const main = (page: Page) => page.getByRole('main');
const rows = (page: Page, text: string) => main(page).getByRole('row').filter({ hasText: text });
/** Nothing on the page is wider than the phone. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test.setTimeout(120_000);
test('live: from a quotation to the bill, the reminder and the end of the day', async ({ browser, request }) => {
  const { access_token: token } = await (await request.post(`${DATABASE}/auth/v1/token?grant_type=password`, { data: { email: EMAIL, password: 'test-password' } })).json();
  const send = async (path: string, data: object) => {
    const answer = await request.post(`${DATABASE}/rest/v1/${path}`, { data, headers: { authorization: `Bearer ${token}` } });
    expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
    return answer.json().catch(() => null);
  };
  await send('rpc/create_business', { p_name: 'Mojdi House', p_legal_name: 'Mojdi LLP', p_state_code: '27', p_gstin: '27AAPFU0939F1ZV', p_owner_name: 'Asha' });
  const shop = await send('rpc/shop_snapshot', {});
  const business_id: string = shop.business.id;
  const [vendor, buyer, design, lot] = [1, 2, 3, 4].map(() => crypto.randomUUID());
  const [{ id: staff }] = await send('staff?select=id', { business_id, name: 'Priya', role: 'salesperson', max_discount_percent: 10, active: true });
  await send('rpc/set_staff_pin', { p_staff: staff, p_pin: '3333' });
  await send('parties', { id: vendor, business_id, kind: 'vendor', name: 'Agra Footwear', state_code: '27' });
  await send('parties', { id: buyer, business_id, kind: 'retailer', name: 'Pune Shoes', mobile: '9811100003', gstin: '27AAACR5055K1Z7', state_code: '27', address: 'Laxmi Road, Pune', credit_limit: 900_000, credit_days: 15 });
  await send('designs', { id: design, business_id, design_no: 'MJ-101', name: 'Velvet mojdi', category: 'mojdi', style: 'mojdi', colour_hex: '#7f1d1d', accent_hex: '#fde68a', tax_class: 'footwear', hsn: '6405', search_terms: '' });
  await send('rpc/receive_purchase', { p: {
    id: lot, business_id, location_id: shop.locations[0].id, kind: 'purchase', vendor_id: vendor, vendor_bill_no: 'V-1', received_on: new Date().toISOString().slice(0, 10),
    freight: 0, packing: 0, other_charges: 0, gst: 25_000,
    lines: [{ design_id: design, size: '8', colour: 'Maroon', qty: 10, unit_cost: 50_000, list_price: 100_000, mrp: 120_000, floor_price: 60_000 }],
  } });

  // The owner's phone opens on the figures; the list of all screens is below
  const owner = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  owner.on('dialog', (d) => void d.accept());
  await owner.goto('/');
  await login(owner);
  await expect(owner.getByRole('button', { name: /^Sold today/ })).toContainText('₹0');
  await expect(owner.getByRole('button', { name: /^We owe vendors/i })).toContainText('₹5,250');
  await expect(owner.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await fits(owner);

  // The office makes a quotation
  await owner.goto('/#/quotes');
  await owner.getByRole('button', { name: 'New quotation' }).click();
  await dialog(owner).getByLabel('Saved customer').selectOption(buyer!);
  await dialog(owner).getByLabel(/Add an item/).fill('velvet');
  await dialog(owner).getByRole('button', { name: /size 8/ }).click();
  await dialog(owner).getByLabel('Pairs of line 1').fill('3');
  await dialog(owner).getByLabel('Price of line 1').fill('950');
  await dialog(owner).getByRole('button', { name: 'Save quotation' }).click();
  await expect(dialog(owner)).toContainText(/QTN\/\d{4}\/0000001/);
  await expect(dialog(owner)).toContainText('₹2,850.00');
  await dialog(owner).getByRole('button', { name: 'Print' }).click();
  await expect(dialog(owner)).toContainText('Not a tax invoice');
  await expect(dialog(owner)).toContainText('Two Thousand Eight Hundred Fifty');

  // The counter bills it on udhaar, with a note, by the keyboard
  const counter = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
  counter.on('dialog', (d) => void d.accept());
  await counter.goto('/');
  await login(counter);
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await dialog(counter).getByLabel('Name').fill('Front counter');
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.keyboard.type('3333');
  await nav(counter, 'Shift & cash');
  await counter.getByLabel('Number of ₹500 notes').fill('4');
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await counter.goto('/#/quotes');
  await rows(counter, 'Pune Shoes').getByRole('button').first().click();
  await dialog(counter).getByRole('button', { name: 'Bill it now' }).click();
  await said(counter, '3 item(s)');
  await expect(counter.getByPlaceholder('Customer mobile (for WhatsApp bill)')).toHaveValue('9811100003');
  await said(counter, /Quotation QTN/);
  await counter.keyboard.press('Alt+n');
  await dialog(counter).getByLabel('Note').fill('Deliver on Friday');
  await counter.keyboard.press('Enter');
  await counter.keyboard.press('Alt+h');
  await expect(counter.getByRole('button', { name: /Pune Shoes, 3 pair\(s\)/ })).toBeVisible();
  await counter.getByRole('button', { name: 'Name this held bill' }).click();
  await counter.getByLabel('Name of the held bill').fill('Red scooter');
  await counter.keyboard.press('Enter');
  await counter.getByRole('button', { name: /Red scooter, 3 pair\(s\)/ }).click();
  await said(counter, 'Note: Deliver on Friday');
  await counter.keyboard.press('Alt+5');
  await expect(counter.getByRole('button', { name: 'Udhaar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await counter.keyboard.press('F9');
  await expect(dialog(counter)).toContainText('Note: Deliver on Friday');

  // The same bill as a GST invoice, with all a buyer with GSTIN needs
  await dialog(counter).getByRole('button', { name: 'A4 / A5 invoice' }).click();
  for (const text of ['27AAPFU0939F1ZV', '27AAACR5055K1Z7', 'Laxmi Road, Pune', '6405', 'CGST', 'SGST', 'Two Thousand Eight Hundred Fifty', 'Mojdi LLP']) await expect(dialog(counter)).toContainText(text);
  await dialog(counter).getByLabel('Copies').selectOption('3');
  await expect(counter.locator('.print-only')).toContainText(/Triplicate/i);
  await dialog(counter).getByRole('button', { name: 'Close' }).click();
  await counter.getByRole('button', { name: 'New bill' }).click();
  await expect(counter.getByRole('button', { name: /^(Online|Offline|Sending)/ })).toHaveText('Online');

  // Without internet the last bill is repeated and saved as always, and its note goes up later
  await counter.context().setOffline(true);
  await counter.keyboard.press('Alt+r');
  await said(counter, '3 item(s)');
  await counter.keyboard.press('Alt+n');
  await dialog(counter).getByLabel('Note').fill('No internet');
  await counter.keyboard.press('Enter');
  await counter.keyboard.press('F9');
  await expect(dialog(counter)).toContainText('Note: No internet');
  await counter.getByRole('button', { name: 'New bill' }).click();
  await counter.context().setOffline(false);
  await expect(counter.getByRole('button', { name: /^(Online|Offline|Sending)/ })).toHaveText('Online', { timeout: 20_000 });
  await counter.keyboard.press('?');
  await expect(dialog(counter)).toContainText('Repeat the last bill');
  await counter.keyboard.press('Escape');
  await expect.poll(async () => (await send('rpc/live_selling', {})).extras.map((x: { note: string }) => x.note).sort(), { timeout: 20_000 }).toEqual(['Deliver on Friday', 'No internet']);
  // A counter has no figures of the shop
  await counter.goto('/#/home');
  await expect(counter.getByText('We owe vendors')).toHaveCount(0);

  // The owner sees both bills, who owes, and reminds
  await owner.goto('/#/home');
  await owner.reload();
  await expect(owner.getByRole('button', { name: /^Sold today/ })).toContainText(/2 bills/);
  await expect(owner.getByRole('button', { name: /^Customers owe us/i })).toContainText('₹2,850');
  await owner.goto('/#/quotes');
  await owner.getByRole('tab', { name: 'All' }).click();
  await expect(rows(owner, 'Pune Shoes')).toContainText('Billed');
  await owner.goto('/#/collections');
  await owner.getByRole('tab', { name: 'Everyone who owes' }).click();
  await expect(rows(owner, 'Pune Shoes')).toContainText('2,850.00');
  await rows(owner, 'Pune Shoes').getByRole('button').first().click();
  const link = dialog(owner).getByRole('link', { name: 'Remind on WhatsApp' });
  expect(decodeURIComponent((await link.getAttribute('href'))!)).toMatch(/2,850\.00[\s\S]*/);
  await expect(dialog(owner).getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:+919811100003');
  await dialog(owner).getByLabel('Will pay on').fill(new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10));
  await dialog(owner).getByLabel('How much, if said').fill('1000');
  await dialog(owner).getByRole('button', { name: 'Save promise' }).click();
  await expect(dialog(owner)).toContainText('Promised ₹1,000.00');
  await dialog(owner).getByRole('button', { name: 'Statement' }).click();
  await expect(dialog(owner)).toContainText('Closing balance');
  await expect(dialog(owner)).toContainText('₹2,850.00');
  await dialog(owner).getByRole('button', { name: 'Close' }).click();
  await owner.keyboard.press('Escape');
  await expect(owner.getByRole('tab', { name: 'Promised for today (1)' })).toBeVisible();
  await fits(owner);

  // The end of the day
  await owner.goto('/#/day-end');
  await said(owner, '2 bills, 6 pairs');
  await expect(main(owner)).toContainText('Udhaar');
  await expect(main(owner)).toContainText('Still open, not counted');
  await fits(owner);
});
