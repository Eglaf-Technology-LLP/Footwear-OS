import { expect, test, type Page } from '@playwright/test';
import { makeTagCode } from '../src/domain/tagCode';

/**
 * The client demo, end to end: PIN, open shift, Hinglish search, untagged pair from photos,
 * tagged pair by scan, a discount above the salesperson's limit approved from the owner's phone
 * (a second tab), a bill with both GST slabs, a shift close that matches to the rupee, and a
 * cancellation that only the owner's phone can approve.
 */

const shots = 'docs/screenshots';

async function countNotes(page: Page, notes: Record<string, number>, coins?: string) {
  for (const [rupees, count] of Object.entries(notes)) {
    await page.getByLabel(`Number of ₹${rupees} notes`).fill(String(count));
  }
  if (coins) await page.getByLabel('Coins total in rupees').fill(coins);
}

test('counter demo: approval from the owner phone, both GST slabs, shift close', async ({ context }) => {
  const counter = await context.newPage();
  await counter.goto('/');

  // 1. Take the counter with a PIN
  await expect(counter.getByRole('heading', { name: 'Who is at the counter?' })).toBeVisible();
  await counter.screenshot({ path: `${shots}/01-pin.png` });
  await counter.keyboard.type('3333');
  await expect(counter.getByText('Priya is at the counter')).toBeVisible();

  // 2. Open the shift with ₹2,000 float (₹500 × 4)
  await counter.getByRole('button', { name: 'Open shift' }).first().click();
  await countNotes(counter, { '500': 4 });
  await counter.getByRole('button', { name: 'Open shift' }).click();
  await expect(counter.getByText(/Shift opened with ₹2,000/)).toBeVisible();

  // 3. Hinglish search finds the pink juti
  await counter.getByRole('button', { name: 'Counter', exact: true }).click();
  const search = counter.getByPlaceholder(/Search "mojdi kaali 8"/);
  await search.fill('jutti gulabi');
  await expect(counter.getByText('Punjabi juti, mirror work')).toBeVisible();
  await expect(counter.getByText('Velvet wedding mojdi')).toHaveCount(0);
  await search.fill('');

  // 4. Untagged wedding mojdi from the photo grid, size 8 → oldest lot (L1)
  await counter.getByRole('button', { name: /Velvet wedding mojdi/ }).click();
  await counter.getByRole('button', { name: /^8/ }).click();
  await expect(counter.getByText(/Lot 1 · from photo/)).toBeVisible();

  // 5. Tagged regular mojdi by scan (variant 1013 = RM-201 size 9, lot 5)
  await search.fill(makeTagCode(1013, 5));
  await search.press('Enter');
  await expect(counter.getByText(/Lot 5 · scanned/)).toBeVisible();

  // 6. Priya asks ₹2,800 on the ₹3,200 mojdi: 12.5% > her 10% limit
  await counter.getByRole('button', { name: /₹3,200\.00/ }).click();
  await counter.getByLabel('Final price per pair').fill('2800');
  await expect(counter.getByText(/needs manager approval/)).toBeVisible();
  await counter.screenshot({ path: `${shots}/02-price-editor.png` });
  await counter.getByRole('button', { name: 'Use this price' }).click();
  await expect(counter.getByText(/Above Priya's limit/)).toBeVisible();
  await counter.locator('aside').getByRole('button', { name: 'Send for approval' }).click();
  await expect(counter.getByText('Waiting for approval…')).toBeVisible();

  // 7. The owner approves from the phone (second tab)
  const owner = await context.newPage();
  await owner.goto('/#/owner');
  await expect(owner.getByText('Priya asks')).toBeVisible();
  await owner.screenshot({ path: `${shots}/03-owner-phone.png`, fullPage: true });
  await owner.getByRole('button', { name: 'Approve' }).click();

  await counter.bringToFront();
  await expect(counter.getByText('Approved by Rakesh')).toBeVisible({ timeout: 10_000 });

  // 8. Bill shows both GST slabs: ₹2,800 pair at 18%, ₹899 pair at 5%
  await expect(counter.getByText(/GST 5% on/)).toBeVisible();
  await expect(counter.getByText(/GST 18% on/)).toBeVisible();
  await counter.waitForTimeout(400); // let the Save button finish its colour transition
  await counter.screenshot({ path: `${shots}/04-counter-bill.png` });
  await counter.getByRole('button', { name: /Save bill/ }).click();
  await expect(counter.getByRole('dialog', { name: /Bill S1C1\/\d{4}\/000001/ })).toBeVisible();
  await expect(counter.getByRole('dialog').getByText('TAX INVOICE').first()).toBeVisible();
  await counter.screenshot({ path: `${shots}/05-receipt.png` });
  await counter.getByRole('button', { name: 'New bill' }).click();

  // 9. Owner sees the sale per salesperson
  await owner.bringToFront();
  await expect(owner.getByText('₹3,699').first()).toBeVisible({ timeout: 10_000 });

  // 10. Blind close: ₹2,000 float + ₹3,699 cash = ₹5,699 → count exactly that
  await counter.bringToFront();
  await counter.getByRole('button', { name: 'Shift & cash', exact: true }).click();
  await expect(counter.getByText(/Blind close/)).toBeVisible();
  await countNotes(counter, { '500': 11, '100': 1, '50': 1, '20': 2 }, '9');
  await counter.getByRole('button', { name: 'Close shift' }).click();
  await expect(counter.getByText('Cash matches')).toBeVisible();
  await counter.screenshot({ path: `${shots}/06-shift-closed.png` });

  // 11. Tags for handmade stock
  await counter.getByRole('button', { name: 'Tags', exact: true }).click();
  await counter.getByPlaceholder('0').first().fill('2');
  await counter.getByRole('button', { name: /Print 2 tags/ }).click();
  await expect(counter.getByRole('dialog', { name: '2 tags ready' })).toBeVisible();
  await counter.screenshot({ path: `${shots}/07-tags.png` });
  await counter.keyboard.press('Escape');

  // 12. Stock grid reflects the two pairs sold
  await counter.getByRole('button', { name: 'Stock', exact: true }).click();
  await expect(counter.getByText('Stock by size')).toBeVisible();
  await counter.screenshot({ path: `${shots}/08-stock.png` });

  // 13. Cancelling a bill also needs a phone: the counter asks, the owner approves
  await counter.getByRole('button', { name: 'Bills', exact: true }).click();
  await counter.getByRole('button', { name: 'Cancel', exact: true }).click();
  await counter.getByLabel('Reason').fill('Wrong size billed');
  await counter.getByRole('button', { name: 'Send for approval' }).click();
  await expect(counter.getByText('Cancel requested')).toBeVisible();
  await owner.bringToFront();
  await expect(owner.getByText('wants to cancel')).toBeVisible();
  await owner.getByRole('button', { name: 'Approve' }).click();
  await counter.bringToFront();
  await expect(counter.getByText(/Cancelled by Rakesh/)).toBeVisible({ timeout: 10_000 });
  await counter.screenshot({ path: `${shots}/09-bill-cancelled.png` });
});
