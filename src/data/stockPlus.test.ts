import { beforeEach, describe, expect, it } from 'vitest';
import { CATEGORY_DEFAULTS, colourHex } from '../features/stockin/catalog';
import { adjustHere, gstNote, lotsFor, takeBackHere, useAdjust } from './adjust';
import { brandsOf } from './brands';
import { allVouchers } from './books';
import { demoWay, paperNames } from './demoPapers';
import { importPartiesHere, importStockHere } from './importHere';
import { addScan, NOTHING_PICKED, setTyped } from './lots';
import { resetModuleStores } from './moduleStore';
import { checkParties, PARTY_TEMPLATE } from './partyImport';
import { applyRule, changePricesHere, FIRST_RULE, matchesFilter, needsClosedShifts, NO_FILTER, previewPrices, priceItems, roundPrice, ruleAmount, tagsWrong, usePriceChanges, type PriceRule } from './priceChange';
import { localDay } from './purchase';
import { orderStates, orderStatus, type PlacedOrder } from './reorder';
import { stockByBatch } from './selectors';
import { shelfKey, useShelves } from './shelves';
import { findDesigns, gapsAt, sizeMatrix } from './sizeMatrix';
import { checkImport, planImport, TEMPLATE } from './stockImport';
import { byKind, demoHistory, demoPeriod, groupStock, withBalance } from './stockLedger';
import { useData } from './store';
import type { Batch, Purchase } from './types';

const d = () => useData.getState();
const LOT = 'b-SD-501-8-L7';
const SIZE = 'v-SD-501-8';
const here = () => d().settings.locationId;
const stock = () => stockByBatch(d().movements).get(LOT) ?? 0;
const bookStock = () => allVouchers(d()).reduce((a, v) => a + v.lines.reduce((x, l) => x + (l.account === 'stock' ? l.amount : 0), 0), 0);
const shelfValue = () => d().batches.reduce((a, b) => a + b.landedCost * (stockByBatch(d().movements).get(b.id) ?? 0), 0);
const pick = (qty: number) => setTyped(NOTHING_PICKED, SIZE, qty, d().batches);

beforeEach(() => {
  d().resetDemo();
  resetModuleStores();
});

describe('stock adjustment', () => {
  it('takes pairs off stock and books, and comes back once at the same cost', () => {
    const [pairs, value] = [stock(), bookStock()];
    const cost = d().batches.find((b) => b.id === LOT)!.landedCost;
    expect(adjustHere({ locationId: here(), reason: 'damaged', note: 'Sole torn', picked: pick(2) }, 'st-owner')).toBe(1);
    expect(stock()).toBe(pairs - 2);
    expect(bookStock()).toBe(value - 2 * cost);
    useData.setState({ batches: d().batches.map((b) => (b.id === LOT ? { ...b, landedCost: b.landedCost + 5_000 } : b)) });
    const id = useAdjust.getState().list[0]!.id;
    expect(() => takeBackHere(id, '', 'st-owner')).toThrow(/reason/);
    expect(takeBackHere(id, 'Not torn', 'st-owner')).toBe(2);
    expect(stock()).toBe(pairs);
    expect(useAdjust.getState().list.reduce((a, x) => a + x.value!, 0)).toBe(0);
    expect(() => takeBackHere(id, 'Again', 'st-owner')).toThrow(/already taken back/);
    expect(() => takeBackHere(useAdjust.getState().list[0]!.id, 'Again', 'st-owner')).toThrow(/takes back another/);
  });
  it('refuses more than is free, a counter person, and no pairs', () => {
    const input = { locationId: here(), reason: 'lost' as const, note: '', picked: pick(500) };
    expect(() => adjustHere(input, 'st-owner')).toThrow(/free to take/);
    expect(() => adjustHere({ ...input, picked: pick(1) }, 'st-priya')).toThrow(/Only the owner or a manager/);
    expect(() => adjustHere({ ...input, picked: NOTHING_PICKED }, 'st-owner')).toThrow(/Enter the pairs/);
    expect(useAdjust.getState().list).toEqual([]);
  });
  it('puts found pairs into the scanned lot, or the newest', () => {
    const b = d().batches.find((x) => x.id === LOT)!;
    const picked = addScan(NOTHING_PICKED, b);
    expect(lotsFor({ locationId: here(), reason: 'found', note: '', picked })).toEqual([{ batchId: LOT, qty: 1 }]);
    expect(lotsFor({ locationId: here(), reason: 'found', note: '', picked: { ...picked, count: { [SIZE]: 3 } } }).reduce((a, l) => a + l.qty, 0)).toBe(3);
  });
  it('says what the CA should look at', () => {
    expect(gstNote('damaged', false)).toContain('17(5)(h)');
    expect(gstNote('own_use', false)).toContain('17(5)(g)');
    expect(gstNote('damaged', true)).toBeNull();
    expect(gstNote('found', false)).toBeNull();
  });
});

describe('stock of another day', () => {
  it('opening + in - out = closing, and the value is the books', () => {
    adjustHere({ locationId: here(), reason: 'sample', note: '', picked: pick(1) }, 'st-owner');
    const today = localDay();
    const rows = demoPeriod(d().movements, demoWay(), { from: today, to: today }, paperNames(d()));
    for (const r of rows) expect(r.opening + Object.values(r.moved).reduce((a, [i, o]) => a + i - o, 0)).toBe(r.closing);
    const costs = new Map(d().batches.map((b) => [b.id, b.landedCost]));
    for (const by of ['design', 'size', 'category', 'brand', 'place', 'lot'] as const) {
      const lines = groupStock(rows, by, d(), costs);
      for (const l of lines) expect(l.opening + l.received + l.returned - l.sold - l.sentBack + l.moved + l.adjusted).toBe(l.closing);
      expect(lines.reduce((a, l) => a + l.closingValue, 0)).toBe(shelfValue());
    }
    expect(shelfValue()).toBe(bookStock());
    expect(byKind(rows).find((k) => k.kind === 'adjust')).toEqual({ kind: 'adjust', in: 0, out: 1 });
  });
  it('gives the history of one lot with its balance', () => {
    adjustHere({ locationId: here(), reason: 'lost', note: 'Shelf empty', picked: pick(1) }, 'st-owner');
    const h = demoHistory(d().movements, new Set([LOT]), null, { from: '2000-01-01', to: '2100-01-01' }, paperNames(d()));
    const rows = withBalance(h.opening, h.moves);
    expect(rows.at(-1)).toMatchObject({ kind: 'adjust', out: 1, balance: stock(), paper: 'SA-1', reason: 'lost', note: 'Shelf empty', staffId: 'st-owner' });
  });
});

describe('prices of many items', () => {
  const rule = (r: Partial<PriceRule>): PriceRule => ({ ...FIRST_RULE, ...r });
  it('rounds to the nearest, half up', () => {
    expect([49_400, 50_500, 100].map((p) => roundPrice(p, '9'))).toEqual([48_900 + 1_000, 50_900, 900]);
    expect([52_500, 52_499, 1_000].map((p) => roundPrice(p, '50'))).toEqual([55_000, 50_000, 5_000]);
    expect(roundPrice(54_900, '99')).toBe(49_900 + 10_000);
    expect(roundPrice(100_050, '1')).toBe(100_100);
  });
  it('raises, lowers and sets', () => {
    expect(applyRule(100_000, rule({ how: 'up', amount: '7.5' }))).toBe(107_500);
    expect(applyRule(100_000, rule({ how: 'down', amount: '10', round: '9' }))).toBe(89_900);
    expect(applyRule(100_000, rule({ how: 'down', unit: 'rupees', amount: '50' }))).toBe(95_000);
    expect(applyRule(100_000, rule({ how: 'set', unit: 'rupees', amount: '799' }))).toBe(79_900);
    expect(['', '0', 'x', '1.234'].map((amount) => ruleAmount(rule({ amount })))).toEqual([null, null, null, null]);
    expect(ruleAmount(rule({ how: 'down', amount: '100' }))).toBeNull();
  });
  it('refuses above the MRP and below the floor, or fits them, and saves all or nothing', () => {
    const items = priceItems(d(), stockByBatch(d().movements)).filter((i) => matchesFilter(i, { ...NO_FILTER, search: 'SD-501' }));
    expect(items.length).toBeGreaterThan(1);
    const up = previewPrices(items, rule({ amount: '900' }));
    expect(up.every((r) => r.problem === 'Above the MRP')).toBe(true);
    expect(() => changePricesHere(up, 'x', 'st-owner')).toThrow(/above the mrp/);
    const fitted = previewPrices(items, rule({ amount: '900', mrp: 'fit' }));
    expect(fitted.every((r) => r.problem === null && r.mrp === r.list)).toBe(true);
    expect(needsClosedShifts(fitted)).toBe(true);
    expect(tagsWrong(fitted).length).toBeGreaterThanOrEqual(items.length);
    const down = previewPrices(items, rule({ how: 'down', amount: '95' }));
    expect(down.every((r) => r.problem === 'Below the floor price')).toBe(true);
    const low = previewPrices(items, rule({ how: 'down', amount: '95', floor: 'fit' }));
    expect(low.every((r) => r.warning === 'Below cost')).toBe(true);
    expect(() => changePricesHere(low, 'x', 'st-manager')).toThrow(/Only the owner/);
    expect(changePricesHere(low, 'Clearance', 'st-owner')).toBe(low.length);
    expect(d().variants.find((v) => v.id === SIZE)!.listPrice).toBe(low.find((r) => r.variantId === SIZE)!.list);
    expect(d().batches.find((b) => b.id === LOT)!.floorPrice).toBe(low.find((r) => r.variantId === SIZE)!.list);
    expect(usePriceChanges.getState().list[0]!.note).toBe('Clearance');
    // The same rows again: the price is no longer the one that was seen.
    expect(() => changePricesHere(low, 'x', 'st-owner')).toThrow(/changed meanwhile/);
  });
});

describe('stock from a file', () => {
  const check = (rows: string[][], left?: Set<number>) => checkImport(rows, d(), CATEGORY_DEFAULTS, left);
  const [head, a, b] = TEMPLATE as [string[], string[], string[]];
  const row = (change: Record<number, string>) => a.map((c, i) => change[i] ?? c);
  it('takes its own template and makes designs, sizes and one lot', () => {
    const c = check(TEMPLATE);
    expect(c.rows.map((r) => [r.errors, r.warnings, r.isNew])).toEqual([[[], [], true], [[], [], true]]);
    const plan = planImport(c.rows, new Set(), d(), CATEGORY_DEFAULTS, d().settings, colourHex);
    expect(plan.designs).toHaveLength(1);
    const value = bookStock();
    importStockHere({ kind: 'opening', receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0, lines: plan.lines }, plan.designs, 'st-owner');
    expect(bookStock() - value).toBe(9 * 60_000);
    expect(shelfValue()).toBe(bookStock());
  });
  it('names every mistake by its row', () => {
    const c = check([
      ['My stock list'], head, row({ 5: '2.5' }), row({ 4: '', 6: 'abc' }), row({ 4: '10', 7: '1300' }), row({ 4: '11', 9: '1100' }), row({ 4: '12', 1: 'Other name' }), row({ 4: '12' }), row({ 0: 'ZZ-1', 1: '', 2: 'boots' }), [], row({ 0: '' }),
    ]);
    expect(c.rows.map((r) => [r.row, r.errors.join('|')])).toEqual([
      [3, 'Pairs "2.5" is not a whole number up to 9999'],
      [4, 'Size is empty|Cost "abc" is not an amount'],
      [5, 'Selling price ₹1,300.00 is above the MRP ₹1,200.00'],
      [6, 'Floor price ₹1,100.00 is above the selling price'],
      [7, 'MJ-201 has another name in row 3'],
      [8, 'The same design, colour and size is in row 7'],
      [9, expect.stringMatching(/^A new design needs its name\|Category "boots" is not known/)],
      [11, 'Design no. is empty'],
    ]);
    expect(() => planImport(c.rows, new Set(), d(), CATEGORY_DEFAULTS, d().settings, colourHex)).toThrow(/Correct 8 rows/);
    expect(check([['a', 'b'], ['1', '2']]).error).toMatch(/No headings/);
    expect(check([head.filter((h) => h !== 'MRP'), a]).error).toBe('These columns are missing: MRP');
  });
  it('knows other headings, old designs and a floor that is not typed', () => {
    const v = d().variants.find((x) => x.id === SIZE)!;
    const c = check([['Article', 'Item', 'Color', 'Size', 'Qty', 'Rate', 'Price', 'MRP'], ['sd-501', '', v.colour.toUpperCase(), v.size, '3', '1,250.50', '2000', '2500']]);
    expect(c.rows[0]).toMatchObject({ designNo: 'SD-501', colour: v.colour, isNew: false, pairs: 3, cost: 125_050, list: 200_000, floor: 200_000, errors: [] });
    expect(c.rows[0]!.warnings.join()).toMatch(/Selling price changes from/);
  });
  it('takes a brand from any row of a new design, and prices can be chosen by it', () => {
    const c = check([head, a, [...b.slice(0, 11), ' Desi  Walk '], [...row({ 4: '10' }).slice(0, 11), 'Other']]);
    expect(c.rows.map((r) => r.errors)).toEqual([[], [], ['MJ-201 has another brand in row 2']]);
    const plan = planImport(c.rows, new Set([4]), d(), CATEGORY_DEFAULTS, d().settings, colourHex);
    expect(plan.designs[0]!.brand).toBe('Desi Walk');
    importStockHere({ kind: 'opening', receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0, lines: plan.lines }, plan.designs, 'st-owner');
    const items = priceItems(d(), stockByBatch(d().movements));
    expect(items.filter((i) => matchesFilter(i, { ...NO_FILTER, brand: 'Desi Walk' })).map((i) => i.variant.size)).toEqual(['8', '9']);
    expect(brandsOf(d().designs)).toEqual(['Desi Walk']);
    expect(check([head, row({ 0: 'X-1', 11: 'DESI walk' })]).rows[0]!.brand).toBe('Desi Walk');
    expect(check([head, [...a.slice(0, 11), 'Bata']]).rows[0]!.warnings.join()).toMatch(/that brand stays/);
  });
  it('does not compare with rows that are left out', () => {
    const rows = [head, a, a, b];
    expect(check(rows).rows[1]!.errors).toHaveLength(1);
    expect(check(rows, new Set([2])).rows[1]!.errors).toEqual([]);
  });
  it('checks 2,000 rows quickly', () => {
    const many = [head, ...Array.from({ length: 2000 }, (_, i) => row({ 0: `BIG-${Math.floor(i / 10)}`, 4: String(i % 10 + 1) }))];
    const start = performance.now();
    const c = check(many);
    const plan = planImport(c.rows, new Set(), d(), CATEGORY_DEFAULTS, d().settings, colourHex);
    expect(performance.now() - start).toBeLessThan(1000);
    expect([plan.designs.length, plan.lines.length]).toEqual([200, 2000]);
  });
  it('brings in people, and nobody twice', () => {
    const c = checkParties(PARTY_TEMPLATE, 'vendor', d().parties);
    expect(c.rows[0]).toMatchObject({ mobile: '9876543210', stateCode: '08', creditLimit: 5_000_000, creditDays: 30, errors: [] });
    importPartiesHere('vendor', c.rows, 'st-owner');
    expect(checkParties(PARTY_TEMPLATE, 'vendor', d().parties).rows[0]!.errors).toEqual(['This mobile is already in the shop']);
    const bad = checkParties([['Name', 'Phone', 'GST'], ['A', '+91 98765 43211', ''], ['B', '123', '27ABCDE1234F1Z9'], ['', '', ''], ['a', '9876543211', '']], 'vendor', []);
    expect(bad.rows.map((r) => r.errors.length)).toEqual([0, 2, 1]);
  });
});

describe('orders to vendors', () => {
  const order = (no: number, at: string, qty: number, more: Partial<PlacedOrder> = {}): PlacedOrder => ({ id: `o${no}`, no, at, by: 'x', vendor: 'V', vendorId: 'v1', lines: [{ variantId: 'a', qty }], ...more });
  const lot = (lotNo: number, qtyReceived: number) => ({ id: `b${lotNo}`, variantId: 'a', lotNo, qtyReceived, vendor: 'V', receivedAt: '2026-01-01' }) as Batch;
  const bill = (lotNo: number, createdAt: string, more: Partial<Purchase> = {}) => ({ lotNo, createdAt, kind: 'purchase', vendorId: 'v1', ...more }) as Purchase;
  const due = (o: PlacedOrder[], b: Batch[], p: Purchase[]) => Object.fromEntries(orderStates(o, b, p).map((s) => [s.order.no, [s.lines[0]!.got, s.due]]));
  it('uses the oldest order first, and only what this vendor sent after the order', () => {
    const orders = [order(2, '2026-02-02', 5), order(1, '2026-02-01', 5)];
    expect(due(orders, [lot(1, 7)], [bill(1, '2026-02-03')])).toEqual({ 1: [5, 0], 2: [2, 3] });
    expect(due(orders, [lot(1, 7)], [bill(1, '2026-01-31')])).toEqual({ 1: [0, 5], 2: [0, 5] });
    expect(due(orders, [lot(1, 7)], [bill(1, '2026-02-03', { vendorId: 'v2' })])).toEqual({ 1: [0, 5], 2: [0, 5] });
    expect(due(orders, [lot(1, 7)], [bill(1, '2026-02-03', { kind: 'opening' })])).toEqual({ 1: [0, 5], 2: [0, 5] });
  });
  it('a closed order keeps what it got and wants no more', () => {
    const orders = [order(1, '2026-02-01', 5, { closed: { at: '2026-02-05', by: 'x' } }), order(2, '2026-02-02', 5)];
    expect(due(orders, [lot(1, 3), lot(2, 4)], [bill(1, '2026-02-03'), bill(2, '2026-02-06')])).toEqual({ 1: [3, 0], 2: [4, 1] });
  });
  it('says when it is late', () => {
    const s = (more: Partial<PlacedOrder>, got = 0) => orderStatus(orderStates([order(1, '2026-02-01', 5, more)], [lot(1, got)], [bill(1, '2026-02-03')])[0]!, '2026-02-10');
    expect([s({}), s({}, 2), s({ dueOn: '2026-02-09' }, 2), s({ dueOn: '2026-02-10' }), s({ dueOn: '2026-02-09' }, 5)]).toEqual(['waiting', 'part', 'late', 'waiting', 'done']);
  });
});

it('shows a design as colour by size, and where a missing size is', () => {
  const lotsOf = new Map([['v8', [{ id: 'b8' } as Batch]], ['v9', [{ id: 'b9' } as Batch]]]);
  const design = { id: 'd', name: 'Mojdi', designNo: 'M', category: 'mojdi', occasion: '', searchTerms: '' } as never;
  const variants = [{ id: 'v9', designId: 'd', size: '9', colour: 'Red' }, { id: 'v8', designId: 'd', size: '8', colour: 'Red' }] as never;
  const place = (id: string, pairs: [string, number][], kept: [string, number][] = [], coming: [string, number][] = []) => ({ id, name: id, pairs: new Map(pairs), kept: new Map(kept), coming: new Map(coming) });
  const places = [place('Shop', [['b8', 1], ['b9', 2]], [['b8', 1]], [['b9', 3]]), place('Godown', [['b8', 4]])];
  const m = sizeMatrix(design, variants, lotsOf, places, true);
  expect(m.sizes).toEqual(['8', '9']);
  expect(m.rows.map((r) => [r.label, r.total, r.cells])).toEqual([
    ['Shop', 3, [{ pairs: 1, kept: 1, coming: 0 }, { pairs: 2, kept: 0, coming: 3 }]], ['Godown', 4, [{ pairs: 4, kept: 0, coming: 0 }, { pairs: 0, kept: 0, coming: 0 }]],
  ]);
  expect(sizeMatrix(design, variants, lotsOf, places, false).rows[0]).toMatchObject({ label: 'Red', total: 7 });
  expect(gapsAt(design, variants, lotsOf, places, 'Shop').map((g) => [g.variant.size, g.at])).toEqual([['8', [{ name: 'Godown', free: 4 }]]]);
  expect(findDesigns([design], variants, 'mojdi 8')).toMatchObject({ size: '8', designs: [{ id: 'd' }] });
  expect(findDesigns([design], variants, 'mojdi 7').designs).toEqual([]);
});

it('keeps the shelf of a design per place', () => {
  const { setShelf } = useShelves.getState();
  expect(() => setShelf('d', 'p', 'B3', 'st-priya')).toThrow(/Only the owner/);
  setShelf('d', 'p', ' B3 ', 'st-manager');
  expect(useShelves.getState().at).toEqual({ [shelfKey('d', 'p')]: 'B3' });
  setShelf('d', 'p', '', 'st-owner');
  expect(useShelves.getState().at).toEqual({});
});
