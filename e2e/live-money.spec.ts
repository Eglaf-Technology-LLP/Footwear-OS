import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * Vendor payments, accounts, GST, reports and backup on the live app, clicked through by the owner.
 * The shop is this test's own: every e-mail is another shop. A counter sells two pairs first.
 */

test.use({ storageState: { cookies: [], origins: [] } });

const DATABASE = `http://localhost:${Number(process.env.PW_PORT ?? 4173) + 26}`;
const EMAIL = 'money@example.com';

async function login(page: Page) {
  await page.getByLabel('E-mail').fill(EMAIL);
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
}
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
const tab = (page: Page, name: string | RegExp) => page.getByRole('tab', { name, exact: true }).click();
const said = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
async function saved(page: Page, button: string): Promise<{ name: string; text: string }> {
  const waiting = page.waitForEvent('download');
  await page.getByRole('main').getByRole('button', { name: button, exact: true }).click();
  const file = await waiting;
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
}

test.setTimeout(120_000);
test('live: the owner pays vendors, keeps the accounts, files GST and takes a copy', async ({ browser, request }) => {
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
  page.on('dialog', (d) => void d.accept());

  // The shop with one lot on credit, set up over the same interface the app uses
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
  await send('parties', { id: vendor, business_id, kind: 'vendor', name: 'Agra Footwear', gstin: '27AAACR5055K1Z7', state_code: '27' });
  await send('parties', { id: buyer, business_id, kind: 'retailer', name: 'Pune Shoes', mobile: '9811100003', gstin: '27AAACR5055K1Z7', state_code: '27', credit_limit: 900_000, credit_days: 15 });
  await send('designs', { id: design, business_id, design_no: 'MJ-101', name: 'Velvet mojdi', category: 'mojdi', style: 'mojdi', colour_hex: '#7f1d1d', accent_hex: '#fde68a', tax_class: 'footwear', hsn: '6405', search_terms: '' });
  await send('rpc/receive_purchase', { p: {
    id: lot, business_id, location_id: shop.locations[0].id, kind: 'purchase', vendor_id: vendor, vendor_bill_no: 'V-1', received_on: new Date().toISOString().slice(0, 10),
    freight: 20_000, packing: 0, other_charges: 0, gst: 25_000,
    lines: [{ design_id: design, size: '8', colour: 'Maroon', qty: 10, unit_cost: 50_000, list_price: 100_000, mrp: 120_000, floor_price: 60_000 }],
  } });

  // A counter sells one pair by UPI and one on udhaar
  const counter = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
  await counter.goto('/');
  await login(counter);
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await counter.getByRole('dialog').getByLabel('Name').fill('Front counter');
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.keyboard.type('3333');
  await nav(counter, 'Shift & cash');
  await counter.getByLabel('Number of ₹500 notes').fill('4');
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await nav(counter, 'Counter');
  for (const how of ['UPI', 'Udhaar']) {
    await counter.getByRole('button', { name: /Velvet mojdi MJ-101/ }).click();
    await counter.getByRole('dialog').getByRole('button', { name: /^8/ }).click();
    if (how === 'Udhaar') {
      await counter.getByPlaceholder('Customer mobile (for WhatsApp bill)').fill('9811100003');
      await said(counter, 'Pune Shoes');
    }
    await counter.getByRole('button', { name: how, exact: true }).click();
    await counter.getByRole('button', { name: /Save bill/ }).click();
    await counter.getByRole('button', { name: 'New bill' }).click();
  }
  await expect(counter.getByRole('button', { name: /^(Online|Offline|Sending)/ })).toHaveText('Online');
  // A counter does not get these pages
  await counter.goto('/#/accounts');
  await expect(counter.getByRole('tab', { name: 'Trial balance' })).toHaveCount(0);

  await page.goto('/');
  await login(page);
  await expect(page.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();

  await test.step('vendor payments', async () => {
    await page.goto('/#/payables');
    await page.getByRole('button', { name: /Agra Footwear/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^Pay Lot 1/ }).click();
    await expect(dialog.getByLabel('Amount')).toHaveValue('5250');
    await dialog.getByLabel('Amount').fill('1000');
    await dialog.getByLabel('Paid by').selectOption('cash');
    await expect(dialog.getByLabel('From the drawer of')).toBeVisible();
    await dialog.getByRole('button', { name: 'Save payment' }).click();
    await said(page, '₹1,000.00 paid to Agra Footwear');
    await dialog.getByText('Payment terms').click();
    await dialog.getByLabel('Credit days').fill('0');
    await dialog.getByRole('button', { name: 'Save terms' }).click();
    await said(page, 'Credit days must be 1 to 365');
    await dialog.getByLabel('Credit days').fill('20');
    await dialog.getByRole('button', { name: 'Save terms' }).click();
    await said(page, 'Terms saved');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('row', { name: /Agra Footwear/ })).toContainText('₹4,250.00');

    await tab(page, 'Freight and packing');
    await page.getByRole('button', { name: 'Pay', exact: true }).click();
    await dialog.getByLabel('Paid by').selectOption('cash');
    await dialog.getByLabel('Paid to').fill('Ravi Tempo');
    await dialog.getByRole('button', { name: 'Save payment' }).click();
    await said(page, 'No freight or packing to pay.');

    await page.getByRole('button', { name: 'Send pairs back' }).click();
    await dialog.getByLabel('Lot').selectOption({ index: 1 });
    await dialog.getByLabel(/Pairs back of size 8/).fill('1');
    await dialog.getByLabel('Reason').fill('Glue opens');
    await dialog.getByRole('button', { name: 'Save debit note' }).click();
    await expect(page.getByRole('dialog', { name: 'Debit note DN-0001' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await test.step('accounts', async () => {
    await page.goto('/#/accounts');
    // ₹2,000 float - ₹1,000 to the vendor - ₹200 freight
    await said(page, 'The drawer should have ₹800.00');
    await page.getByLabel(/^Amount/).fill('300');
    await page.getByLabel('Note').fill('December');
    await page.getByRole('button', { name: 'Save entry' }).click();
    await said(page, 'The drawer should have ₹500.00');

    // While a period loads, and when it cannot be loaded, no figures are shown
    let free = () => {};
    const held = new Promise<void>((done) => (free = done));
    await page.route('**/rpc/shop_books', async (r) => (await held, r.continue()));
    await tab(page, 'Trial balance');
    await said(page, 'Loading this period…');
    await expect(page.getByRole('table')).toHaveCount(0);
    free();
    await expect(page.getByRole('row', { name: /Rent/ })).toContainText('₹300.00');
    await page.unroute('**/rpc/shop_books');
    await page.route('**/rpc/shop_books', (r) => r.abort());
    await page.getByRole('button', { name: 'Last month' }).click();
    await expect(page.getByRole('alert')).toContainText('it did not answer');
    await expect(page.getByRole('table')).toHaveCount(0);
    await page.unroute('**/rpc/shop_books');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'This month' }).click();

    await tab(page, 'Day book');
    await page.getByRole('button', { name: 'Reverse Rent: December' }).click();
    await expect(page.getByLabel('Drawer the cash goes through')).toBeVisible();
    await page.getByLabel('What was wrong?').fill('Paid from home');
    await page.getByRole('button', { name: 'Reverse entry' }).click();
    await expect(page.getByRole('cell', { name: /^Reversed "Rent: December"/ })).toBeVisible();
    for (const [name, text] of [['Cash book', 'Agra Footwear'], ['Bank book', 'Bill S1C1'], ['Profit and loss', 'Net profit'], ['Balance sheet', 'Both sides are equal.']] as const) {
      await tab(page, name);
      await said(page, new RegExp(text.replaceAll('.', '\\.')));
    }
    await tab(page, 'Any ledger');
    await page.getByLabel('Account or person').selectOption({ label: 'Agra Footwear' });
    await said(page, /Paid to Agra Footwear/);
    await tab(page, 'Tally file');
    expect((await saved(page, '2. Entries file')).text).toContain('<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>');

    await tab(page, 'Match bank');
    const today = await page.evaluate(() => new Date().toLocaleDateString('en-GB'));
    await page.getByLabel('Or paste the rows here').fill(`Date,Narration,Debit,Credit\n${today},UPI ok,,1000.00\n${today},UPI unknown,,700.00`);
    await page.getByRole('button', { name: 'Match pasted rows' }).click();
    await expect(page.getByRole('region', { name: 'Money came, but no bill or receipt has this amount' })).toContainText('UPI unknown');
    await expect(page.getByRole('region', { name: 'Matched', exact: true })).toContainText('UPI ok');
    await page.getByRole('button', { name: 'Remove bank lines' }).click();
    await expect(page.getByRole('region', { name: 'Matched', exact: true })).toHaveCount(0);
  });

  await test.step('GST', async () => {
    await page.goto('/#/gst');
    const json = JSON.parse((await saved(page, 'GSTR-1 JSON')).text);
    expect(json.b2b[0].inv[0]).toMatchObject({ val: 1000, pos: '27' });
    for (const name of ['B2B', 'B2C', 'Credit notes', 'HSN', 'Bill numbers']) await tab(page, name);
    await tab(page, 'E-invoice and e-way');
    await page.getByRole('combobox', { name: /^Bill/ }).selectOption({ index: 1 });
    for (const [who, pin] of [['Shop', '411001'], ['Customer', '411004']] as const) {
      await page.getByLabel(`${who} address`).fill('12 Main Bazaar');
      await page.getByLabel(`${who} town`).fill('Pune');
      await page.getByLabel(`${who} PIN code`).fill(pin);
    }
    await page.getByRole('button', { name: 'Save the addresses for next time' }).click();
    await said(page, 'Addresses saved');
    await page.reload();
    await tab(page, 'E-invoice and e-way');
    await page.getByRole('combobox', { name: /^Bill/ }).selectOption({ index: 1 });
    await expect(page.getByLabel('Customer PIN code')).toHaveValue('411004');
    const invoice = JSON.parse((await saved(page, 'E-invoice JSON')).text);
    expect(invoice[0]).toMatchObject({ SellerDtls: { LglNm: 'Mojdi LLP' }, BuyerDtls: { Pin: 411004 }, ValDtls: { TotInvVal: 1000 } });
  });

  await test.step('reports', async () => {
    await page.goto('/#/reports');
    await tab(page, 'Sales');
    await expect(page.getByText('Sales, less returns').locator('..')).toContainText('₹2,000');
    await tab(page, 'Profit');
    await said(page, 'Profit on pairs');
    await tab(page, 'Discount and returns');
    await expect(page.getByRole('row', { name: /Priya/ })).toContainText('₹2,000.00');
    await tab(page, 'Stock value and age');
    await said(page, 'Value at cost');
    await tab(page, /^Alerts/);
    await said(page, /known only on the counter/);
    await tab(page, 'Ask a question');
    const box = page.getByLabel('In Hindi, Hinglish or English');
    await box.fill('udhaar kitna baaki hai');
    await box.press('Enter');
    await said(page, '₹1,000 from 1 customer');
    await tab(page, 'Closing message');
    await said(page, /Sale: ₹2,000 \(2 bills, 2 pairs\)/);
  });

  await test.step('backup', async () => {
    await page.goto('/#/backup');
    await expect(page.getByText(/restore/i)).toHaveCount(0);
    const copy = await saved(page, 'Download all data');
    expect(JSON.parse(copy.text).tables.bills).toHaveLength(2);
    expect(copy.text).not.toMatch(/pin_hash|pin_salt|user_id/);
    await said(page, /Last download on this browser/);
    expect((await saved(page, 'Bills')).text).toContain('Pune Shoes');
    expect((await saved(page, 'Accounts entries')).text).toContain('Paid to Agra Footwear');
    expect((await saved(page, 'Stock')).text).toContain('Velvet mojdi');
  });
});
