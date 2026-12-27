import { expect, test, type Page } from '@playwright/test';

/**
 * Gift voucher, home delivery and unusual activity on the live app: the counter works, the owner sees it on
 * the phone. The shop is this test's own: every e-mail is another shop.
 */

test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 10_000 });

const DATABASE = `http://localhost:${Number(process.env.PW_PORT ?? 4173) + 26}`;
const EMAIL = 'counterwork@example.com';
const dialog = (page: Page) => page.getByRole('dialog');
const said = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
/** Nothing on the page is wider than the phone. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(EMAIL);
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
}

test('live: a voucher pays a bill that goes home, and the owner sees what was taken off', async ({ browser, request }) => {
  const { access_token: token } = await (await request.post(`${DATABASE}/auth/v1/token?grant_type=password`, { data: { email: EMAIL, password: 'test-password' } })).json();
  const send = async (path: string, data: object) => {
    const answer = await request.post(`${DATABASE}/rest/v1/${path}`, { data, headers: { authorization: `Bearer ${token}` } });
    expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
    return answer.json().catch(() => null);
  };
  await send('rpc/create_business', { p_name: 'Mojdi House', p_legal_name: 'Mojdi LLP', p_state_code: '27', p_gstin: '27AAPFU0939F1ZV', p_owner_name: 'Asha' });
  const shop = await send('rpc/shop_snapshot', {});
  const business_id: string = shop.business.id;
  const [design, vendor] = [1, 2].map(() => crypto.randomUUID());
  const [{ id: staff }] = await send('staff?select=id', { business_id, name: 'Priya', role: 'salesperson', max_discount_percent: 10, active: true });
  await send('rpc/set_staff_pin', { p_staff: staff, p_pin: '3333' });
  await send('parties', { id: vendor, business_id, kind: 'vendor', name: 'Agra Footwear', state_code: '27' });
  await send('designs', { id: design, business_id, design_no: 'MJ-101', name: 'Velvet mojdi', category: 'mojdi', style: 'mojdi', colour_hex: '#7f1d1d', accent_hex: '#fde68a', tax_class: 'footwear', hsn: '6405', search_terms: '' });
  const received = new Date().toISOString().slice(0, 10);
  await send('rpc/receive_purchase', { p: {
    id: crypto.randomUUID(), business_id, location_id: shop.locations[0].id, kind: 'purchase', vendor_id: vendor, vendor_bill_no: 'V-1', received_on: received, freight: 0, packing: 0, other_charges: 0, gst: 0,
    lines: [{ design_id: design, size: '8', colour: 'Maroon', qty: 9, unit_cost: 50_000, list_price: 100_000, mrp: 120_000, floor_price: 75_000 }],
  } });

  const counter = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
  counter.on('dialog', (d) => void d.accept());
  await login(counter);
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await dialog(counter).getByLabel('Name').fill('Front counter');
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.keyboard.type('3333');
  await counter.goto('/#/shift');
  await counter.getByLabel('Number of ₹500 notes').fill('4');
  await counter.getByRole('button', { name: 'Open shift' }).click();

  await counter.goto('/#/vouchers');
  await counter.getByRole('button', { name: 'Sell a voucher' }).click();
  await dialog(counter).getByRole('button', { name: '₹500', exact: true }).click();
  await dialog(counter).getByLabel('Bought by').fill('Ravi');
  await dialog(counter).getByRole('button', { name: /Money taken/ }).click();
  await expect(dialog(counter)).toContainText('GIFT VOUCHER');
  const no = /GV\/\d{4}\/00000001/.exec(await dialog(counter).innerText())![0];
  await dialog(counter).getByRole('button', { name: 'Done' }).click();

  // The internet goes. Five pairs are taken off, one is sold, with an address.
  await counter.goto('/#/counter');
  await expect(counter.getByRole('button', { name: /Velvet mojdi/ }).first()).toBeVisible();
  await counter.context().setOffline(true);
  const add = async () => {
    await counter.getByRole('button', { name: /Velvet mojdi/ }).first().click();
    await dialog(counter).getByRole('button', { name: /^8/ }).click();
  };
  for (let i = 0; i < 5; i++) {
    await add();
    await counter.getByRole('button', { name: 'Remove item' }).click();
  }
  await add();
  await counter.getByLabel('Credit note, gift voucher or coupon').fill(no);
  await said(counter, 'Paid by the voucher');
  await counter.getByRole('button', { name: 'Home delivery' }).click();
  await dialog(counter).getByLabel('Name').fill('Gita');
  await dialog(counter).getByLabel('Mobile').fill('9810000077');
  await dialog(counter).getByLabel('Address').fill('12 Station Road');
  await dialog(counter).getByLabel('Delivery charge').fill('50');
  await dialog(counter).getByRole('button', { name: 'Keep the address' }).click();
  await counter.getByRole('button', { name: /Save bill/ }).click();
  await expect(dialog(counter)).toContainText('Gift voucher ₹500.00 + Cash ₹500.00');
  await counter.getByRole('button', { name: 'New bill' }).click();
  await counter.context().setOffline(false);

  // The owner on the phone: the delivery goes out, the voucher is empty, and there is something to ask
  const owner = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  owner.on('dialog', (d) => void d.accept());
  await login(owner);
  await owner.goto('/#/deliveries');
  const row = owner.getByRole('row').filter({ hasText: 'Gita' });
  await expect(row).toBeVisible({ timeout: 40_000 });
  await fits(owner);
  await row.getByRole('button').first().click();
  await dialog(owner).getByLabel('Who takes it').fill('Raju');
  await dialog(owner).getByRole('button', { name: 'Sent', exact: true }).click();
  await expect(dialog(owner)).toContainText('On the way');
  await dialog(owner).getByRole('button', { name: 'Delivered' }).click();
  await said(owner, 'Nothing is to be delivered.');
  await owner.goto('/#/vouchers');
  await expect(owner.getByRole('row').filter({ hasText: no })).toContainText('₹0.00');
  await fits(owner);
  await owner.goto('/#/watch');
  await expect(owner.getByRole('region', { name: 'Worth a question' })).toContainText('Priya: 5 pairs taken off before saving', { timeout: 40_000 });
  await fits(owner);
});
