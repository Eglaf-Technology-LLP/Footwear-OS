import { mkdtempSync, openSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import JsBarcode from 'jsbarcode';
import { makeTagCode } from '../src/domain/tagCode';

/**
 * A size that is not here, repairs, old stock, and tags read by the camera. The browser gets a film in place of a
 * camera: the tag of a Velvet wedding mojdi in size 8 is held up, taken away for a while, and held up again.
 */
function film(code: string): string {
  const out = {} as { encodings: { data: string }[] };
  JsBarcode(out, code, { format: 'CODE128C' });
  const bars = out.encodings.map((e) => e.data).join('');
  const [w, h, unit] = [640, 360, 3];
  const left = Math.round((w - bars.length * unit) / 2);
  const line = Buffer.alloc(w, 215);
  for (let x = 0; x < bars.length * unit; x++) if (bars[Math.floor(x / unit)] === '1') line[left + x] = 45;
  const plain = Buffer.alloc(w, 215);
  const colour = Buffer.alloc((w * h) / 2, 128);
  const frame = (tag: boolean) => Buffer.concat([Buffer.from('FRAME\n'), ...Array.from({ length: h }, (_, y) => (tag && y > 120 && y < 240 ? line : plain)), colour]);
  const file = join(mkdtempSync(join(tmpdir(), 'tag-')), 'camera.y4m');
  const f = openSync(file, 'w');
  writeSync(f, `YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`);
  // 3 seconds with the tag, 3 without: longer than the 1.5 seconds after which the same tag counts again.
  for (let i = 0; i < 60; i++) writeSync(f, frame(i < 30));
  return file;
}

test.use({
  actionTimeout: 8_000,
  permissions: ['camera'],
  launchOptions: {
    ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${film(makeTagCode(1003, 1))}`],
  },
});

async function person(page: Page, pin: string, current?: string) {
  if (current) await page.getByRole('button', { name: current, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}
const dialog = (page: Page) => page.getByRole('dialog');

test('the camera reads tags for the bill, the count and a delivery', async ({ page }) => {
  await page.goto('/#/counter');
  await person(page, '2222');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(dialog(page).getByText('Velvet wedding mojdi Maroon size 8')).toBeVisible({ timeout: 15_000 });
  await expect(dialog(page).getByText('1 scanned')).toBeVisible();
  // Held still it is one pair; taken away and brought back it is another
  await expect(dialog(page).getByText('2 scanned')).toBeVisible({ timeout: 15_000 });
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('2 item(s)')).toBeVisible();

  await page.goto('/#/count');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(dialog(page).getByText('1 scanned')).toBeVisible({ timeout: 15_000 });
  await dialog(page).getByRole('button', { name: 'One more of this' }).click();
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(/^1 sizes, [23] pairs counted$/)).toBeVisible();

  await page.goto('/#/stock-in');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(dialog(page).getByText('1 scanned')).toBeVisible({ timeout: 15_000 });
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('region', { name: 'Velvet wedding mojdi' }).getByText(/^[12] pairs$/)).toBeVisible();
});

test('a missed size is noted, reaches buying, and the person is told', async ({ page }) => {
  await page.goto('/#/counter');
  await person(page, '2222');
  const search = page.getByPlaceholder(/Search "mojdi kaali 8"/);
  // A size that was never bought
  await search.fill('SD-501');
  await page.getByRole('button', { name: /Daily wear sandal/ }).click();
  await dialog(page).getByRole('button', { name: 'Another size was asked for' }).click();
  await dialog(page).getByLabel('Size').fill('13');
  await dialog(page).getByRole('button', { name: 'Note: it was not here' }).click();
  await expect(page.getByText('Daily wear sandal size 13: noted as not here')).toBeVisible();
  // Nothing like it in the list
  await search.fill('sports white');
  await page.getByRole('button', { name: 'We do not have it: note it' }).click();
  await expect(dialog(page).getByLabel('What was asked for')).toHaveValue('sports white');
  await dialog(page).getByRole('button', { name: 'Note: it was not here' }).click();

  // All pairs of size 8 are on the bill: now it is missing
  await search.fill('velvet');
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: /Velvet wedding mojdi/ }).first().click();
    await dialog(page).getByRole('button', { name: /^8/ }).click();
  }
  await page.getByRole('button', { name: /Velvet wedding mojdi/ }).first().click();
  await dialog(page).getByRole('button', { name: /^8.*note it/ }).click();
  await expect(dialog(page)).toContainText('Velvet wedding mojdi Maroon size 8');
  await expect(dialog(page).getByRole('region', { name: 'Like it, in this size' }).getByRole('button').first()).toBeVisible();
  await dialog(page).getByLabel('Mobile').fill('9810000001');
  await dialog(page).getByLabel('Name').fill('Ravi');
  await page.screenshot({ path: 'docs/screenshots/60-size-not-here.png' });
  await dialog(page).getByRole('button', { name: 'Note it and tell them later' }).click();
  // The bill is put away, so the pairs are free again and Ravi can be told
  await page.getByRole('button', { name: /^Clear/ }).click();
  await page.getByRole('button', { name: /1 to tell/ }).click();
  const link = page.getByRole('link', { name: 'Tell on WhatsApp' });
  await expect(link).toHaveAttribute('href', /wa\.me\/919810000001\?text=Namaste%20Ravi/);
  await link.evaluate((a) => a.setAttribute('href', 'about:blank'));
  await link.click();
  await page.bringToFront();
  await expect(page.getByRole('region', { name: 'Told, not bought yet' })).toContainText('Ravi');
  await page.screenshot({ path: 'docs/screenshots/61-whom-to-tell.png' });
  await page.getByRole('tab', { name: 'What was missed' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'sports white' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Velvet wedding mojdi' })).toContainText('8');
  await page.screenshot({ path: 'docs/screenshots/62-missed-sizes.png' });
  await page.goto('/#/reorder');
  await expect(page.getByText(/1 more asked for when there was none/).first()).toBeVisible();
  await page.goto('/#/missed');
  await page.getByRole('button', { name: 'Bought' }).click();
  await expect(page.getByText('No one waits for a size.')).toBeVisible();
});

test('a pair comes for repair and goes back, and its cash is in the drawer', async ({ page }) => {
  await page.goto('/#/shift');
  await person(page, '2222');
  await page.getByLabel('Number of ₹500 notes').fill('4');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await expect(page.getByText(/Shift opened/)).toBeVisible();
  await page.goto('/#/counter');
  await page.getByRole('button', { name: /Kolhapuri chappal/ }).first().click();
  await dialog(page).getByRole('button', { name: /^8/ }).click();
  await page.getByPlaceholder('Customer mobile (for WhatsApp bill)').fill('9811100002');
  await page.getByRole('button', { name: /Save bill/ }).click();
  await page.getByRole('button', { name: 'New bill' }).click();
  await page.goto('/#/bills');
  await page.getByRole('button', { name: 'Repair' }).click();
  await expect(dialog(page)).toContainText(/Kolhapuri chappal.*size 8/);
  await expect(dialog(page).getByLabel('Mobile')).toHaveValue('9811100002');
  await dialog(page).getByLabel('Problem').selectOption({ label: 'Strap or buckle broke' });
  await dialog(page).getByLabel(/^Charge/).fill('50');
  await dialog(page).getByLabel('Photo of the pair').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await expect(dialog(page).getByAltText('The pair')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Make the slip' }).click();
  await expect(dialog(page)).toContainText(/Slip REP\/\d{4}\/0000001/);
  await dialog(page).getByLabel('Who repairs it').fill('Ramu mochi');
  await dialog(page).getByRole('button', { name: 'Sent' }).click();
  await expect(dialog(page)).toContainText('Being repaired');
  await page.screenshot({ path: 'docs/screenshots/63-repair-slip.png' });
  await dialog(page).getByRole('button', { name: 'It is ready' }).click();
  await expect(dialog(page).getByRole('link', { name: 'Tell: it is ready' })).toHaveAttribute('href', /wa\.me\/919811100002/);
  await dialog(page).getByRole('button', { name: 'Given back' }).click();
  await expect(page.getByText('No pair is here for repair.')).toBeVisible();
  await page.getByRole('tab', { name: 'Which goods fail' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Strap or buckle broke' })).toBeVisible();
  await page.goto('/#/shift');
  await expect(page.getByText(/Repair REP/)).toBeVisible();
});

test('the owner lowers the price of old stock, never below the floor', async ({ page }) => {
  await page.goto('/#/clearance');
  await person(page, '1111');
  await page.getByLabel('Step 1: after days').fill('1');
  await page.getByLabel('Step 2: after days').fill('');
  await page.getByLabel('Step 3: after days').fill('');
  const button = page.getByRole('button', { name: 'Lower these prices' });
  await expect(button).toBeEnabled();
  await page.screenshot({ path: 'docs/screenshots/64-clear-old-stock.png' });
  await button.click();
  await dialog(page).getByRole('button', { name: /^Yes, lower/ }).click();
  await expect(page.getByText(/prices are lower now/)).toBeVisible();
  // Counted from the first price: nothing goes down a second time
  await expect(page.getByText('No old pairs whose price can go lower.')).toBeVisible();
  await page.goto('/#/price-change');
  await expect(page.getByRole('button', { name: /Old stock: 10% off after 1 days/ })).toBeVisible();
});
