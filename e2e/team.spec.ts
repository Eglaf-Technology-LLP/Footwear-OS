import { expect, test, type Page } from '@playwright/test';

async function enterPin(page: Page, pin: string) {
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await page.keyboard.type(pin);
  await expect(page.getByRole('heading', { name: 'Who is at the counter?' })).toHaveCount(0);
}

test('attendance, advance and a salary paid once', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-31T11:05:00'));
  await page.goto('/#/team');
  await enterPin(page, '3333');
  await page.getByRole('button', { name: 'Check in' }).click();
  await expect(page.getByText(/Priya checked in/)).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(page.getByText('0 half, 30 off, 1 late')).toBeVisible();

  // The manager sees attendance and targets, but no salary
  await page.getByRole('button', { name: 'Priya', exact: true }).click();
  await enterPin(page, '2222');
  await page.getByRole('tab', { name: 'Attendance' }).click();
  await page.getByRole('button', { name: /^Priya 2027-01-31: present, late/ }).click();
  await page.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByText('Give a reason')).toBeVisible();
  await page.getByLabel('Late mark').uncheck();
  await page.getByLabel('Reason').fill('Was at the godown');
  await page.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByRole('button', { name: 'Priya 2027-01-31: present', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Give advance' }).click();
  await expect(page.getByText('Monthly salary')).toHaveCount(0);
  await page.getByLabel('Who').selectOption({ label: 'Priya' });
  await page.getByLabel('Advance amount').fill('2000');
  await page.getByLabel('Money').selectOption('upi');
  await page.getByRole('button', { name: 'Save advance' }).click();
  await expect(page.getByText('Saved as P0001')).toBeVisible();

  // The owner fills the paper register, sets the salary and pays
  await page.getByRole('button', { name: 'Imran', exact: true }).click();
  await enterPin(page, '1111');
  const priya = page.getByRole('region', { name: 'Priya', exact: true });
  await priya.getByRole('button', { name: 'Mark the rest present' }).click();
  await page.getByLabel('Reason').fill('Paper register');
  await page.getByRole('button', { name: 'Set to present' }).click();
  await expect(priya).toContainText('31 present');
  await page.getByRole('tab', { name: 'Targets' }).click();
  await page.getByRole('textbox', { name: /^Target of Priya/ }).fill('100000');
  await page.getByRole('button', { name: 'Set target of Priya' }).click();
  await expect(page.getByText(/^0% of ₹1,00,000/)).toBeVisible();
  await page.getByRole('tab', { name: 'Rules' }).click();

  await page.getByRole('tab', { name: 'Salary and advance' }).click();
  await page.getByRole('button', { name: 'Salary of Priya' }).click();
  await page.getByLabel('Monthly salary').fill('15000');
  await page.getByRole('button', { name: 'Save salary' }).click();
  await page.getByRole('button', { name: 'Pay Priya' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('To pay ₹13,000.00');
  await dialog.getByRole('button', { name: 'Pay salary' }).click();
  await expect(page.getByText(/Open the shift first/)).toBeVisible();
  await dialog.getByLabel('Money').selectOption('upi');
  await dialog.getByRole('button', { name: 'Pay salary' }).click();
  await expect(page.getByText('Paid ₹13,000.00 (P0002)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pay Priya' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Payslip', exact: true }).click();
  await expect(dialog).toContainText('Advance taken back: -₹2,000.00');
});
