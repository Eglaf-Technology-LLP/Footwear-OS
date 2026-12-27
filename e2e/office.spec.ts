import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** The owner's back office: accounts, GST, reports and backup. Each test makes its own bills. */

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
async function sell(page: Page, name: RegExp, size: RegExp, pay?: string, mobile?: string) {
  await page.goto('/#/counter');
  await page.getByRole('button', { name }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: size }).click();
  if (mobile) await page.getByPlaceholder('Customer mobile (for WhatsApp bill)').fill(mobile);
  if (pay) await page.getByRole('button', { name: pay, exact: true }).click();
  await page.getByRole('button', { name: /Save bill/ }).click();
  await page.getByRole('button', { name: 'New bill' }).click();
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
async function saved(page: Page, button: string): Promise<{ name: string; text: string }> {
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const file = await waiting;
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
}

test('accounts: pay rent, reverse it, balance the books, match the bank', async ({ page }) => {
  await page.goto('/#/accounts');
  await enterPin(page, '2222');
  await expect(page.getByText('Imran cannot open this page')).toBeVisible();
  await page.getByRole('button', { name: 'Imran' }).click();
  await enterPin(page, '1111');
  await openShift(page);
  await sell(page, /Kolhapuri chappal/, /^8/, 'UPI'); // ₹1,099

  await page.goto('/#/accounts');
  const amount = page.getByLabel(/^Amount/);
  await amount.fill('5000');
  await page.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText('The drawer should have only ₹2,000.00')).toBeVisible();
  await amount.fill('1500');
  await page.getByLabel('Note').fill('December');
  await page.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText('The drawer should have ₹500.00')).toBeVisible();

  await tab(page, 'Day book');
  await page.getByRole('button', { name: 'Reverse Rent: December' }).click();
  await page.getByLabel('What was wrong?').fill('Paid from home');
  await page.getByRole('button', { name: 'Reverse entry' }).click();
  await expect(page.getByRole('cell', { name: 'Reversed "Rent: December": Paid from home' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Reverse / })).toHaveCount(0);
  await tab(page, 'New entry');
  await expect(page.getByText('The drawer should have ₹2,000.00')).toBeVisible();

  await tab(page, 'Profit and loss');
  await expect(page.getByText('Net profit').locator('..')).toContainText('₹526.67'); // 1099 / 1.05 − 520
  await tab(page, 'Balance sheet');
  await expect(page.getByText('Both sides are equal.')).toBeVisible();

  await tab(page, 'Match bank');
  const today = await page.evaluate(() => new Date().toLocaleDateString('en-GB'));
  const paste = page.getByLabel('Or paste the rows here');
  await paste.fill('hello');
  await page.getByRole('button', { name: 'Match pasted rows' }).click();
  await expect(page.getByText(/No heading row found/)).toBeVisible();
  await paste.fill(`Date,Narration,Debit,Credit\n${today},UPI ok,,1099.00\n${today},UPI unknown,,700.00`);
  await page.getByRole('button', { name: 'Match pasted rows' }).click();
  await expect(page.getByRole('region', { name: 'Money came, but no bill or receipt has this amount' })).toContainText('UPI unknown');
  await expect(page.getByRole('region', { name: 'Matched', exact: true })).toContainText('UPI ok');

  await tab(page, 'Tally file');
  expect((await saved(page, '2. Entries file')).text).toContain('<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>');
});

test('GST: a B2B bill in GSTR-1 and as an e-invoice', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await openShift(page);
  await sell(page, /Kolhapuri chappal/, /^8/, 'Udhaar', '9811100003'); // Royal Shoe House
  await sell(page, /Polish and brush kit/, /^Free/);

  await page.goto('/#/gst');
  await expect(page.getByText('Your CA must check these files')).toBeVisible();
  await tab(page, 'B2B');
  await expect(page.getByRole('row', { name: /Royal Shoe House/ })).toContainText('₹1,046.67');
  await tab(page, 'Summary');
  const file = await saved(page, 'GSTR-1 JSON');
  expect(file.name).toMatch(/^GSTR1-27ABCDE1234F1Z5-\d{4}-\d{2}\.json$/);
  const json = JSON.parse(file.text);
  expect(json.b2b[0].inv[0]).toMatchObject({ val: 1099, pos: '27', itms: [{ itm_det: { rt: 5, txval: 1046.67 } }] });
  expect(json.b2cs[0]).toMatchObject({ sply_ty: 'INTRA', rt: 18 });
  expect(json.doc_issue.doc_det[0].docs[0]).toMatchObject({ totnum: 2, cancel: 0 });

  await tab(page, 'E-invoice and e-way');
  await page.getByRole('combobox', { name: /^Bill/ }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'E-invoice JSON' }).click();
  await expect(page.getByRole('alert')).toContainText('Customer: enter the 6-digit PIN code');
  for (const [who, pin] of [['Shop', '411001'], ['Customer', '400002']] as const) {
    await page.getByLabel(`${who} address`).fill('12 Main Bazaar');
    await page.getByLabel(`${who} town`).fill('Pune');
    await page.getByLabel(`${who} PIN code`).fill(pin);
  }
  const invoice = JSON.parse((await saved(page, 'E-invoice JSON')).text);
  expect(invoice[0]).toMatchObject({ Version: '1.1', BuyerDtls: { Pin: 400002 }, ValDtls: { TotInvVal: 1099 } });
});

test('reports: sales, a question, the closing message, and no profit for a manager', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await openShift(page);
  await sell(page, /Kolhapuri chappal/, /^8/);
  await page.goto('/#/reports');
  await tab(page, 'Sales');
  await expect(page.getByText('Sales, less returns').locator('..')).toContainText('₹1,099');
  await page.getByLabel('Show by').selectOption('category');
  await expect(page.getByRole('row', { name: /kolhapuri/i })).toContainText('₹1,099.00');
  await tab(page, 'Profit');
  await expect(page.getByText('Profit on pairs').locator('..')).toContainText('₹527');

  await tab(page, 'Ask a question');
  const box = page.getByLabel('In Hindi, Hinglish or English');
  await box.fill('Rakesh ne aaj kitna becha');
  await box.press('Enter');
  await expect(page.getByText(/Understood as: Sales by Rakesh for today/)).toBeVisible();
  await expect(page.getByText('₹1,099, 1 pair on 1 bill')).toBeVisible();
  await box.fill('Suresh ne kitna discount diya');
  await box.press('Enter');
  await expect(page.getByText(/Not understood\. I do not know "suresh"/)).toBeVisible();

  await tab(page, 'Closing message');
  await expect(page.getByText(/Sale: ₹1,099 \(1 bill, 1 pair\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Open in WhatsApp' }).click();
  await expect(page.getByText('Enter the 10-digit mobile number of the owner')).toBeVisible();

  await page.getByRole('button', { name: 'Rakesh' }).click();
  await enterPin(page, '2222');
  await expect(page.getByRole('tab', { name: 'Sales' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Profit' })).toHaveCount(0);
  await tab(page, 'Stock value and age');
  await expect(page.getByText('Value at selling price')).toBeVisible();
  await expect(page.getByText('At cost')).toHaveCount(0);
});

test('backup: save, refuse a damaged file, restore, undo', async ({ page }) => {
  await page.goto('/');
  await enterPin(page, '1111');
  await openShift(page);
  await sell(page, /Kolhapuri chappal/, /^8/);
  await page.goto('/#/backup');
  await expect(page.getByRole('status')).toContainText('No backup was ever saved');
  const { text } = await saved(page, 'Save backup file');
  await expect(page.getByRole('status')).toHaveCount(0);
  await sell(page, /Kolhapuri chappal/, /^9/);
  await expect(page.getByRole('button', { name: 'Demo', exact: true })).toBeVisible(); // synced, so storage is quiet

  await page.goto('/#/backup');
  const choose = (content: string) => page.getByLabel('Backup file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  const bills = () => page.evaluate(() => JSON.parse(localStorage.getItem('fos-data-v1')!).state.bills.length as number);
  await choose(text.slice(0, 5000));
  await expect(page.getByRole('alert')).toContainText('Nothing was changed');
  await choose(text.replace('Demo Footwear', 'Other Footwear'));
  await expect(page.getByRole('alert')).toContainText('damaged or was changed');
  expect(await bills()).toBe(2);

  const replace = async (title: string) => {
    const dialog = page.getByRole('dialog', { name: title });
    await expect(dialog.getByRole('button', { name: 'Replace everything' })).toBeDisabled();
    await dialog.getByLabel(/Type RESTORE/).fill('RESTORE');
    await dialog.getByRole('button', { name: 'Replace everything' }).click();
    await enterPin(page, '1111');
  };
  await choose(text);
  await expect(page.getByText('1 bill on this device is not in the file')).toBeVisible();
  await replace('Restore this backup?');
  expect(await bills()).toBe(1);
  await page.getByRole('button', { name: 'Undo the restore' }).click();
  await replace('Undo the restore');
  expect(await bills()).toBe(2);
});
