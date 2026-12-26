import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals } from '../domain/ledger';
import { farAbove, findAlerts } from './alerts';
import { allVouchers } from './books';
import { localDay } from './purchase';
import { answer, understand } from './questions';
import { dailySummary, groupFacts, namesOf, paymentModes, saleFacts, stockAge, totalFacts, type GroupBy } from './reports';
import { stockByBatch } from './selectors';
import { useData } from './store';
import { sellForTest } from './testShop';

const s = () => useData.getState();
const today = { from: localDay(), to: localDay() };
const OWNER = 'st-owner';
const MOJDI = 'b-RM-201-8-L3'; // ₹899, cost ₹420
const POLISH = 'b-AC-901-Free-L9'; // ₹249, cost ₹110
const later = (days: number) => new Date(Date.now() + days * 86_400_000);
const giveBack = (billId: string, damaged = false) => s().saveReturn({ billId, lines: [{ billLine: 0, qty: 1, damaged }], reason: 'Too tight', settle: 'cash', staffId: OWNER });

beforeEach(() => {
  s().resetDemo();
  s().openShift('st-priya', 1_000_000);
});

describe('sales report', () => {
  it('gives one total however it is grouped, and the profit of the books', () => {
    const a = sellForTest({ batchId: MOJDI, qty: 2, price: 80_000 });
    sellForTest({ batchId: POLISH, staffId: 'st-arjun', payments: (t) => [{ mode: 'upi', amount: t }] });
    const c = sellForTest({ batchId: MOJDI });
    s().cancelBill(sellForTest({ batchId: POLISH }).id, 'Mistake', OWNER);
    giveBack(a.id);
    giveBack(c.id, true);
    const facts = saleFacts(s(), today);
    const t = totalFacts(facts);
    expect(t).toMatchObject({ bills: 3, pairs: 2, returned: 2, sales: 160_000 + 24_900 + 89_900 - 80_000 - 89_900, discount: 2 * 9_900 });
    for (const by of ['day', 'store', 'staff', 'category', 'design', 'size', 'colour', 'vendor', 'hour', 'bill', 'lot'] as GroupBy[]) {
      const rows = groupFacts(facts, by, namesOf(s()));
      expect(rows.reduce((x, r) => x + r.sales, 0), by).toBe(t.sales);
      expect(rows.reduce((x, r) => x + r.profit, 0), by).toBe(t.profit);
    }
    const books = accountTotals(allVouchers(s()));
    expect(t.profit).toBe(-(books.get('sales')! + books.get('cogs')! + books.get('stock_loss')!));
    expect(paymentModes(s(), today)).toEqual([
      { mode: 'cash', received: 249_900, returned: 169_900, net: 80_000 },
      { mode: 'upi', received: 24_900, returned: 0, net: 24_900 },
    ]);
    expect(saleFacts(s(), today, 'loc-station')).toHaveLength(0);
  });

  it('values stock by age and ties to the movements', () => {
    const { bands, lots } = stockAge(s());
    const stock = stockByBatch(s().movements);
    expect(bands.reduce((a, b) => a + b.pairs, 0)).toBe([...stock.values()].reduce((a, b) => a + b, 0));
    expect(bands.reduce((a, b) => a + b.cost, 0)).toBe(s().batches.reduce((a, b) => a + b.landedCost * stock.get(b.id)!, 0));
    expect(lots.reduce((a, b) => a + b.selling, 0)).toBe(bands.reduce((a, b) => a + b.selling, 0));
  });

  it('sends the owner the day without profit', () => {
    sellForTest({ batchId: MOJDI });
    s().closeShift('st-priya', {}, 1_000_000);
    const text = dailySummary(s(), today.to);
    expect(text).toContain('Sale: ₹899 (1 bill, 1 pair)');
    expect(text).toContain('Cash: SHORT ₹899');
    expect(text).toContain('Priya: ₹899');
    expect(text).not.toMatch(/profit|cost/i);
  });
});

describe('alerts', () => {
  const ids = (role: 'owner' | 'manager' = 'owner', now = new Date()) => findAlerts(s(), today, role, now).map((a) => a.id);

  it('are quiet in a normal shop', () => {
    for (let i = 0; i < 5; i++) for (const staffId of ['st-priya', 'st-arjun']) sellForTest({ batchId: POLISH, staffId, price: 24_000 });
    expect(ids()).toEqual([]);
  });

  it('name a person far above the others, and say why', () => {
    for (let i = 0; i < 5; i++) {
      sellForTest({ batchId: POLISH, staffId: 'st-priya', price: 20_000 });
      sellForTest({ batchId: POLISH, staffId: 'st-arjun' });
    }
    for (const b of s().bills.filter((x) => x.createdBy === 'st-arjun').slice(0, 3)) s().cancelBill(b.id, 'Mistake', OWNER);
    const found = findAlerts(s(), today, 'owner');
    expect(found.map((a) => a.id)).toEqual(['discount-st-priya', 'cancel-st-arjun']);
    expect(found[0]!.why).toContain('19.7% of the price');
    expect(farAbove([{ id: 'only', count: 9, base: 9 }], 3)).toEqual([]);
  });

  it('hide cost and seniors from a manager', () => {
    sellForTest({ batchId: MOJDI, price: 40_000, staffId: 'st-manager' });
    expect(ids()).toEqual([`cost-${s().bills[0]!.id}`]);
    expect(ids('manager')).toEqual([]);
  });

  it('watch cash, stock, udhaar and credit notes', () => {
    s().closeShift('st-priya', {}, 990_000);
    s().openShift('st-priya', 0);
    expect(ids()).toEqual([]);
    s().addCashMovement('in', 5_000, 'Change', 'st-priya');
    s().closeShift('st-priya', {}, 0);
    expect(ids()).toEqual(['short-st-priya']);

    s().openShift('st-priya', 100_000);
    const bill = sellForTest({ batchId: MOJDI, qty: 4, payments: (t) => [{ mode: 'credit', amount: t }], extra: { customerId: 'c-sunita' } });
    expect(ids()).toContain('stock-loc-main-b-RM-201-8-L3');
    expect(ids('owner', later(29))).not.toContain('udhaar-c-sunita');
    expect(ids('owner', later(31))).toContain('udhaar-c-sunita');
    s().saveReturn({ billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Too tight', settle: 'credit_note', staffId: OWNER });
    const note = `note-${s().creditNotes[0]!.id}`;
    expect(ids('owner', later(160))).not.toContain(note);
    expect(ids('owner', later(170))).toContain(note);
    expect(ids('owner', later(181))).not.toContain(note);
  });
});

describe('question box', () => {
  const ask = (q: string, role: 'owner' | 'manager' = 'owner'): { lines?: string[]; topic?: string; understood?: string; reason?: string } => {
    const u = understand(q, s());
    return u.ok ? { ...answer(u, s(), role), topic: u.topic } : { reason: u.reason };
  };

  it('understands Hinglish, Hindi and English', () => {
    s().saveStaff({ name: 'Ramesh', role: 'salesperson', pin: '5555', maxDiscountPercent: 10, color: '#000000' }, OWNER);
    const ramesh = s().staff.at(-1)!.id;
    sellForTest({ batchId: MOJDI, staffId: ramesh, price: 80_000 });
    expect(ask('Ramesh ne is mahine kitna discount diya?')).toMatchObject({ topic: 'discount', lines: ['₹99, which is 11% of the price of the pairs sold'] });
    expect(ask('Priya ne is mahine kitna discount diya').lines![0]).toMatch(/^₹0/);
    expect(ask('aaj ki sale').lines![0]).toBe('₹800, 1 pair on 1 bill');
    expect(ask('आज की बिक्री').lines![0]).toBe('₹800, 1 pair on 1 bill');
    expect(ask('how much did we sell yesterday').lines![0]).toMatch(/^₹0/);
    expect(ask('kaunsa size khatam hai').lines![0]).toMatch(/No size is finished/);
    expect(ask('sabse zyada kya bika').lines![0]).toMatch(/RM-201/);
    expect(ask('mojdi 8 kitna stock bacha hai').lines![0]).toMatch(/^11 pairs/); // 4 + 2 + 6 − 1
    expect(ask('aaj ki sale').understood).toMatch(/^Sales for today: /);
    expect(ask('sale kitni hui').understood).toMatch(/no time was given/);
  });

  it('says so instead of answering something else', () => {
    expect(ask('Suresh ne kitna discount diya').reason).toMatch(/do not know "suresh"/);
    expect(ask('mausam kaisa hai').reason).toMatch(/do not know/);
    expect(ask('sale aur discount').reason).toBeDefined();
    expect(ask('udhaar kal kitna tha').reason).toMatch(/as it is now/);
    expect(ask('Priya ka cash kitna').reason).toMatch(/not kept per person/);
    expect(ask('sabse zyada discount kisne diya').reason).toBeDefined();
    expect(ask('kitna').reason).toMatch(/could not find/);
    expect(ask('munafa kitna hua', 'manager').lines).toEqual(['Only the owner can see profit.']);
  });

  it('finds a size that ran out', () => {
    sellForTest({ batchId: 'b-WM-102-9-L2', qty: 2 });
    expect(ask('kaunsa size khatam hai').lines).toEqual(['WM-102 Zari groom mojdi: 9 Golden']);
  });
});
