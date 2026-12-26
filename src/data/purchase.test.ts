import { describe, expect, it } from 'vitest';
import { compareSizes, normaliseSize } from '../domain/sizes';
import { makeTagCode } from '../domain/tagCode';
import { evaluatePrice, findByTag, newLine } from './cart';
import { DEMO_SETTINGS, DEMO_STAFF, buildDemoData } from './demo';
import { checkDraft, emptyDraft, parseRupees, planPurchase, purchasesFromBatches, type DraftLine, type PurchaseDraft } from './purchase';
import { stockByBatch } from './selectors';

const data = buildDemoData();
const TODAY = '2026-12-27';
const salim = data.vendors.find((v) => v.name.includes('Salim'))!;

const line = (patch: Partial<DraftLine> = {}): DraftLine => ({
  key: 'k1', designId: 'd-WM-101', colour: 'Maroon', sizes: ['7', '8', '12'], qty: { '8': '3', '12': '1' },
  cost: '2000', list: '3,500', mrp: '3500', floor: '2900', ...patch,
});
const draft = (patch: Partial<PurchaseDraft> = {}): PurchaseDraft => ({
  ...emptyDraft(), vendorId: salim.id, receivedOn: TODAY, freight: '100', lines: [line()], ...patch,
});
const check = (d: PurchaseDraft, from = data) => checkDraft(d, from, DEMO_SETTINGS, TODAY);

describe('checking a purchase', () => {
  it('reads rupees strictly', () => {
    expect(parseRupees('1,250.50')).toBe(125_050);
    expect(parseRupees('0')).toBe(0);
    for (const bad of ['', '-5', '12.345', 'abc', '1e3']) expect(parseRupees(bad)).toBeNull();
  });

  it('shares charges per pair and shows profit after GST', () => {
    const c = check(draft());
    expect(c.pairs).toBe(4);
    expect(c.goods).toBe(800_000);
    const s = c.lines.get('k1')!;
    expect(s.landedCost).toBe(202_500); // ₹2,000 + ₹100 / 4
    expect(s.profitAtList).toBe(Math.round((350_000 * 100) / 118) - 202_500); // ₹3,500 is in the 18% slab
    expect(c.input?.lines).toHaveLength(2);
  });

  it('refuses mistakes', () => {
    const problems = (l: Partial<DraftLine>) => check(draft({ lines: [line(l)] })).lines.get('k1')!.errors.join();
    expect(problems({ list: '3600' })).toMatch(/above the MRP/);
    expect(problems({ floor: '3600' })).toMatch(/above the selling price/);
    expect(problems({ qty: {} })).toMatch(/pairs received/);
    expect(problems({ cost: '' })).toMatch(/cost per pair/);
    expect(check(draft({ vendorId: '' })).errors.join()).toMatch(/vendor/);
    expect(check(draft({ vendorId: '', kind: 'opening' })).input).toBeDefined();
    expect(check(draft({ receivedOn: '2026-12-28' })).errors.join()).toMatch(/future/);
    const twice = check(draft({ lines: [line(), line({ key: 'k2', colour: 'maroon ' })] }));
    expect(twice.input).toBeUndefined();
    expect(twice.lines.get('k2')!.errors.join()).toMatch(/entered twice/);
  });

  it('refuses the same vendor bill twice', () => {
    const first = planPurchase(check(draft({ vendorBillNo: 'A-12' })).input!, data, 'st-owner');
    const after = { ...data, purchases: [first.purchase, ...data.purchases] };
    expect(check(draft({ vendorBillNo: ' a-12' }), after).errors.join()).toMatch(/already entered/);
  });

  it('warns when the floor price loses money', () => {
    expect(check(draft({ lines: [line({ floor: '2100' })] })).lines.get('k1')!.warnings.join()).toMatch(/floor price this pair sells at a loss/);
  });
});

describe('receiving a purchase', () => {
  const plan = planPurchase(check(draft()).input!, data, 'st-owner', new Date(`${TODAY}T15:00:00`));

  it('makes one lot, adds the new size, and puts the pairs in stock', () => {
    expect(plan.purchase.lotNo).toBe(10); // demo lots are 1 to 9
    expect(plan.variants).toHaveLength(data.variants.length + 1);
    const size12 = plan.variants.find((v) => v.designId === 'd-WM-101' && v.size === '12')!;
    expect(size12.variantNo).toBe(Math.max(...data.variants.map((v) => v.variantNo)) + 1);
    const stock = stockByBatch([...data.movements, ...plan.movements]);
    expect(plan.batches.map((b) => stock.get(b.id))).toEqual([3, 1]);
    expect(findByTag(makeTagCode(size12.variantNo, 10), plan.variants, plan.batches)?.batch.landedCost).toBe(202_500);
  });

  it('sells an older lot at its own MRP after a price rise, with no approval', () => {
    const size8 = plan.variants.find((v) => v.id === 'v-WM-101-8')!;
    expect(size8.listPrice).toBe(350_000);
    const lot1 = data.batches.find((b) => b.id === 'b-WM-101-8-L1')!;
    expect(newLine(lot1, size8, 'st-priya', false)).toMatchObject({ listPrice: 320_000, unitPrice: 320_000, state: 'ok' });
  });

  it('asks the owner when a price cut goes below an older lot’s floor', () => {
    const cut = { ...data.variants.find((v) => v.id === 'v-WM-101-8')!, listPrice: 250_000 };
    const lot1 = data.batches.find((b) => b.id === 'b-WM-101-8-L1')!; // floor ₹2,600
    const l = newLine(lot1, cut, 'st-priya', false);
    expect(l).toMatchObject({ state: 'needs_approval', approval: { reason: 'below_floor', approver: 'owner' } });
    expect(evaluatePrice(l, l.listPrice, DEMO_STAFF[2]!).kind).toBe('needs_approval');
  });
});

it('gives every demo lot one vendor, as in the database', () => {
  const { purchases } = purchasesFromBatches(data.batches);
  expect(new Set(purchases.map((p) => p.lotNo)).size).toBe(purchases.length);
});

it('orders and normalises sizes', () => {
  expect(['10', '1', 'Free', '9', '12C', '8C', '7.5'].sort(compareSizes)).toEqual(['8C', '12C', '1', '7.5', '9', '10', 'Free']);
  expect([' 10c', 'free'].map(normaliseSize)).toEqual(['10C', 'Free']);
});
