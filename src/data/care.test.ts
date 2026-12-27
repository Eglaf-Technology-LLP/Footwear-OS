import { beforeEach, describe, expect, it } from 'vitest';
import {
  addRepair, addRequest, askedOf, factsOf, failRows, isLate, missedRows, missedSizes, placesFor, repairStatus, repairText, similarHere, stepRepair, stepRequest, tellText, useCare,
  waitingPeople, wishText, type RepairInput,
} from './care';
import { deleteCustomer } from './customersStore';
import { sumByVariant } from './lots';
import { resetModuleStores } from './moduleStore';
import { addDays } from './period';
import { localDay } from './purchase';
import { DEFAULT_RULES, suggest } from './reorder';
import { MAIN_LOCATION, stockByBatch } from './selectors';
import { useData } from './store';

const d = () => useData.getState();
const today = localDay();
const sandal = () => d().designs.find((x) => x.designNo === 'SD-501')!;
const size = (designId: string, s: string) => d().variants.find((v) => v.designId === designId && v.size === s)!;
const free = () => new Map([[MAIN_LOCATION, stockByBatch(d().movements, MAIN_LOCATION)]]);
beforeEach(() => {
  d().resetDemo();
  resetModuleStores();
});

describe('a size that is not here', () => {
  it('is noted in one tap, as a size of the list, a new size or only words', () => {
    const v = size(sandal().id, '8');
    expect(addRequest({ variantId: v.id }, 'st-priya')).toMatchObject({ variantId: v.id, designId: sandal().id, size: '8', value: v.listPrice });
    // Typed by hand, but the size is in the list after all
    expect(addRequest({ designId: sandal().id, size: ' 8 ' }, 'st-priya').variantId).toBe(v.id);
    const big = addRequest({ designId: sandal().id, size: '13' }, 'st-priya');
    expect(big.variantId).toBeUndefined();
    expect(wishText(big, d())).toBe('Daily wear sandal size 13');
    expect(addRequest({ what: 'White sports shoes', size: '9' }, 'st-priya')).toMatchObject({ what: 'White sports shoes', size: '9', value: 0 });
    expect(() => addRequest({ designId: sandal().id }, 'st-priya')).toThrow(/size/);
    expect(() => addRequest({ what: ' ' }, 'st-priya')).toThrow(/asked for/);
    expect(() => addRequest({ variantId: v.id, mobile: '12345' }, 'st-priya')).toThrow(/10-digit/);
    expect(() => addRequest({ variantId: v.id, name: 'Ravi' }, 'st-priya')).toThrow(/mobile/);
    expect(() => addRequest({ variantId: v.id }, 'nobody')).toThrow(/PIN/);
  });

  it('shows where it is and what is like it', () => {
    const v = size(sandal().id, '8');
    expect(placesFor({ variantId: v.id }, d(), free())).toEqual([{ locationId: MAIN_LOCATION, pairs: 4 }]);
    expect(placesFor({ designId: sandal().id, size: '8' }, d(), free())).toEqual([{ locationId: MAIN_LOCATION, pairs: 4 }]);
    expect(placesFor({ what: 'Sandal', size: '8' }, d(), free())).toEqual([]);
    const pairs = sumByVariant(d().batches, stockByBatch(d().movements));
    const mojdi = d().designs.find((x) => x.category === 'mojdi')!;
    const like = similarHere(mojdi, '8', d(), pairs);
    expect(like.length).toBeGreaterThan(0);
    for (const x of like) {
      expect(x).toMatchObject({ size: '8' });
      expect(x.designId).not.toBe(mojdi.id);
      expect(d().designs.find((y) => y.id === x.designId)!.category).toBe('mojdi');
      expect(pairs.get(x.id)).toBeGreaterThan(0);
    }
    expect(similarHere(mojdi, '8', d(), new Map())).toEqual([]);
  });

  it('keeps the number only until the person was served', () => {
    const v = size(sandal().id, '8');
    const r = addRequest({ variantId: v.id, name: 'Ravi', mobile: '9810000001' }, 'st-priya');
    addRequest({ variantId: v.id }, 'st-priya');
    expect(waitingPeople(useCare.getState().requests).map((x) => x.id)).toEqual([r.id]);
    expect(tellText(r, wishText(r, d()), { businessName: 'Mojdi House', storeName: 'Main', phone: '' })).toBe('Namaste Ravi, Daily wear sandal Black size 8 that you asked for has come.\nSee it at Mojdi House, Main. Pairs are few, so please come soon.');
    stepRequest(r.id, 'told');
    expect(waitingPeople(useCare.getState().requests)[0]!.toldAt).toBeTruthy();
    stepRequest(r.id, 'bought');
    expect(waitingPeople(useCare.getState().requests)).toEqual([]);
    expect(JSON.stringify(useCare.getState().requests)).not.toMatch(/9810000001|Ravi/);
  });

  it('adds up what was missed, and buying listens to it', () => {
    const v = size(sandal().id, '8');
    const [a, b, , wrong] = [1, 2, 3, 4].map(() => addRequest({ variantId: v.id }, 'st-priya'));
    addRequest({ what: 'Sports shoes', size: '9' }, 'st-priya');
    stepRequest(a!.id, 'bought');
    stepRequest(wrong!.id, 'mistake');
    useCare.setState((s) => ({ requests: s.requests.map((r) => (r.id === b!.id ? { ...r, at: `${addDays(today, -40)}T06:30:00.000Z` } : r)) }));
    const facts = factsOf(useCare.getState().requests);
    const rows = missedRows(facts, d());
    expect(rows[0]).toMatchObject({ size: '8', times: 3, bought: 1, lost: 2 * v.listPrice, last: today });
    expect(rows[1]).toMatchObject({ item: 'Sports shoes', size: '9', times: 1, lost: 0 });
    expect(missedSizes(rows)).toEqual([{ size: '8', times: 3 }, { size: '9', times: 1 }]);
    // One was bought later, so it is a sale already
    expect(askedOf(facts).get(v.id)).toEqual({ days30: 1, days90: 2 });
    const x = { variantId: v.id, speed: { sold30: 2, sold90: 6 }, min: 0, inStock: 0, onWay: 0, ordered: 0, promised: 0, daysHere: 200 };
    expect(suggest(x, DEFAULT_RULES).suggested).toBe(2);
    const s = suggest({ ...x, asked: { days30: 3, days90: 3 } }, DEFAULT_RULES);
    expect(s).toMatchObject({ suggested: 5, asked30: 3 });
    expect(s.how).toMatch(/^Sold 2 and 3 more asked for when there was none, in 30 days, so 30 days need 5\./);
  });
});

describe('repairs and complaints', () => {
  const lot = () => d().batches.find((b) => b.variantId === size(sandal().id, '8').id)!;
  const input = (x: Partial<RepairInput> = {}): RepairInput => ({ kind: 'complaint', name: 'Ravi', mobile: '9810000001', batchId: lot().id, problem: 'sole', charge: 0, dueOn: addDays(today, 3), ...x });

  it('has a slip number, a promised day and an end', () => {
    const r = addRepair(input({ charge: 15_000, note: 'Left foot' }), '', 'st-priya');
    expect(r.no).toMatch(/^REP\/\d{4}\/0000001$/);
    expect(addRepair(input({ name: 'Asha', mobile: '' }), '', 'st-priya').no).toMatch(/0000002$/);
    const now = () => useCare.getState().repairs.find((x) => x.id === r.id)!;
    const shop = { businessName: 'Mojdi House', storeName: 'Main', phone: '' };
    expect(repairText(now(), 'Sandal', shop)).toMatch(/we have your pair: Sandal, slip REP.*\nCharge: ₹150\n/);
    expect(isLate(now(), addDays(today, 4))).toBe(true);
    expect(() => stepRepair(r.id, { step: 'sent', sentTo: ' ' }, 'st-priya')).toThrow(/who repairs/);
    stepRepair(r.id, { step: 'sent', sentTo: 'Ramu mochi' }, 'st-priya');
    expect(repairStatus(now())).toBe('sent');
    stepRepair(r.id, { step: 'ready' }, 'st-priya');
    expect(isLate(now(), addDays(today, 4))).toBe(false);
    expect(repairText(now(), 'Sandal', shop)).toMatch(/ready/);
    stepRepair(r.id, { step: 'given', outcome: 'repaired' }, 'st-priya');
    expect(repairStatus(now())).toBe('closed');
    expect(() => stepRepair(r.id, { step: 'ready' }, 'st-priya')).toThrow(/already given back/);
    expect(() => addRepair(input({ name: '', mobile: '' }), '', 'st-priya')).toThrow(/name or mobile/);
    expect(() => addRepair(input({ dueOn: addDays(today, -1) }), '', 'st-priya')).toThrow(/promised day/);
    const { batchId: _b, ...none } = input();
    expect(() => addRepair(none, '', 'st-priya')).toThrow(/which pair/);
    expect(addRepair({ ...none, item: 'Old boots' }, '', 'st-priya').item).toBe('Old boots');
  });

  it('shows whose goods fail, by the pairs that left the shop', () => {
    addRepair(input(), '', 'st-priya');
    addRepair(input({ problem: 'strap' }), '', 'st-priya');
    addRepair(input({ problem: 'strap' }), '', 'st-priya');
    addRepair(input({ problem: 'size' }), '', 'st-priya');
    const stock = stockByBatch(d().movements);
    const own = d().batches.filter((b) => b.vendor === lot().vendor);
    for (const b of own) stock.set(b.id, b.qtyReceived);
    expect(failRows(useCare.getState().repairs, 'vendor', d(), stock)).toEqual([{ key: lot().vendor, name: lot().vendor, problems: 3, sold: 0, percent: null, most: 'strap' }]);
    stock.set(lot().id, lot().qtyReceived - 4);
    expect(failRows(useCare.getState().repairs, 'design', d(), stock)[0]).toMatchObject({ name: 'SD-501 Daily wear sandal', sold: 4, percent: 75 });
  });

  it('keeps a customer while a pair is here, and forgets them after', () => {
    d().saveParty({ kind: 'customer', name: 'Gita Rao', mobile: '9810000055' }, 'st-owner');
    const c = d().parties.find((p) => p.name === 'Gita Rao')!;
    const r = addRepair(input({ name: c.name, mobile: c.mobile! }), 'data:image/jpeg;base64,xx', 'st-priya');
    addRequest({ variantId: size(sandal().id, '8').id, mobile: c.mobile!, name: c.name }, 'st-priya');
    expect(() => deleteCustomer(c.id, 'st-owner')).toThrow(/still here for repair/);
    stepRepair(r.id, { step: 'given', outcome: 'not_repaired' }, 'st-priya');
    deleteCustomer(c.id, 'st-owner');
    expect(JSON.stringify(useCare.getState())).not.toMatch(new RegExp(`${c.mobile}|${c.name}|data:image`));
  });
});
