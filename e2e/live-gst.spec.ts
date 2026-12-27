import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Expense bills, GSTR-3B, GSTR-2B and closing a month on the live app, clicked through by the owner of a shop of its own. */

test.use({ storageState: { cookies: [], origins: [] } });

const DATABASE = `http://localhost:${Number(process.env.PW_PORT ?? 4173) + 26}`;
const EMAIL = 'gst@example.com';
const GSTIN = '27AAPFU0939F1ZV';
const VENDOR = '27AAACR5055K1Z7';

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
const said = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test.setTimeout(90_000);
test('live: the owner enters expense bills, reads GSTR-3B, matches GSTR-2B and closes a month', async ({ page, request }) => {
  const { access_token: token } = await (await request.post(`${DATABASE}/auth/v1/token?grant_type=password`, { data: { email: EMAIL, password: 'test-password' } })).json();
  const send = async (path: string, data: object) => {
    const answer = await request.post(`${DATABASE}/rest/v1/${path}`, { data, headers: { authorization: `Bearer ${token}` } });
    expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
    return answer.json().catch(() => null);
  };
  await send('rpc/create_business', { p_name: 'Mojdi House', p_legal_name: 'Mojdi LLP', p_state_code: '27', p_gstin: GSTIN, p_owner_name: 'Asha' });

  await page.goto('/');
  await page.getByLabel('E-mail').fill(EMAIL);
  await page.getByLabel('Password').fill('test-password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();

  // An expense bill of last month, from a vendor who is new
  const now = new Date();
  const old = new Date(now.getFullYear(), now.getMonth() - 1, 5, 12);
  const month = day(old).slice(0, 7);
  await page.goto('/#/accounts');
  await tab(page, 'Expense bills');
  await page.getByRole('button', { name: 'New vendor' }).click();
  await page.getByLabel('Name of the vendor').fill('City Power');
  await page.getByLabel('GSTIN of the vendor').fill(VENDOR);
  await page.getByLabel('What for').selectOption('electricity');
  await page.getByLabel('Bill number').fill('E-101');
  await page.getByLabel('Bill date').fill(day(old));
  await page.getByLabel('Date in the books').fill(day(old));
  await page.getByLabel('Amount without GST').fill('1000');
  await expect(page.getByLabel('GST on the bill')).toHaveValue('180');
  await expect(page.getByLabel('Take this GST as credit')).toBeChecked();
  await page.getByRole('button', { name: 'Save expense bill' }).click();
  await said(page, 'Expense bill saved');
  await expect(page.getByRole('button', { name: 'Reverse bill E-101 of City Power' })).toBeVisible();

  await page.goto('/#/gst');
  await page.getByLabel('Month').fill(month);
  await tab(page, 'GSTR-3B');
  await expect(page.getByRole('row', { name: /4 \(C\)/ })).toContainText('₹90.00');
  await tab(page, 'Purchase register');
  await expect(page.getByRole('row', { name: /E-101/ })).toContainText('City Power');

  // GSTR-2B with this bill and one we do not have
  await tab(page, 'GSTR-2B match');
  await said(page, /a real file of the portal has not been tried/);
  const [y, m] = month.split('-');
  const inv = (inum: string, txval: number, tax: number) => ({ inum, typ: 'R', dt: `05-${m}-${y}`, val: txval + 2 * tax, txval, igst: 0, cgst: tax, sgst: tax, cess: 0, pos: '27', rev: 'N', itcavl: 'Y', rsn: '' });
  await page.getByLabel('GSTR-2B file').setInputFiles({
    name: '2b.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ data: { gstin: GSTIN, rtnprd: `${m}${y}`, version: '4.0', gendt: `14-${m}-${y}`, docdata: { b2b: [{ ctin: VENDOR, trdnm: 'CITY POWER', inv: [inv('E/0101', 1000, 90), inv('E-102', 500, 45)] }] } } })),
  });
  await said(page, '2 lines read');
  await expect(page.getByRole('row', { name: /E\/0101/ })).toContainText('Matched');
  await expect(page.getByRole('row', { name: /E-102/ })).toContainText('Only in GSTR-2B');

  await tab(page, 'GSTR-3B');
  await page.getByRole('button', { name: 'Keep this return as filed' }).click();
  await said(page, /The books still say the same/);
  await tab(page, 'Year and CA pack');
  await said(page, 'Return as filed');
  await page.getByRole('button', { name: 'Prepare CA pack' }).click();
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CA pack' }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe(`ca-pack-${GSTIN}-${month}.xlsx`);
  expect(readFileSync(await file.path()).subarray(0, 2).toString()).toBe('PK');
  await tab(page, 'Dates and setup');
  await said(page, 'GSTR-1');

  // The month is filed: nothing more goes into it
  await page.goto('/#/accounts');
  await tab(page, 'Close a month');
  await page.getByLabel(/All counters are online/).check();
  await page.getByRole('button', { name: 'Close month' }).click();
  await said(page, /Closed up to the end of/);
  await tab(page, 'New entry');
  await page.getByLabel('Paid from').selectOption('bank');
  await page.getByLabel(/^Amount/).fill('500');
  await page.getByLabel('Date').fill(day(old));
  await page.getByRole('button', { name: 'Save entry' }).click();
  await said(page, /that month is closed/);
});
