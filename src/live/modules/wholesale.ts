import type { Carton, Dispatch, ListId, PriceLists, SalesOrder, Transport } from '../../data/wholesale';
import { useWholesale } from '../../data/wholesaleStore';
import { filled, iso, readFound, type FoundBills } from '../snapshot';
import type { LiveModule } from './types';

export interface WholesaleAnswer {
  rates: { design_id: string; list: ListId; rate: number; by_owner: boolean; by: string; at: string }[];
  orders: {
    id: string; no: number; party_id: string; at: string; by: string; due_on: string | null; note: string | null; broker_id: string | null; broker_bps: number;
    closed_at: string | null; closed_by: string | null; close_reason: string | null;
    lines: { variant_id: string; qty: number; rate: number; list_rate: number | null; owner_rate: boolean }[];
  }[];
  dispatches: {
    id: string; order_id: string; bill_id: string; at: string; by: string; location_id: string; transporter_id: string | null; lr_no: string | null;
    vehicle_no: string | null; eway_no: string | null; freight: number; freight_by: Transport['freightBy']; commission: number; sent: Record<string, number>;
    cartons: { no: number; variant_id: string; qty: number }[];
  }[];
  bills: FoundBills['bills'];
}

export const wholesale: LiveModule<WholesaleAnswer> = {
  name: 'wholesale', counter: [], office: ['wholesale'], fn: 'live_wholesale',
  fill(data, snapshot, state) {
    const lists: PriceLists = {};
    for (const r of data.rates) lists[r.design_id] = { ...lists[r.design_id], [r.list]: { rate: r.rate, at: iso(r.at), by: r.by, byOwner: r.by_owner } };
    const orders = data.orders.map((o) => filled<SalesOrder>({
      id: o.id, no: `SO-${o.no}`, partyId: o.party_id, at: iso(o.at), by: o.by, dueOn: o.due_on, note: o.note, brokerId: o.broker_id, brokerBps: o.broker_bps,
      lines: o.lines.map((l) => filled<SalesOrder['lines'][number]>({ variantId: l.variant_id, qty: l.qty, rate: l.rate, listRate: l.list_rate, ownerRate: l.owner_rate })),
      closed: o.closed_at ? { at: iso(o.closed_at), by: o.closed_by ?? '', reason: o.close_reason ?? '' } : undefined,
    }));
    const dispatches = data.dispatches.map((d): Dispatch => {
      const cartons = new Map<number, Carton>();
      for (const c of d.cartons) cartons.set(c.no, { ...cartons.get(c.no), [c.variant_id]: c.qty });
      return {
        id: d.id, orderId: d.order_id, billId: d.bill_id, at: iso(d.at), by: d.by, place: d.location_id, cartons: [...cartons.values()], sent: d.sent, commission: d.commission,
        transport: filled<Transport>({ transporterId: d.transporter_id, lrNo: d.lr_no, vehicleNo: d.vehicle_no, ewayNo: d.eway_no, freight: d.freight, freightBy: d.freight_by }),
      };
    });
    const s = useWholesale.getState();
    // What was packed for a dispatch that has arrived after a lost answer must not be sent once more.
    const here = new Set(dispatches.map((d) => d.id));
    const arrived = new Set(Object.entries(s.sending).filter(([, id]) => here.has(id)).map(([orderId]) => orderId));
    const without = <T,>(rows: Record<string, T>) => (arrived.size ? Object.fromEntries(Object.entries(rows).filter(([id]) => !arrived.has(id))) : rows);
    useWholesale.setState({ lists, orders, dispatches, packing: without(s.packing), sending: without(s.sending), oldBills: readFound({ bills: data.bills, returns: [] }, snapshot).bills });
    const orderOf = new Map(dispatches.map((d) => [d.billId, d.orderId]));
    return { bills: state.bills.map((b) => (orderOf.has(b.id) ? { ...b, orderId: orderOf.get(b.id)! } : b)) };
  },
};
