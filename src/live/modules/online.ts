import type { OnlineConfig, OnlineOrder, OrderStatus } from '../../data/online';
import { useOnline } from '../../data/onlineStore';
import { readFound, type FoundBills } from '../snapshot';
import type { LiveModule } from './types';

interface OnlineAnswer {
  config: OnlineConfig;
  published: string[];
  orders: {
    id: string; no: string; at: string; name: string; mobile: string | null; method: OnlineOrder['method']; address: string | null; note: string | null; consent: boolean;
    total: number; status: OrderStatus; hold_location: string | null; hold_until: string | null; lines: { variant_id: string; qty: number; price: number }[];
    lots: { batch_id: string; qty: number }[]; events: { at: string; status: OrderStatus; staff_id: string | null; note: string | null }[];
    bill: { id: string; no: string; cancelled: boolean } | null;
  }[];
  bills: FoundBills['bills'];
}
const iso = (t: string) => new Date(t).toISOString();

const toOrder = (o: OnlineAnswer['orders'][number]): OnlineOrder => ({
  id: o.id, no: o.no, at: iso(o.at), name: o.name, mobile: o.mobile ?? '', method: o.method, consent: o.consent, total: o.total, status: o.status,
  lines: o.lines.map((l) => ({ variantId: l.variant_id, qty: l.qty, price: l.price })),
  history: o.events.map((e) => ({ at: iso(e.at), status: e.status, ...(e.staff_id ? { staffId: e.staff_id } : {}), ...(e.note ? { text: e.note } : {}) })),
  ...(o.address ? { address: o.address } : {}), ...(o.note ? { note: o.note } : {}),
  ...(o.hold_location && o.hold_until ? { hold: { locationId: o.hold_location, until: iso(o.hold_until), lots: o.lots.map((l) => ({ batchId: l.batch_id, qty: l.qty })) } } : {}),
  ...(o.bill ? { billId: o.bill.id, billNo: o.bill.no, billCancelled: o.bill.cancelled } : {}),
});

/** Always here: a pair kept for an online order is not for sale at the counter. */
export const online: LiveModule<OnlineAnswer> = {
  name: 'online', counter: ['online'], office: ['online'], fn: 'live_online', always: true,
  fill: (a, snapshot, state) => {
    useOnline.setState({ config: a.config, published: a.published, orders: a.orders.map(toOrder) });
    // Online bills made in the office, whose cash went into this counter's drawer: the shift must count them.
    const known = new Set(state.bills.map((b) => b.id));
    const extra = readFound({ bills: a.bills.filter((b) => !known.has(b.id)), returns: [] }, snapshot).bills;
    return extra.length > 0 ? { bills: [...state.bills, ...extra].sort((x, y) => y.billedAt.localeCompare(x.billedAt)) } : {};
  },
};
