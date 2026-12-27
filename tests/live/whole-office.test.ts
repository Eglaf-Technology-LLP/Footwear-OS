/** Reports, GST, stock papers, quotations and the owner's screen in one shop: every figure must be the same everywhere. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dayTotals } from '../../src/data/dayEnd';
import { gstMonth } from '../../src/data/gst';
import { creditChain, creditOf, gstr3b, inwardOf, papersFor, registrations, type GstPapers } from '../../src/data/gstBooks';
import { NOTHING_PICKED, setTyped } from '../../src/data/lots';
import { drawerCash } from '../../src/data/moneyRules';
import { addDays, monthPeriod, shiftMonth, type Period } from '../../src/data/period';
import { FIRST_RULE, previewPrices, priceItems } from '../../src/data/priceChange';
import { localDay } from '../../src/data/purchase';
import { saleFacts, totalFacts } from '../../src/data/reports';
import { stockByBatch } from '../../src/data/selectors';
import { useSelling } from '../../src/data/sellingStore';
import { checkImport, planImport, TEMPLATE } from '../../src/data/stockImport';
import { useData } from '../../src/data/store';
import { CATEGORY_DEFAULTS, colourHex } from '../../src/features/stockin/catalog';
import * as account from '../../src/live/account';
import * as gst from '../../src/live/actions/gst';
import * as selling from '../../src/live/actions/selling';
import * as stockPlus from '../../src/live/actions/stockPlus';
import { useLive, type Engine } from '../../src/live/engine';
import { bounds, papersOf, type PapersAnswer } from '../../src/live/papers';
import { LiveShop, person, sellOne, unsent } from './helpers';
import type { Login } from './server';

// The actions choose between the demo and the server by this; a test runs without a browser.
vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
vi.mock('../../src/data/mode', () => ({ LIVE: true, SUPABASE: null, CAN_LEAVE_DEMO: false, storageName: (n: string) => n, openMode: () => undefined }));

const today = localDay();
const month = today.slice(0, 7);
const before = shiftMonth(month, -1);
const oneDay: Period = { from: today, to: today };
let shop: LiveShop;
let engine: Engine;
let front: string;
const d = () => useData.getState();
const party = (name: string) => d().parties.find((p) => p.name === name)!;
const main = () => d().settings.locationId;
const variant = (size: string) => d().variants.find((v) => v.size === size && v.colour === 'Maroon')!;
const lot = (size: string) => d().batches.find((b) => b.variantId === variant(size).id)!;
const inBooks = (name: string) => shop.sql<number>('select coalesce(sum(amount), 0)::int as v from public.book_lines where account = $1', [name]);
async function as(login: Login, ...routes: string[]): Promise<void> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
}
const papers = async (p: Period) => papersOf(await engine.query<PapersAnswer>('shop_papers', bounds(p)), p, useLive.getState().snapshot!, d());
const stockValue = async () => {
  const { closing } = (await engine.query<{ checks: { closing: { stock: number; books: number; lots: number; costs: number; other: number } } }>('stock_period', bounds({ from: '2020-01-01', to: today }))).checks;
  expect(closing).toMatchObject({ stock: closing.books, lots: 0, costs: 0, other: 0 });
  return closing.stock;
};
const dearer = (size: string) => previewPrices(priceItems(d(), stockByBatch(d().movements)).filter((i) => i.variant.id === variant(size).id), { ...FIRST_RULE, amount: '5' });
const expense = (over: object = {}) => ({
  partyId: party('Power Company').id, billNo: 'E-1', billDate: today, day: today, account: 'electricity' as const, note: '', taxable: 100_000, rate: 18, tax: 18_000,
  roundOff: 0, claim: true, reverseCharge: false, firmId: useLive.getState().snapshot!.firms[0]!.id, interState: false, ...over,
});

beforeAll(async () => {
  shop = await LiveShop.start();
  await as(shop.owner);
  d().saveParty({ kind: 'vendor', name: 'Agra Footwear', gstin: '27AAPFU0939F1ZV', creditDays: 10 }, person('Asha').id);
  d().saveParty({ kind: 'vendor', name: 'Power Company', gstin: '27AAACR5055K1Z7' }, person('Asha').id);
  await engine.sync();
  await as(shop.device);
  front = useLive.getState().snapshot!.device!.id;
  d().openShift(person('Priya').id, 500_000);
  await engine.sync();
}, 60_000);
afterAll(() => shop.server.db.close());

it('brings stock in from a file, adjusts and sells it, and the stock is worth what the books say', async () => {
  await as(shop.owner);
  const start = await stockValue();
  const checked = checkImport(TEMPLATE.map((r) => [...r]), d(), CATEGORY_DEFAULTS, new Set());
  expect(checked.error).toBeNull();
  const plan = planImport(checked.rows, new Set(), d(), CATEGORY_DEFAULTS, d().settings, colourHex);
  await stockPlus.importStock(checked.rows, {
    kind: 'purchase', vendorId: party('Agra Footwear').id, vendorBillNo: 'A-1', receivedOn: today, freight: 0, packing: 0, otherCharges: 0, gst: 27_000, lines: plan.lines,
  }, plan.designs, main());
  const came = plan.lines.reduce((a, l) => a + l.qty * l.unitCost, 0);
  expect(await stockValue()).toBe(start + came);
  await stockPlus.saveAdjustment({ locationId: main(), reason: 'damaged', note: 'Sole torn', picked: setTyped(NOTHING_PICKED, variant('7').id, 2, d().batches) });
  expect(await stockValue()).toBe(start + came - 2 * lot('7').landedCost);
  // The lot from the file carries its GST number, so its credit is in the return
  expect(await shop.sql('select count(*)::int as v from public.purchases where firm_id is null')).toBe(0);
});

it('sells a quotation at the counter after a price change', async () => {
  await as(shop.owner);
  const rows = dearer('8');
  expect(await stockPlus.changePrices(rows, 'Diwali')).toBeGreaterThan(0);
  await as(shop.device, 'quotes');
  const price = variant('8').listPrice;
  expect(price).toBeGreaterThan(100_000);
  const q = await selling.makeQuote({ name: 'Meena', mobile: '9810000077', validUntil: addDays(today, 7), lines: [{ variantId: variant('8').id, qty: 1, rate: price }] }, person('Priya').id);
  const bill = sellOne('8');
  selling.noteBill(bill.id, { note: '', quoteId: q.id }, person('Priya').id);
  sellOne('7', { payments: (total) => [{ mode: 'upi', amount: total, reference: '412345678901' }] });
  await engine.sync();
  await selling.sendExtras();
  await engine.sync({ force: true });
  expect(unsent()).toEqual([]);
  expect(useSelling.getState().quotes[0]!.billNo).toBe(bill.billNo);
});

it('has bills for expenses in the drawer, the day end, GST, vendor dues and profit', async () => {
  await as(shop.owner);
  await gst.saveExpenseBill(expense(), { how: 'cash', deviceId: front });
  await gst.saveExpenseBill(expense({ billNo: 'E-2', taxable: 50_000, tax: 9_000 }), null);
  await engine.sync({ force: true });
  const day = await selling.loadDayEnd(today, '');
  expect(dayTotals(day).expenses).toBe(118_000);
  expect(day.shifts[0]!.expected).toBe(Number(await shop.sql<string>('select app.drawer_cash(id)::text as v from public.shifts where closed_at is null')));
  await as(shop.device);
  expect(drawerCash()).toBe(day.shifts[0]!.expected);

  await as(shop.owner, 'home', 'payables', 'reports');
  const desk = useSelling.getState().desk!;
  expect(desk.vendors.owed).toBe(-(await inBooks('creditors')));
  const p = await papers(oneDay);
  const facts = totalFacts(saleFacts(p, oneDay));
  expect(desk.today).toMatchObject({ bills: facts.bills, sales: facts.sales, profit: facts.profit });
  expect(day.sales.sales).toBe(facts.sales);
  expect(facts.profit).toBe(-(await inBooks('sales')) - (await inBooks('cogs')));
  expect(await shop.booksDifference()).toBe(0);
});

it('gives the CA a 3B that is the books', async () => {
  await as(shop.owner);
  const answer = await engine.query<GstPapers>('gst_papers', bounds({ from: '2017-07-01', to: monthPeriod(month).to }));
  const s = useLive.getState().snapshot!;
  const r = registrations(s.firms)[0]!;
  const rows = inwardOf(answer.inward, r, d().parties);
  const g = gstMonth(papersFor(await papers(monthPeriod(month)), r, new Map(s.locations.map((l) => [l.id, l.firm_id])), answer.bill_firms), month, creditOf(rows, month));
  const r3 = gstr3b(g, rows, r, creditChain(answer, r, d().parties, month).opening);
  expect(rows.reduce((a, x) => a + x.cgst + x.sgst + x.igst, 0)).toBe(await inBooks('gst_input'));
  expect(await inBooks('gst_input')).toBe(27_000 + 18_000 + 9_000);
  expect(g.output.cgst + g.output.sgst + g.output.igst).toBe(-(await inBooks('gst_output')));
  expect(r3).toBeTruthy();
});

it('goes on selling, adjusting, pricing and taking stock after a month is closed', async () => {
  await as(shop.owner);
  await gst.closeMonth(before);
  await stockPlus.saveAdjustment({ locationId: main(), reason: 'sample', note: '', picked: setTyped(NOTHING_PICKED, variant('8').id, 1, d().batches) });
  // Prices of a lot from the closed month change, its cost does not
  const rows = dearer('7');
  expect(await stockPlus.changePrices(rows, 'New season')).toBeGreaterThan(0);
  await expect(gst.saveExpenseBill(expense({ billNo: 'E-3', day: `${before}-20`, billDate: `${before}-20` }), null)).rejects.toThrow(/month is closed/);
  await as(shop.device);
  sellOne('7');
  await engine.sync();
  expect(unsent()).toEqual([]);
  await as(shop.owner);
  await stockValue();
  expect(await shop.booksDifference()).toBe(0);
});
