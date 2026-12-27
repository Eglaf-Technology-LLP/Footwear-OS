import { describe, expect, it } from 'vitest';
import type { Voucher } from '../domain/ledger';
import { callList, debtRow, debtsOf, reminderText, statementOf, type CollectionNote } from './collect';
import { dayTotals, laterChange, type DayEnd } from './dayEnd';
import { dueOrders } from './desk';
import { checkPrint, invoiceGaps, invoiceRows, NO_PRINT, placeOfSupply } from './invoice';
import { designColours } from './lots';
import { checkQuote, goodUntil, quoteLines, quoteStatus, type Quote } from './quotes';
import { quotesWithBills } from './sellingStore';
import type { Bill, Design, Party, SavedLine, Variant } from './types';

const at = (day: string) => new Date(`${day}T12:00:00`).toISOString();
const entry = (id: string, day: string, amount: number, kind: Voucher['kind'] = amount > 0 ? 'sale' : 'receipt', account: 'debtors' | 'customer_advance' = 'debtors'): Voucher => ({
  id, at: at(day), kind, text: `Entry ${id}`, lines: [{ account, amount, partyId: 'p1' }, { account: 'cash', amount: -amount }],
});
const ravi: Party = { id: 'p1', kind: 'customer', name: 'Ravi', mobile: '9810000001', creditDays: 15 };
const books = [entry('b1', '2026-11-01', 100_000), entry('b2', '2026-12-01', 200_000), entry('m1', '2026-12-05', -150_000), entry('b3', '2026-12-20', 50_000)];

describe('who owes what', () => {
  const note = (kind: CollectionNote['kind'], day: string, more: Partial<CollectionNote> = {}): CollectionNote => ({ id: `${kind}${day}`, partyId: 'p1', at: at(day), by: 's', kind, ...more });

  it('clears the oldest bill first, and a bill is late the day after its last day', () => {
    const [d] = debtsOf(books, [ravi], []);
    expect(d!.open.map((o) => [o.id, o.left, o.dueOn])).toEqual([['b2', 150_000, '2026-12-16'], ['b3', 50_000, '2027-01-04']]);
    expect(d!.lastPaid).toEqual({ at: at('2026-12-05'), amount: 150_000 });
    expect(debtRow(d!, '2026-12-16').overdue).toBe(0);
    expect(debtRow(d!, '2026-12-17')).toMatchObject({ owed: 200_000, overdue: 150_000, lateDays: 1 });
  });
  it('forgets who has paid all, and money taken for an order is not udhaar', () => {
    expect(debtsOf([entry('b1', '2026-11-01', 100), entry('m', '2026-11-02', -100)], [ravi], [])).toEqual([]);
    expect(debtsOf([entry('a', '2026-11-01', -500, 'receipt', 'customer_advance')], [ravi], [])).toEqual([]);
  });
  it('ends a promise when money comes after it', () => {
    const row = (notes: CollectionNote[]) => debtRow(debtsOf(books, [ravi], notes)[0]!, '2026-12-22');
    expect(row([note('promise', '2026-12-04', { promisedOn: '2026-12-10' })]).promise).toBeUndefined();
    const open = row([note('promise', '2026-12-18', { promisedOn: '2026-12-22' })]);
    expect(callList([open], 'today', '2026-12-22')).toHaveLength(1);
    expect(callList([open], 'today', '2026-12-21')).toHaveLength(0);
  });
  it('takes the newest answer about reminders', () => {
    const row = (notes: CollectionNote[]) => debtRow(debtsOf(books, [ravi], notes)[0]!, '2026-12-22');
    expect(row([note('mute', '2026-12-01')]).muted).toBe(true);
    expect(row([note('mute', '2026-12-01'), note('unmute', '2026-12-02')]).muted).toBe(false);
  });
  it('writes a reminder with the amount, the bills and the UPI address', () => {
    const r = debtRow(debtsOf(books, [ravi], [])[0]!, '2026-12-22');
    const shop = { businessName: 'Mojdi House', phone: '9800000000', upiVpa: 'mojdi@upi' };
    const text = reminderText(r, 'Ravi', shop, 'hinglish', '2026-12-22');
    expect(text).toContain('₹2,000.00 baaki');
    expect(text).toContain('Entry b2');
    expect(text).toContain('mojdi@upi');
    expect(reminderText(r, 'Ravi', shop, 'english', '2026-12-22')).toContain('(overdue)');
  });
});

describe('statement of a period', () => {
  it('starts from the balance before it and ends at the balance after it', () => {
    const s = statementOf(books, 'p1', '2026-12-01', '2026-12-10');
    expect(s).toMatchObject({ opening: 100_000, closing: 150_000, advance: 0 });
    expect(s.rows.map((r) => r.balance)).toEqual([300_000, 150_000]);
    expect(statementOf(books, 'p1', '2026-12-10', '2026-12-12')).toMatchObject({ opening: 150_000, closing: 150_000, rows: [] });
  });
});

const design: Design = { id: 'd', designNo: 'MJ-1', name: 'Mojdi', category: 'mojdi', occasion: '', style: 'mojdi', colourHex: '#000000', accentHex: '#000000', taxClass: 'footwear', hsn: '6405', searchTerms: '' };
const variant = (id: string, size: string): Variant => ({ id, designId: 'd', variantNo: 1, size, colour: 'Red', listPrice: 100_000, mrp: 120_000 });
const variants = [variant('v7', '7'), variant('v8', '8')];

describe('quotation', () => {
  const line = { variantId: 'v7', qty: 2, rate: 90_000 };
  it('joins pairs of one size and price', () => {
    expect(quoteLines([{ variantId: 'v7', qty: 1, unitPrice: 5 }, { variantId: 'v7', qty: 1, unitPrice: 5 }, { variantId: 'v7', qty: 1, unitPrice: 6 }]))
      .toEqual([{ variantId: 'v7', qty: 2, rate: 5 }, { variantId: 'v7', qty: 1, rate: 6 }]);
  });
  it('refuses what cannot be offered', () => {
    const ok = { validUntil: '2026-12-30', name: 'Ravi', lines: [line] };
    const check = (more: object) => () => checkQuote({ ...ok, ...more }, variants, 'inclusive', '2026-12-27');
    expect(check({})()).toEqual(ok);
    expect(check({ name: ' ' })).toThrow(/name or mobile/);
    expect(check({ validUntil: '2026-12-26' })).toThrow(/until when/);
    expect(check({ lines: [{ ...line, rate: 130_000 }] })).toThrow(/above the MRP/);
    expect(check({ lines: [{ ...line, qty: 0 }] })).toThrow(/pairs/);
  });
  it('is over after its last day, and opens again when its bill is cancelled', () => {
    const q = { id: 'q', validUntil: goodUntil('2026-12-27') } as Quote;
    expect([quoteStatus(q, '2027-01-03'), quoteStatus(q, '2027-01-04')]).toEqual(['open', 'over']);
    const bill = { id: 'b', billNo: 'S1C1/2627/000001', status: 'paid' };
    const extras = { b: { quoteId: 'q' } };
    expect(quoteStatus(quotesWithBills([q], extras, [bill])[0]!, '2027-01-04')).toBe('billed');
    expect(quotesWithBills([q], extras, [{ ...bill, status: 'cancelled' }])[0]!.billNo).toBeUndefined();
  });
});

describe('invoice', () => {
  const saved = (variantId: string, unitPrice: number): SavedLine => ({
    variantId, batchId: 'b', qty: 1, listPrice: 100_000, unitPrice, mrp: 120_000, landedCost: 0, floorPrice: 0, billDiscountShare: 1_000, rate: 5, taxable: 90_000, tax: 4_500, gross: 94_500, salespersonId: 's',
  });
  it('puts sizes of one price on one row, and the rows add up to the bill', () => {
    const rows = invoiceRows([saved('v7', 95_500), saved('v8', 95_500), saved('v8', 95_500), saved('v8', 90_000)], designColours([design], variants));
    expect(rows.map((r) => [r.name, r.qty])).toEqual([['MJ-1 Mojdi, Red, size 7, 8×2', 3], ['MJ-1 Mojdi, Red, size 8', 1]]);
    expect(rows.reduce((a, r) => a + r.taxable, 0)).toBe(360_000);
    expect(rows[0]!.discount).toBe(3_000);
  });
  it('says what rule 46 asks for and is missing', () => {
    const bill = { docType: 'tax_invoice', taxable: 100_000, billNo: 'S1C1/2627/000001' } as Bill;
    const seller = { address: 'Main Bazaar', gstin: '27ABCDE1234F1Z0' };
    expect(invoiceGaps(bill, seller, undefined, ['6405'])).toEqual([]);
    expect(invoiceGaps(bill, seller, { ...ravi, gstin: '27AAACR5055K1Z7' }, ['6405'])[0]).toMatch(/address of Ravi/);
    expect(invoiceGaps({ ...bill, taxable: 5_000_000 }, seller, ravi, ['6405'])[0]).toMatch(/50,000/);
    expect(invoiceGaps(bill, { address: '', gstin: '' }, undefined, ['64'])).toHaveLength(3);
  });
  it('supplies a pair sold at the counter at the counter, and wholesale where the buyer is', () => {
    const buyer: Party = { ...ravi, stateCode: '29' };
    expect(placeOfSupply({ channel: 'retail' }, { stateCode: '27' }, buyer)).toBe('Maharashtra (27)');
    expect(placeOfSupply({ channel: 'wholesale', interState: true }, { stateCode: '27' }, buyer)).toBe('Karnataka (29)');
  });
  it('checks the bank details', () => {
    expect(checkPrint({ ...NO_PRINT, accountNo: '1234 5678', ifsc: 'hdfc0001234' })).toMatchObject({ accountNo: '12345678', ifsc: 'HDFC0001234' });
    expect(() => checkPrint({ ...NO_PRINT, accountNo: '12345678' })).toThrow(/together/);
    expect(() => checkPrint({ ...NO_PRINT, accountNo: '12345678', ifsc: 'HDFC1001234' })).toThrow(/IFSC/);
  });
});

it('counts orders due in a week and orders that are late', () => {
  expect(dueOrders(['2026-12-26', '2026-12-27', '2027-01-03', '2027-01-04', undefined], '2026-12-27')).toEqual({ open: 5, soon: 2, late: 1 });
});

it('adds up the day-end page', () => {
  const shift = { id: 's', counter: 'C', openedAt: '', openedBy: '', opening: 100, sales: 50, returns: 10, cashIn: 5, cashOut: 20, expected: 125 };
  const move = { at: '', counter: 'C', reason: 'x' };
  const day: DayEnd = {
    sales: { bills: 1, pairs: 1, returned: 0, sales: 50, discount: 0 }, ways: { received: { cash: 50, credit: 30 }, returned: { cash: 10 } }, bills: { total: 80, roundOff: 0, cancelled: 0 },
    returns: { count: 1, total: 10 }, collected: { drawer: 5, bank: 7, outside: 1 }, shifts: [shift, { ...shift, closedAt: 'x', difference: -4 }],
    cash: [{ ...move, kind: 'in', amount: 5, account: 'debtors' }, { ...move, kind: 'out', amount: 12, account: 'transport' }, { ...move, kind: 'out', amount: 8 }],
  };
  expect(dayTotals(day)).toEqual({ net: 70, udhaarGiven: 30, udhaarBack: 13, cashIn: 5, cashOut: 20, expenses: 12, unsorted: 8, difference: -4, open: 1 });
  expect(laterChange(shift)).toBe(0);
});
