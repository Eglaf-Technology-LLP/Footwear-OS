import { expect, test, type Page } from '@playwright/test';

/**
 * Missed sizes, repairs and old stock on the live app: the counter notes, the office sees. The shop is this
 * test's own: every e-mail is another shop.
 */

test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 10_000 });

const DATABASE = `http://localhost:${Number(process.env.PW_PORT ?? 4173) + 26}`;
const EMAIL = 'care@example.com';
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

test('live: a size is missed, comes, and the person is told; a pair is repaired; old stock goes down', async ({ browser, request }) => {
  const { access_token: token } = await (await request.post(`${DATABASE}/auth/v1/token?grant_type=password`, { data: { email: EMAIL, password: 'test-password' } })).json();
  const send = async (path: string, data: object) => {
    const answer = await request.post(`${DATABASE}/rest/v1/${path}`, { data, headers: { authorization: `Bearer ${token}` } });
    expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
    return answer.json().catch(() => null);
  };
  await send('rpc/create_business', { p_name: 'Mojdi House', p_legal_name: 'Mojdi LLP', p_state_code: '27', p_gstin: '27AAPFU0939F1ZV', p_owner_name: 'Asha' });
  const shop = await send('rpc/shop_snapshot', {});
  const business_id: string = shop.business.id;
  const [design, other, vendor] = [1, 2, 3].map(() => crypto.randomUUID());
  const [{ id: staff }] = await send('staff?select=id', { business_id, name: 'Priya', role: 'salesperson', max_discount_percent: 10, active: true });
  await send('rpc/set_staff_pin', { p_staff: staff, p_pin: '3333' });
  await send('parties', { id: vendor, business_id, kind: 'vendor', name: 'Agra Footwear', state_code: '27' });
  for (const [id, no, name] of [[design, 'MJ-101', 'Velvet mojdi'], [other, 'MJ-102', 'Silk mojdi']]) {
    await send('designs', { id, business_id, design_no: no, name, category: 'mojdi', style: 'mojdi', colour_hex: '#7f1d1d', accent_hex: '#fde68a', tax_class: 'footwear', hsn: '6405', search_terms: '' });
  }
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const receive = (received: string, no: string, lines: [string, string, number][]) => send('rpc/receive_purchase', { p: {
    id: crypto.randomUUID(), business_id, location_id: shop.locations[0].id, kind: 'purchase', vendor_id: vendor, vendor_bill_no: no, received_on: received, freight: 0, packing: 0, other_charges: 0, gst: 0,
    lines: lines.map(([design_id, size, qty]) => ({ design_id, size, colour: 'Maroon', qty, unit_cost: 50_000, list_price: 100_000, mrp: 120_000, floor_price: 75_000 })),
  } });
  await receive(day(1), 'V-1', [[design!, '8', 1]]);
  await receive(day(200), 'V-0', [[other!, '8', 3]]);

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
  await counter.goto('/#/counter');
  await counter.getByRole('button', { name: /Velvet mojdi/ }).first().click();
  await dialog(counter).getByRole('button', { name: /^8/ }).click();
  await counter.getByPlaceholder('Customer mobile (for WhatsApp bill)').fill('9811100002');
  await counter.getByRole('button', { name: /Save bill/ }).click();
  await counter.getByRole('button', { name: 'New bill' }).click();

  // The last pair is sold, and the internet goes. The next customer wants it too.
  await expect(counter.getByRole('button', { name: /Velvet mojdi/ }).first()).toContainText('Sold out');
  await counter.context().setOffline(true);
  await counter.getByRole('button', { name: /Velvet mojdi/ }).first().click();
  await dialog(counter).getByRole('button', { name: /^8.*note it/ }).click();
  await expect(dialog(counter).getByRole('button', { name: /Silk mojdi/ })).toBeVisible();
  await dialog(counter).getByLabel('Mobile').fill('9810000001');
  await dialog(counter).getByLabel('Name').fill('Ravi');
  await dialog(counter).getByRole('button', { name: 'Note it and tell them later' }).click();
  await counter.goto('/#/missed');
  await said(counter, /1 noted on this device and not sent yet/);
  await said(counter, 'Still waiting');
  await counter.context().setOffline(false);
  await expect(counter.getByText(/not sent yet/)).toHaveCount(0, { timeout: 40_000 });

  // New pairs come: the counter is told by itself
  await receive(day(0), 'V-2', [[design!, '8', 5]]);
  await counter.goto('/#/counter');
  await counter.getByRole('button', { name: /1 to tell/ }).click({ timeout: 40_000 });
  await expect(counter.getByRole('link', { name: 'Tell on WhatsApp' })).toHaveAttribute('href', /wa\.me\/919810000001/);
  await counter.getByRole('button', { name: 'Bought' }).click();
  await said(counter, 'No one waits for a size.');

  // The pair that was sold comes back with a torn strap
  await counter.goto('/#/repairs');
  await counter.getByRole('button', { name: 'Take a pair' }).click();
  await dialog(counter).getByLabel('Bill number, mobile or tag').fill('9811100002');
  await dialog(counter).getByRole('button', { name: /Velvet mojdi/ }).click();
  await dialog(counter).getByLabel('Problem').selectOption({ label: 'Strap or buckle broke' });
  await dialog(counter).getByRole('button', { name: 'Make the slip' }).click();
  await expect(dialog(counter)).toContainText(/Slip REP\/\d{4}\/0000001/);
  await expect(dialog(counter)).toContainText('of Agra Footwear');

  // The owner on the phone: what was missed, whose goods fail, and lower prices for old pairs
  const owner = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await login(owner);
  await owner.goto('/#/missed');
  await owner.getByRole('tab', { name: 'What was missed' }).click();
  await expect(owner.getByRole('row').filter({ hasText: 'Velvet mojdi' })).toBeVisible();
  await fits(owner);
  await owner.goto('/#/repairs');
  await owner.getByRole('tab', { name: 'Which goods fail' }).click();
  await expect(owner.getByRole('row').filter({ hasText: 'Agra Footwear' })).toContainText('Strap or buckle broke');
  await fits(owner);
  await owner.goto('/#/clearance');
  const old = owner.getByRole('row').filter({ hasText: 'Silk mojdi' });
  await expect(old).toContainText('₹750.00'); // 30% off would be ₹699, under the floor
  await expect(old).toContainText('Stopped at the floor');
  await fits(owner);
  await owner.getByRole('button', { name: 'Lower these prices' }).click();
  await dialog(owner).getByRole('button', { name: 'Yes, lower 1' }).click();
  await said(owner, '1 price is lower now');
  await said(owner, 'No old pairs whose price can go lower.');
});
