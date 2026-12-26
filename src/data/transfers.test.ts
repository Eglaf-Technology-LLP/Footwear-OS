import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals } from '../domain/ledger';
import { allVouchers } from './books';
import { addScan, NOTHING_PICKED, setTyped, takeLots } from './lots';
import { resetModuleStores } from './moduleStore';
import { stockByBatch } from './selectors';
import { useCounter, useData } from './store';
import { inTransitValue, transferStatus, useTransfers } from './transfersStore';

const MAIN = 'loc-main';
const GODOWN = 'loc-godown';
const V8 = 'v-WM-101-8';
const L1 = 'b-WM-101-8-L1';
const L4 = 'b-WM-101-8-L4';
const d = () => useData.getState();
const t = () => useTransfers.getState();
const one = () => t().transfers[0]!;
const at = (place: string, batch: string) => stockByBatch(d().movements, place).get(batch) ?? 0;

/** Pairs in every place + pairs on the way, at cost, are exactly the books' stock. */
const stockMatches = () => {
  const stock = stockByBatch(d().movements);
  const real = d().batches.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0);
  expect(accountTotals(allVouchers(d())).get('stock')).toBe(real + inTransitValue(t().transfers, d().batches));
};
const type = (n: number) => t().setPicked(one().id, setTyped(NOTHING_PICKED, V8, n, d().batches));
const ask = (qty = 3) => t().request({ from: MAIN, to: GODOWN, note: '', lines: [{ variantId: V8, qty }] }, 'st-priya');

beforeEach(() => {
  d().resetDemo();
  resetModuleStores();
  useCounter.getState().clearCart();
});

describe('picking lots', () => {
  it('keeps scanned pairs in their lot and takes the rest oldest first', () => {
    const b = d().batches;
    const have = new Map([[L1, 2], [L4, 2]]);
    const p = setTyped(addScan(NOTHING_PICKED, b.find((x) => x.id === L4)!), 'v-other', 1, b);
    expect(p.count[V8]).toBe(1);
    expect(takeLots(b, have, V8, 3, p.scans, 'x')).toEqual([{ batchId: L1, qty: 2 }, { batchId: L4, qty: 1 }]);
    expect(() => takeLots(b, have, V8, 5, {}, 'Size 8')).toThrow('only 4 here');
    expect(() => takeLots(b, have, V8, 3, { [L4]: 3 }, 'Size 8')).toThrow(/more tags of lot 4/);
    expect(setTyped(p, V8, 2, b).scans).toEqual({});
  });
});

describe('transfer', () => {
  it('moves pairs, keeps them visible on the way, and settles a shortage in the books', () => {
    ask();
    type(3);
    expect(() => t().dispatch(one().id, '', 'st-priya')).toThrow(/owner or a manager/);
    t().dispatch(one().id, 'Auto', 'st-manager');
    expect([at(MAIN, L1), at(MAIN, L4), at(GODOWN, L1)]).toEqual([0, 1, 0]);
    expect(transferStatus(one())).toBe('in_transit');
    stockMatches();

    type(2);
    // The manager's device is at the sending store, so it cannot say the pairs arrived elsewhere.
    expect(() => t().receive(one().id, GODOWN, 'missing', 'st-manager')).toThrow(/Only Godown/);
    expect(() => t().receive(one().id, GODOWN, undefined, 'st-owner')).toThrow(/1 pair\(s\) are short/);
    t().receive(one().id, GODOWN, 'missing', 'st-owner');
    expect(transferStatus(one())).toBe('short');
    expect(at(GODOWN, L1)).toBe(2);
    stockMatches();

    expect(() => t().writeOff(one().id, 'Lost', 'st-manager')).toThrow(/You sent or received/);
    t().writeOff(one().id, 'Lost', 'st-owner');
    expect(transferStatus(one())).toBe('done');
    expect(accountTotals(allVouchers(d())).get('stock_loss')).toBe(195_000);
    stockMatches();
    expect(() => t().receive(one().id, GODOWN, undefined, 'st-owner')).toThrow(/Nothing/);
  });

  it('receives a missing pair later, at either place', () => {
    ask();
    type(3);
    t().dispatch(one().id, '', 'st-owner');
    t().receive(one().id, GODOWN, 'missing', 'st-owner'); // nothing arrived
    type(1);
    t().receive(one().id, MAIN, undefined, 'st-manager');
    type(2);
    t().receive(one().id, GODOWN, undefined, 'st-owner');
    expect(transferStatus(one())).toBe('done');
    stockMatches();
  });

  it('refuses more than asked, more than there is, and more than was sent', () => {
    ask(5);
    type(6);
    expect(() => t().dispatch(one().id, '', 'st-owner')).toThrow(/5 asked, not 6/);
    type(5);
    expect(() => t().dispatch(one().id, '', 'st-owner')).toThrow(/only 4 here/);
    expect(d().movements.some((m) => m.reason === 'transfer_out')).toBe(false);
    type(2);
    t().dispatch(one().id, '', 'st-owner');
    type(3);
    expect(() => t().receive(one().id, GODOWN, undefined, 'st-owner')).toThrow(/only 2/);
    expect(() => t().cancel(one().id, 'Not needed', 'st-owner')).toThrow(/already sent/);
    expect(() => t().request({ from: MAIN, to: MAIN, note: '', lines: [{ variantId: V8, qty: 1 }] }, 'st-owner')).toThrow(/different/);
  });
});
