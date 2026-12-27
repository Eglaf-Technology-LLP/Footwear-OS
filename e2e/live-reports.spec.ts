import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** The report centre on the live app: the owner, a manager without cost and profit, and a counter that may not open it. */

test.use({ storageState: { cookies: [], origins: [] } });

const DATABASE = `http://localhost:${Number(process.env.PW_PORT ?? 4173) + 26}`;
const OWNER = 'reports@example.com';
const MANAGER = 'reports-manager@example.com';

async function login(page: Page, email: string) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
}
const open = async (page: Page, name: string) => {
  const back = page.getByRole('button', { name: 'All reports' });
  if (await back.count()) await back.click();
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
};
const total = (page: Page) => page.locator('tfoot tr');

/** Opens every report of the list, which must show a table and no trouble. */
async function openAll(page: Page, atLeast: number) {
  const names = await page.getByRole('main').locator('section li button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!));
  expect(names.length).toBeGreaterThan(atLeast);
  for (const name of names) {
    await open(page, name);
    await expect(page.getByRole('region', { name, exact: true }).locator('table'), name).toBeVisible();
    await expect(page.getByRole('main').getByRole('alert'), name).toHaveCount(0);
  }
}

test.setTimeout(120_000);
test('live: the owner and a manager open reports, a counter does not', async ({ browser, request }) => {
  const errors: string[] = [];
  const window = async () => {
    const page = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    return page;
  };
  const token = async (email: string) => (await (await request.post(`${DATABASE}/auth/v1/token?grant_type=password`, { data: { email, password: 'test-password' } })).json()).access_token as string;
  const sender = (key: string) => async (path: string, data: object) => {
    const answer = await request.post(`${DATABASE}/rest/v1/${path}`, { data, headers: { authorization: `Bearer ${key}` } });
    expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
    return answer.json().catch(() => null);
  };
  const send = sender(await token(OWNER));
  await send('rpc/create_business', { p_name: 'Mojdi House', p_legal_name: 'Mojdi LLP', p_state_code: '27', p_gstin: '27AAPFU0939F1ZV', p_owner_name: 'Asha' });
  const shop = await send('rpc/shop_snapshot', {});
  const business_id: string = shop.business.id;
  const [vendor, design, lot, buyer] = [1, 2, 3, 4].map(() => crypto.randomUUID());
  const [{ id: priya }] = await send('staff?select=id', { business_id, name: 'Priya', role: 'salesperson', max_discount_percent: 10, active: true });
  await send('rpc/set_staff_pin', { p_staff: priya, p_pin: '3333' });
  const [{ id: mohan }] = await send('staff?select=id', { business_id, name: 'Mohan', role: 'manager', max_discount_percent: 20, active: true });
  await send('parties', { id: vendor, business_id, kind: 'vendor', name: 'Agra Footwear' });
  await send('parties', { id: buyer, business_id, kind: 'customer', name: 'Sunita Verma', mobile: '9811100001', credit_limit: 900_000 });
  await send('designs', { id: design, business_id, design_no: 'MJ-101', name: 'Velvet mojdi', category: 'mojdi', style: 'mojdi', colour_hex: '#7f1d1d', accent_hex: '#fde68a', tax_class: 'footwear', hsn: '6405', search_terms: '' });
  await send('rpc/receive_purchase', { p: {
    id: lot, business_id, location_id: shop.locations[0].id, kind: 'purchase', vendor_id: vendor, vendor_bill_no: 'V-1', received_on: new Date().toISOString().slice(0, 10),
    freight: 0, packing: 0, other_charges: 0, gst: 0,
    lines: [{ design_id: design, size: '8', colour: 'Maroon', qty: 10, unit_cost: 50_000, list_price: 100_000, mrp: 120_000, floor_price: 60_000 }],
  } });
  await sender(await token(MANAGER))('rpc/redeem_invite', { p_code: (await send('rpc/invite_staff', { p_staff: mohan })).code });

  // A counter sells one pair by UPI and one on udhaar
  const counter = await window();
  await login(counter, OWNER);
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await counter.getByRole('dialog').getByLabel('Name').fill('Front counter');
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.keyboard.type('3333');
  await counter.goto('/#/shift');
  await counter.getByLabel('Number of ₹500 notes').fill('4');
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await counter.goto('/#/counter');
  for (const how of ['UPI', 'Udhaar']) {
    await counter.getByRole('button', { name: /Velvet mojdi MJ-101/ }).click();
    await counter.getByRole('dialog').getByRole('button', { name: /^8/ }).click();
    if (how === 'Udhaar') {
      await counter.getByPlaceholder('Customer mobile (for WhatsApp bill)').fill('9811100001');
      await expect(counter.getByText('Sunita Verma').first()).toBeVisible();
    }
    await counter.getByRole('button', { name: how, exact: true }).click();
    await counter.getByRole('button', { name: /Save bill/ }).click();
    await counter.getByRole('button', { name: 'New bill' }).click();
  }
  await expect(counter.getByRole('button', { name: /^(Online|Offline|Sending)/ })).toHaveText('Online');
  await counter.goto('/#/reports');
  await expect(counter.getByRole('tab', { name: 'All reports' })).toHaveCount(0);

  const owner = await window();
  await login(owner, OWNER);
  await expect(owner.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await owner.goto('/#/reports');
  await test.step('find a report, and open a bill from the register', async () => {
    await owner.getByLabel('Find a report').fill('register');
    await expect(owner.getByRole('button', { name: 'Busy hours' })).toHaveCount(0);
    await owner.getByLabel('Find a report').fill('');
    await open(owner, 'Sales register');
    await expect(total(owner)).toContainText('₹2,000.00');
    await owner.getByRole('row', { name: /Sunita Verma/ }).getByRole('button').click();
    const bill = owner.getByRole('dialog');
    await expect(bill).toContainText('MJ-101 Velvet mojdi, size 8, Maroon');
    await expect(bill).toContainText('Profit');
    await owner.screenshot({ path: 'test-results/report-bill.png' });
    await owner.keyboard.press('Escape');
    const waiting = owner.waitForEvent('download');
    await owner.getByRole('button', { name: 'CSV' }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toMatch(/^sales-register-\d{4}-\d\d-\d\d-to-/);
    expect(readFileSync(await file.path(), 'utf8')).toContain('Sunita Verma');
    await owner.screenshot({ path: 'test-results/report-register.png' });
  });
  await test.step('every report opens with an answer', async () => {
    await owner.getByRole('button', { name: 'All reports' }).click();
    await openAll(owner, 35);
  });
  await test.step('figures agree with each other', async () => {
    for (const name of ['Day-wise sales', 'Month-wise sales', 'Channel-wise sales', 'Top customers', 'New and returning customers']) {
      await open(owner, name);
      await expect(total(owner), name).toContainText('₹2,000.00');
    }
    await open(owner, 'Udhaar by age');
    await expect(owner.getByRole('row', { name: /Sunita Verma/ })).toContainText('₹1,000.00');
    await open(owner, 'What we owe vendors, by age');
    await expect(owner.getByRole('row', { name: /Agra Footwear/ })).toContainText('₹5,000.00');
    await open(owner, 'Item performance');
    await expect(owner.getByRole('row', { name: /Velvet mojdi/ })).toContainText('20%');
    await owner.screenshot({ path: 'test-results/report-items.png' });
    // A year of bills is asked in pieces, and more than that is refused
    await open(owner, 'Sales register');
    await owner.getByRole('button', { name: /^This year/ }).click();
    await expect(owner.getByText('A long period is not loaded again by itself.')).toBeVisible();
    await expect(total(owner)).toContainText('₹2,000.00');
    await owner.getByLabel('From date').fill('2020-01-01');
    await expect(owner.getByRole('alert')).toContainText('Choose at most 400 days');
    await owner.getByLabel('From date').fill('');
    await expect(owner.getByRole('main').getByRole('alert').first()).toContainText('Choose both dates');
    await open(owner, 'Day-wise sales');
    await owner.getByLabel('From date').fill('');
    await expect(owner.getByRole('main').getByRole('alert').first()).toContainText('Choose both dates');
  });

  await test.step('a manager sees no cost and no profit', async () => {
    const manager = await window();
    const answers: string[] = [];
    manager.on('response', async (r) => {
      if (/rpc\/(shop_papers|report_)/.test(r.url()) && r.request().method() === 'POST') answers.push(await r.text().catch(() => ''));
    });
    await login(manager, MANAGER);
    await expect(manager.getByRole('heading', { name: 'Everything, Mohan' })).toBeVisible();
    await manager.goto('/#/reports');
    await expect(manager.getByRole('button', { name: 'Sales register' })).toBeVisible();
    await expect(manager.getByRole('region', { name: 'Profit' })).toHaveCount(0);
    for (const name of ['Item performance', 'Vendor performance', 'Purchase register by lot', 'Salesperson performance', 'Sales register']) {
      await open(manager, name);
      await expect(manager.locator('tbody tr').first()).toBeVisible();
      await expect(manager.getByRole('columnheader', { name: /profit|margin|cost/i }), name).toHaveCount(0);
    }
    await expect(total(manager)).toContainText('₹2,000.00');
    await manager.getByRole('row', { name: /Sunita Verma/ }).getByRole('button').click();
    await expect(manager.getByRole('dialog')).toContainText('Velvet mojdi');
    await expect(manager.getByRole('dialog')).not.toContainText(/Profit|Cost/);
    expect(answers.length).toBeGreaterThan(3);
    expect(answers.join()).not.toMatch(/"(landed_)?cost"/);
  });
  expect(errors).toEqual([]);
});

test('demo: every report opens, by store too, and a manager gets no profit', async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [{ origin: baseURL!, localStorage: [{ name: 'fos-mode', value: 'demo' }] }] }, viewport: { width: 1366, height: 860 } })).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const pin = async (digits: string) => {
    const lock = page.getByRole('heading', { name: 'Who is at the counter?' });
    await expect(lock).toBeVisible();
    await page.keyboard.type(digits);
    await expect(lock).toHaveCount(0);
  };
  await page.goto('/#/shift');
  await pin('1111');
  await page.getByLabel('Number of ₹500 notes').fill('4');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await page.goto('/#/counter');
  await page.getByRole('button', { name: /Kolhapuri chappal/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^8/ }).click();
  await page.getByRole('button', { name: /Save bill/ }).click();
  await page.getByRole('button', { name: 'New bill' }).click();
  await page.goto('/#/reports');
  await openAll(page, 35);
  await open(page, 'Fast, slow and not selling');
  await page.screenshot({ path: 'test-results/report-speed.png' });
  await page.getByLabel('Speed').selectOption('Not selling');
  await expect(page.getByRole('row', { name: /Kolhapuri/ })).toHaveCount(0);
  await expect(page.getByRole('row', { name: /Zari groom mojdi/ })).toBeVisible();
  await open(page, 'Day-wise sales');
  await expect(total(page)).toContainText('₹1,099.00');
  await page.getByLabel('Store').selectOption({ label: 'Station Road Store' });
  await expect(page.getByText('Nothing in this period.')).toBeVisible();
  await page.getByRole('button', { name: 'Rakesh' }).click();
  await pin('2222');
  await page.goto('/#/reports');
  await expect(page.getByRole('region', { name: 'Sales', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Profit' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/report-list.png' });
  expect(errors).toEqual([]);
});
