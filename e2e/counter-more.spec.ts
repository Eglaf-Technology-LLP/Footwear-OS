import { expect, test, type Page } from '@playwright/test';

/** Finding goods fast, several bills at once, the customer's screen, vouchers, delivery, many ways to pay, and what the owner sees. */

test.use({ actionTimeout: 8_000 });

const dialog = (page: Page) => page.getByRole('dialog');
const said = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
const mobile = (page: Page) => page.getByPlaceholder('Customer mobile (for WhatsApp bill)');
async function person(page: Page, pin: string, current?: string) {
  if (current) await page.getByRole('button', { name: current, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}
async function openShop(page: Page, pin = '1111') {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/#/shift');
  await person(page, pin);
  await page.getByLabel('Number of ₹500 notes').fill('4');
  await page.getByRole('button', { name: 'Open shift' }).click();
  await said(page, /Shift opened/);
  await page.goto('/#/counter');
}
async function pick(page: Page, item: RegExp, size: RegExp) {
  await page.getByRole('button', { name: item }).last().click();
  await dialog(page).getByRole('button', { name: size }).first().click();
}
async function save(page: Page) {
  await page.getByRole('button', { name: /Save bill/ }).click();
  await expect(dialog(page)).toContainText('TOTAL');
}
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test('goods are found by size, colour and price; best sellers and care goods are one tap away', async ({ page }) => {
  await openShop(page);
  const grid = page.getByRole('button', { name: /pairs|Sold out/ });
  const all = await grid.count();
  await page.getByRole('button', { name: 'Only size 8', exact: true }).click();
  await expect.poll(() => grid.count()).toBeLessThan(all);
  // One tap is enough now, because the size is known
  await page.getByRole('button', { name: /Velvet wedding mojdi/ }).first().click();
  await said(page, /Velvet wedding mojdi.*size 8 is on the bill/);
  await said(page, '1 item(s)');
  await page.getByRole('button', { name: 'Colour, price' }).click();
  await page.getByRole('textbox', { name: /Search/ }).blur();
  await page.screenshot({ path: 'docs/screenshots/67-find-by-size.png' });
  await page.getByLabel('Price', { exact: true }).selectOption({ label: 'Up to ₹500' });
  await expect(page.getByRole('button', { name: /Velvet wedding mojdi/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all again' }).click();

  const too = page.getByRole('region', { name: 'Show this too' });
  await too.getByRole('button').first().click();
  await said(page, '2 item(s)');
  await save(page);
  await page.getByRole('button', { name: 'New bill' }).click();
  const best = page.getByRole('region', { name: 'Sells most' });
  await expect(best.getByRole('button', { name: /Velvet wedding mojdi/ })).toBeVisible();
  await best.getByRole('button', { name: /Velvet wedding mojdi/ }).click();
  await said(page, '1 item(s)');
});

test('three customers at once, and pairs out to show', async ({ page }) => {
  await openShop(page);
  const bills = page.getByRole('group', { name: 'Open bills' });
  await pick(page, /Velvet wedding mojdi/, /^8/);
  await page.getByRole('button', { name: 'Next customer' }).click();
  await pick(page, /Kolhapuri chappal/, /^8/);
  await pick(page, /Kolhapuri chappal/, /^9/);
  await page.keyboard.press('Alt+h');
  await pick(page, /Velvet wedding mojdi/, /^7/);
  await mobile(page).fill('9810000009');
  await expect(bills.getByRole('button', { name: /pair\(s\)/ })).toHaveCount(2);
  await page.screenshot({ path: 'docs/screenshots/68-bills-side-by-side.png' });
  await bills.getByRole('button', { name: /2 pair\(s\)/ }).click();
  await said(page, '2 item(s)');
  await page.keyboard.press('Alt+t');
  await expect(mobile(page)).toHaveValue('9810000009');

  await page.getByRole('button', { name: /Kolhapuri chappal/ }).last().click();
  await dialog(page).getByLabel('Only take out to show').check();
  await dialog(page).getByRole('button', { name: /^9/ }).click();
  await dialog(page).getByRole('button', { name: /^8/ }).click();
  await expect(dialog(page).getByText('1 out to show').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '2 out to show' }).click();
  await dialog(page).getByRole('button', { name: /^Put on the bill: .*9/ }).click();
  await dialog(page).getByRole('button', { name: /^Back in the box: .*8/ }).click();
  await said(page, /No pair is out/);
  await page.keyboard.press('Escape');
  await said(page, '2 item(s)');
});

test('a tablet gets big buttons and a number pad, and the customer has a screen of their own', async ({ page, context }) => {
  await openShop(page);
  await page.getByRole('button', { name: 'This counter' }).click();
  await dialog(page).getByLabel(/Big buttons/).check();
  const [screen] = await Promise.all([context.waitForEvent('page'), dialog(page).getByRole('button', { name: 'Open the customer screen' }).click()]);
  await expect(screen.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await page.keyboard.press('Escape');
  await pick(page, /Velvet wedding mojdi/, /^8/);
  await expect(screen.getByText('Velvet wedding mojdi')).toBeVisible();
  await page.getByTitle('Change price').click();
  await dialog(page).getByRole('button', { name: '−5%' }).click();
  await dialog(page).getByRole('button', { name: 'Use this price' }).click();
  await expect(screen.getByText(/You save/)).toBeVisible();
  await page.getByRole('button', { name: 'UPI', exact: true }).click();
  await expect(screen.getByAltText('UPI QR code')).toBeVisible();
  await screen.setViewportSize({ width: 1024, height: 700 });
  await screen.screenshot({ path: 'docs/screenshots/69-customer-screen.png' });
  // Nothing about cost or people is there
  await expect(screen.getByText(/Margin|Floor|Lot/)).toHaveCount(0);

  await mobile(page).click();
  const pad = page.getByRole('group', { name: 'Number pad' });
  for (const k of '9810000007') await pad.getByRole('button', { name: k, exact: true }).click();
  await expect(mobile(page)).toHaveValue('9810000007');
  await pad.getByRole('button', { name: 'Remove one digit' }).click();
  await pad.getByRole('button', { name: '8', exact: true }).click();
  await page.screenshot({ path: 'docs/screenshots/70-number-pad.png' });
  await pad.getByRole('button', { name: 'Done' }).click();
  await expect(pad).toHaveCount(0);
  await expect(mobile(page)).toHaveValue('9810000008');
  await save(page);
  await expect(screen.getByRole('heading', { name: 'Thank you!' })).toBeVisible();
});

test('a voucher, a coupon and a combo; the bill is paid in many ways and goes home in Hindi', async ({ page }) => {
  await openShop(page);
  await page.goto('/#/offers');
  for (const [name, kind, code] of [['Two for less', 'bundle', ''], ['Eid', 'percent', 'EID10']] as const) {
    await page.getByRole('button', { name: 'New offer' }).click();
    await dialog(page).getByLabel('Name on the bill').fill(name);
    await dialog(page).getByRole('combobox').selectOption(kind);
    if (kind === 'bundle') await dialog(page).getByLabel('Price together').fill('2000');
    if (code) await dialog(page).getByLabel(/Coupon code/).fill(code);
    await dialog(page).getByRole('button', { name: 'Save offer' }).click();
    await expect(page.getByRole('row').filter({ hasText: name })).toContainText(code || '2 pairs for ₹2,000');
  }

  await page.goto('/#/vouchers');
  await page.getByRole('button', { name: 'Sell a voucher' }).click();
  await dialog(page).getByRole('button', { name: '₹500', exact: true }).click();
  await dialog(page).getByLabel('Bought by').fill('Ravi');
  await dialog(page).getByRole('button', { name: /Money taken/ }).click();
  await expect(dialog(page)).toContainText('GIFT VOUCHER');
  const no = /GV\/\d{4}\/00000001/.exec(await dialog(page).innerText())![0];
  await page.screenshot({ path: 'docs/screenshots/71-gift-voucher.png' });
  await dialog(page).getByRole('button', { name: 'Done' }).click();

  await page.goto('/#/counter');
  await pick(page, /Kolhapuri chappal/, /^8/);
  await said(page, /1 more pair\(s\) for the offer Two for less/);
  await pick(page, /Kolhapuri chappal/, /^9/);
  await page.getByRole('button', { name: /Two for less: ₹.* off/ }).click();
  await said(page, /Two for less applied/);
  const box = page.getByLabel('Credit note, gift voucher or coupon');
  // The offer with a code is there only for who says it
  await expect(page.getByRole('button', { name: /^Eid/ })).toHaveCount(0);
  await pick(page, /Velvet wedding mojdi/, /^8/);
  await box.fill('eid10');
  await page.getByRole('button', { name: /^Eid: ₹.* off/ }).click();
  await said(page, /Eid applied/);
  await box.fill(no);
  await said(page, '₹500.00 left');

  await mobile(page).fill('9810000077');
  await page.getByLabel('Customer name').fill('Gita');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.getByRole('button', { name: 'Home delivery' }).click();
  await expect(dialog(page).getByLabel('Name')).toHaveValue('Gita');
  await dialog(page).getByLabel('Address').fill('12 Station Road, Surat');
  await dialog(page).getByLabel('Delivery charge').fill('50');
  await dialog(page).getByRole('button', { name: 'Keep the address' }).click();

  await page.getByRole('button', { name: 'Many ways' }).click();
  const ways = page.getByRole('group', { name: 'Paid in many ways' });
  await expect(page.getByRole('button', { name: /Save bill/ })).toBeDisabled();
  await ways.getByLabel('Cash part').fill('300');
  await ways.getByLabel('Card part').fill('200');
  await ways.getByRole('button', { name: 'UPI ₹' }).click();
  await said(page, 'All parts are in');
  await page.screenshot({ path: 'docs/screenshots/72-many-ways.png' });
  await save(page);
  await dialog(page).getByRole('button', { name: 'हिन्दी' }).click();
  await expect(dialog(page)).toContainText('कर बिल (TAX INVOICE)');
  await expect(dialog(page)).toContainText('गिफ़्ट वाउचर ₹500.00 + नकद ₹300.00 + UPI');
  await expect(dialog(page)).toContainText('12 Station Road, Surat');
  await expect(dialog(page).getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', new RegExp(encodeURIComponent('धन्यवाद')));
  await page.screenshot({ path: 'docs/screenshots/73-bill-in-hindi.png' });
  await page.getByRole('button', { name: 'New bill' }).click();

  // The card of the customer knows the language and the pairs
  await mobile(page).fill('9810000077');
  await page.getByRole('button', { name: 'Customer card' }).click();
  await expect(dialog(page).getByRole('button', { name: 'हिन्दी' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog(page).getByRole('region', { name: 'Bought before' }).getByRole('listitem')).toHaveCount(3);
  await page.screenshot({ path: 'docs/screenshots/74-customer-card.png' });
  await page.keyboard.press('Escape');

  await page.goto('/#/deliveries');
  await page.getByRole('row').filter({ hasText: 'Gita' }).getByRole('button').first().click();
  await dialog(page).getByLabel('Who takes it').fill('Raju');
  await dialog(page).getByRole('button', { name: 'Sent', exact: true }).click();
  await expect(dialog(page)).toContainText('On the way');
  await page.screenshot({ path: 'docs/screenshots/75-delivery.png' });
  await dialog(page).getByRole('button', { name: 'Delivered' }).click();
  await page.goto('/#/shift');
  await said(page, /Delivery charge, bill/);
});

test('the owner sees what was taken off, and a person sees the own target', async ({ page }) => {
  await openShop(page);
  await page.goto('/#/team');
  await page.getByRole('tab', { name: /Target/ }).click();
  await page.getByRole('textbox', { name: /Priya/ }).fill('50000');
  await page.getByRole('button', { name: 'Set target of Priya' }).click();
  await page.goto('/#/counter');
  await person(page, '3333', (await page.getByTitle('Change salesperson').first().innerText()).trim());
  await expect(page.getByRole('region', { name: 'Target of this month' })).toContainText('₹50,000 left');
  for (let i = 0; i < 5; i++) {
    await pick(page, /Velvet wedding mojdi/, /^7/);
    await page.getByRole('button', { name: 'Remove item' }).click();
  }
  await person(page, '1111', 'Priya');
  await page.goto('/#/watch');
  await expect(page.getByRole('region', { name: 'Worth a question' })).toContainText('Priya: 5 pairs taken off before saving');
  await page.screenshot({ path: 'docs/screenshots/76-unusual-activity.png' });
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Unusual activity today: 1 person' }).click();
  await expect(page.getByRole('heading', { name: 'Unusual activity' })).toBeVisible();
});

test('a size that is out here but in the godown is asked for from the counter', async ({ page }) => {
  await openShop(page);
  // Every pair of size 6 goes to the godown
  await page.goto('/#/transfers');
  await page.getByRole('tab', { name: 'Find a size' }).click();
  await page.getByLabel('Find a size', { exact: true }).fill('velvet');
  await page.getByRole('button', { name: /Velvet wedding mojdi/ }).click();
  await page.getByRole('row', { name: /Main Bazaar Store/ }).getByRole('button', { name: 'Move from here' }).click();
  await page.getByLabel('To', { exact: true }).selectOption('loc-godown');
  await page.getByLabel('Pairs needed size 6').fill('4');
  await page.getByRole('button', { name: 'Save transfer' }).click();
  await page.getByRole('button', { name: 'Fill all' }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByLabel('Pairs received size 6').fill('4');
  await page.getByRole('button', { name: 'Receive', exact: true }).click();

  await page.goto('/#/counter');
  await page.getByRole('button', { name: /Velvet wedding mojdi/ }).last().click();
  await expect(dialog(page)).toContainText('Godown: 4');
  await dialog(page).getByRole('button', { name: /^6.*note it/ }).click();
  const places = dialog(page).getByRole('region', { name: 'At other places' });
  await expect(places).toContainText('Godown');
  await places.getByRole('button', { name: 'Ask for one pair' }).click();
  await said(page, /Godown is asked for one pair. See Transfers./);
  await page.goto('/#/transfers');
  await page.getByRole('button', { name: 'Open TR-2' }).click();
  await said(page, 'A customer waits for it');
});

test('on a phone nothing is wider than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openShop(page);
  await pick(page, /Velvet wedding mojdi/, /^8/);
  await page.getByRole('button', { name: 'Many ways' }).click();
  for (const route of ['counter', 'vouchers', 'deliveries', 'watch', 'display']) {
    await page.goto(`/#/${route}`);
    await page.waitForTimeout(200);
    await fits(page);
  }
});
