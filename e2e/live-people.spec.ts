import { expect, test, type Page } from '@playwright/test';

/** Customers, staff, the online shop and a manager's own login on the live shop. Each e-mail is a shop of its own. */

test.use({ storageState: { cookies: [], origins: [] } });
const refresh = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event('online')));

async function login(page: Page, email: string, password = 'test-password') {
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

test('live: customers, staff, online orders and a login for the manager', async ({ browser }) => {
  test.setTimeout(120_000);
  const at = async (width: number) => {
    const page = await (await browser.newContext({ viewport: { width, height: 860 }, acceptDownloads: true })).newPage();
    page.setDefaultTimeout(10_000);
    return page;
  };
  const owner = await at(1200);
  const dialog = owner.getByRole('dialog');
  owner.on('dialog', (d) => void d.accept());
  await owner.goto('/');
  await login(owner, 'people@example.com');
  await owner.getByLabel('Shop name').fill('Rang Mojdi');
  await owner.getByLabel('State').selectOption({ label: 'Maharashtra' });
  await owner.getByLabel('GST registration').selectOption('none');
  await owner.getByLabel('Your name').fill('Asha');
  await owner.getByRole('button', { name: 'Start the shop' }).click();
  await expect(owner.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();

  // Staff: Priya at the counter, Vikram gets a code for a login
  await owner.goto('/#/settings');
  for (const [name, role, pin] of [['Priya', 'salesperson', '3333'], ['Vikram', 'manager', '2222']] as const) {
    await owner.getByRole('button', { name: 'Add a person' }).click();
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Work').selectOption(role);
    await dialog.getByLabel('4-digit PIN').fill(pin);
    await dialog.getByRole('button', { name: 'Save person' }).click();
    await expect(dialog).toHaveCount(0);
  }
  await owner.getByRole('button', { name: 'Give Vikram a login' }).click();
  const code = (await dialog.getByLabel('Code', { exact: true }).textContent())!;
  expect(code).toMatch(/^([2-9A-Z]{4}-){3}[2-9A-Z]{4}$/);
  await owner.keyboard.press('Escape');
  await expect(owner.getByRole('button', { name: 'New code for Vikram' })).toBeVisible();

  // Stock, shown online
  await owner.goto('/#/stock-in');
  await owner.getByRole('button', { name: 'Old stock already in the shop' }).click();
  await owner.getByRole('button', { name: 'New design' }).click();
  await dialog.getByLabel('Name').fill('Velvet mojdi');
  await dialog.getByLabel('Colour', { exact: false }).first().fill('Maroon');
  await dialog.getByRole('button', { name: 'Save design' }).click();
  const card = owner.getByRole('region', { name: 'Velvet mojdi' });
  await card.getByLabel('Pairs of size 8').fill('5');
  await card.getByLabel('Cost per pair').fill('600');
  await card.getByLabel('Selling price').fill('1000');
  await card.getByLabel('MRP').fill('1200');
  await card.getByLabel('Floor price').fill('800');
  await owner.getByRole('button', { name: 'Save to stock' }).click();
  await expect(owner.getByText(/Lot 1 saved: 5 pairs/)).toBeVisible();
  await owner.goto('/#/online');
  await owner.getByRole('tab', { name: 'Catalog and link' }).click();
  await owner.getByRole('button', { name: 'Show all designs' }).click();
  await expect(owner.getByText('1 design(s) shown')).toBeVisible();
  await owner.getByLabel('Offer delivery, pay on delivery').check();
  await owner.getByRole('button', { name: 'Save settings' }).click();
  await expect(owner.getByText('Settings saved')).toBeVisible();
  await expect(owner.getByLabel('Offer delivery, pay on delivery')).toBeChecked();
  const link = (await owner.locator('code').textContent())!;

  // A customer on their own phone: no login
  const visitor = await at(420);
  visitor.on('dialog', (d) => void d.accept());
  await visitor.goto(link.replace(/shop=.*/, 'shop=wrong'));
  await expect(visitor.getByText('This link is not complete')).toBeVisible();
  await visitor.goto(link);
  await expect(visitor.getByText('Rang Mojdi')).toBeVisible();
  await visitor.getByRole('button', { name: /Velvet mojdi/ }).click();
  await visitor.getByRole('button', { name: 'Size 8' }).click();
  await visitor.getByRole('button', { name: 'Add to bag' }).click();
  await visitor.getByRole('button', { name: /^Bag/ }).click();
  await visitor.getByLabel('Your name').fill('Meena Rao');
  await visitor.getByLabel(/^Mobile/).fill('9822200001');
  await visitor.getByRole('button', { name: 'Place order' }).click();
  await expect(visitor.getByText('We have your order.')).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText('We have your order.')).toBeVisible();

  // The counter keeps the pair aside and bills it
  const counter = await at(1200);
  await counter.goto('/');
  await login(counter, 'people@example.com');
  await expect(counter.getByRole('heading', { name: 'Everything, Asha' })).toBeVisible();
  await counter.goto('/#/settings');
  await counter.getByRole('button', { name: 'Make this device a counter' }).click();
  await counter.getByRole('button', { name: 'Make it a counter' }).click();
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.keyboard.type('3333');
  await expect(counter.getByText('Priya is at the counter')).toBeVisible();
  await counter.goto('/#/shift');
  await counter.getByLabel('Number of ₹500 notes').fill('2');
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await counter.goto('/#/online');
  await expect(counter.getByText('works only in this browser')).toHaveCount(0);
  await counter.getByRole('button', { name: 'Accept' }).click();
  await expect(counter.getByText('Pairs kept aside', { exact: true })).toBeVisible();
  await counter.getByRole('button', { name: 'Make the bill' }).click();
  await expect(counter.getByRole('dialog').getByText('₹1,000.00')).toBeVisible();
  await counter.getByRole('button', { name: 'Save bill' }).click();
  await expect(counter.getByText(/Bill S1C1\/\d{4}\/000001 saved/)).toBeVisible();
  await expect(counter.getByText('No order is waiting')).toBeVisible();
  await visitor.getByRole('button', { name: 'Show my order' }).click();
  await expect(visitor.getByText('Done. Thank you!')).toBeVisible();

  // A customer at the counter: sizes, a yes to messages; no list and no data export here
  await counter.goto('/#/customers');
  await expect(counter.getByRole('tab', { name: 'WhatsApp messages' })).toHaveCount(0);
  await counter.getByLabel('Mobile or name').fill('9822200001');
  const profile = counter.getByRole('region', { name: 'Customer Meena Rao' });
  await expect(profile.getByText('1 bill(s), less returns')).toBeVisible();
  await expect(profile.getByRole('button', { name: 'Give them their data' })).toHaveCount(0);
  await profile.getByRole('button', { name: 'Change' }).click();
  await counter.getByRole('dialog').getByLabel('Family member 1').fill('Papa');
  await counter.getByRole('dialog').getByLabel('Size of member 1').fill('9');
  await counter.getByRole('button', { name: 'Save customer' }).click();
  await expect(profile.getByText('Papa: size 9')).toBeVisible();
  await profile.getByRole('button', { name: 'Customer said yes' }).click();
  await expect(profile.getByText(/Said yes to messages.*written by Priya/)).toBeVisible();

  // Priya checks in; her pay is not on this screen
  await counter.goto('/#/team');
  await counter.getByRole('button', { name: 'Check in' }).click();
  await expect(counter.getByRole('button', { name: 'Check out' })).toBeVisible();
  await expect(counter.getByText('are not shown on a counter')).toBeVisible();
  await expect(counter.getByText('Incentive so far')).toHaveCount(0);

  // The owner: messages, attendance, pay
  await refresh(owner);
  await owner.goto('/#/customers');
  await owner.getByRole('tab', { name: 'WhatsApp messages' }).click();
  await expect(owner.getByText('1 customer(s) match, 1 said yes')).toBeVisible();
  await owner.getByLabel('Campaign name').fill('New colours');
  await owner.getByLabel('Message', { exact: false }).last().fill('Namaste {name}, new mojdi are here.');
  await owner.getByRole('button', { name: 'Start for 1 customer(s)' }).click();
  await owner.context().route('https://wa.me/**', (r) => r.fulfill({ body: 'WhatsApp' }));
  const [chat] = await Promise.all([owner.context().waitForEvent('page'), owner.getByRole('button', { name: 'WhatsApp Meena Rao' }).click()]);
  await expect.poll(() => chat.url()).toContain('wa.me/');
  await chat.close();
  await expect(owner.getByText(/^Opened/)).toBeVisible();
  await owner.getByRole('tab', { name: 'Find a customer' }).click();
  await owner.getByRole('button', { name: 'Meena Rao' }).click();
  const [file] = await Promise.all([owner.waitForEvent('download'), owner.getByRole('button', { name: 'Give them their data' }).click()]);
  expect(file.suggestedFilename()).toBe('customer-9822200001.csv');

  await owner.goto('/#/team');
  await expect(owner.getByRole('heading', { name: 'Priya' })).toBeVisible();
  await owner.getByRole('tab', { name: 'Salary and advance' }).click();
  await owner.getByRole('button', { name: 'Salary of Priya' }).click();
  await dialog.getByLabel('Monthly salary').fill('15000');
  await dialog.getByRole('button', { name: 'Save salary' }).click();
  await expect(owner.getByRole('button', { name: 'Pay Priya' })).toBeEnabled();
  await owner.getByLabel('Who').selectOption({ label: 'Priya' });
  await owner.getByLabel('Advance amount').fill('200');
  await expect(owner.getByLabel('From the drawer of')).toBeVisible();
  await owner.getByRole('button', { name: 'Save advance' }).click();
  await expect(owner.getByText('Advance saved')).toBeVisible();
  await expect(owner.getByText('₹200.00')).toBeVisible();
  await owner.getByRole('tab', { name: 'Targets' }).click();
  await owner.getByRole('textbox', { name: /^Target of Priya/ }).fill('50000');
  await owner.getByRole('button', { name: 'Set target of Priya' }).click();
  // Online bills count for nobody unless the rules say so
  await expect(owner.getByText('0% of ₹50,000')).toBeVisible();

  // Vikram makes a login with the code; the e-mail must be confirmed first
  const manager = await at(420);
  await manager.goto('/');
  await manager.getByRole('button', { name: 'I have a code from the owner' }).click();
  await manager.getByLabel('Code from the owner').fill(code);
  await manager.getByLabel('Your e-mail').fill('vikram@confirm.example.com');
  await manager.getByLabel('New password').fill('long-enough');
  await manager.getByRole('button', { name: 'Make my login' }).click();
  await expect(manager.getByText('press the link in it')).toBeVisible();
  await login(manager, 'vikram@confirm.example.com', 'long-enough');
  await expect(manager.getByRole('alert')).toHaveText('This e-mail is not confirmed yet');
  await manager.goto('/#access_token=x&type=signup');
  await manager.reload();
  await expect(manager.getByText('Your e-mail is confirmed. Log in now.')).toBeVisible();
  await login(manager, 'vikram@confirm.example.com', 'long-enough');
  await manager.getByRole('button', { name: 'I have a code from the owner' }).click();
  await manager.getByLabel('Code from the owner').fill('AAAA-BBBB-CCCC-DDDD');
  await manager.getByRole('button', { name: 'Open the shop' }).click();
  await expect(manager.getByRole('alert')).toContainText('wrong, used or too old');
  await manager.getByLabel('Code from the owner').fill(code);
  await manager.getByRole('button', { name: 'Open the shop' }).click();
  await expect(manager.getByRole('heading', { name: 'Everything, Vikram' })).toBeVisible();
  await manager.goto('/#/team');
  await expect(manager.getByText('Incentive so far')).toBeVisible();
  await manager.getByRole('tab', { name: 'Sales' }).click();
  await expect(manager.getByRole('heading', { name: 'Priya' })).toBeVisible();
  await expect(manager.getByText('of ₹50,000')).toHaveCount(0);
  await expect(manager.getByRole('tab', { name: 'Rules' })).toHaveCount(0);

  // The owner takes the login away
  await refresh(owner);
  await owner.goto('/#/settings');
  await owner.getByRole('button', { name: 'Take the login of Vikram away' }).click();
  await expect(owner.getByText('The login of Vikram is taken away')).toBeVisible();
  await refresh(manager);
  await expect(manager.getByRole('heading', { name: 'Start your shop' })).toBeVisible({ timeout: 30_000 });
});
