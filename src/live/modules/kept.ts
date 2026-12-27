import type { KeptPair } from '../../data/orders';
import { useOrders } from '../../data/ordersStore';
import type { CashMovement } from '../../data/types';
import { filled, iso } from '../snapshot';
import type { LiveModule } from './types';

interface Kept {
  pairs: { location_id: string | null; batch_id: string; qty: number; order_id: string; made: boolean }[];
  cash: { id: string; shift_id: string; amount: number; text: string; staff_id: string; at: string }[];
}

/** Pairs promised to wedding orders. Every screen that sells needs them, with or without internet. */
export const kept: LiveModule<Kept> = {
  name: 'kept', counter: [], office: [], fn: 'live_kept', always: true,
  fill(data, _snapshot, state) {
    useOrders.setState({
      kept: data.pairs.map((k) => filled<KeptPair>({ orderId: k.order_id, batchId: k.batch_id, qty: k.qty, locationId: k.location_id, made: k.made })),
    });
    // Online bills of the office are in this counter's list already (online.ts, filled before this one).
    const listed = new Set(state.bills.map((b) => b.id));
    const others = data.cash.filter((c) => !listed.has(c.id));
    if (others.length === 0) return;
    // Bills made in the office through this drawer are not among this counter's bills, but their cash
    // must be counted. voucherId keeps them out of the books.
    const cash = others.map((c): CashMovement => ({ id: c.id, shiftId: c.shift_id, kind: 'in', amount: c.amount, reason: c.text, staffId: c.staff_id, at: iso(c.at), voucherId: c.id }));
    return { cashMovements: [...cash, ...state.cashMovements].sort((a, b) => b.at.localeCompare(a.at)) };
  },
};
