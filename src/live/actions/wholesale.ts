import type { DispatchInput, OrderInput } from '../../data/wholesaleStore';
import { EMPTY_PACKING, type ListId, type SalesOrder, type Transport } from '../../data/wholesale';
import { lotsForPacking, useWholesale } from '../../data/wholesaleStore';
import type { Paise } from '../../domain/money';
import { theEngine } from '../account';
import { ServerError } from '../api';
import { needSeries, post, second, sentBefore, shiftFor } from './orderWork';

const get = () => useWholesale.getState();
const named = (id: string | undefined) => id || null;

/** null takes the design off this list. */
export async function setRate(designId: string, list: ListId, rate: Paise | null): Promise<void> {
  await post(`rate ${designId} ${list}`, { rate }, (api) => api.call('set_price_rate', { p_design: designId, p_list: list, p_rate: rate }));
}

export async function createOrder(input: OrderInput): Promise<Pick<SalesOrder, 'id' | 'no'>> {
  const lines = input.lines.filter((l) => l.qty !== 0);
  if (!input.partyId) throw new Error('Choose the retailer');
  if (lines.length === 0) throw new Error('Add at least one size to the order');
  const { id, answer } = await post('sales order', { ...input, lines }, (api, id, s) => api.call<number>('create_sales_order', {
    p: {
      id, business_id: s.business.id, party_id: input.partyId, due_on: input.dueOn || null, note: input.note, broker_id: named(input.brokerId),
      broker_bps: input.brokerId ? input.brokerBps : 0, lines: lines.map((l) => ({ variant_id: l.variantId, qty: l.qty, rate: l.rate })),
    },
  }));
  if (input.brokerId) useWholesale.setState((s) => ({ lastBps: { ...s.lastBps, [input.brokerId]: input.brokerBps } }));
  return { id, no: `SO-${answer}` };
}

export async function closeOrder(orderId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new Error('Give a reason');
  await post('close order', { orderId, reason: reason.trim() }, async (api, id) => {
    if (sentBefore(id) && get().orders.find((o) => o.id === orderId)?.closed) return;
    await api.call('close_sales_order', { p_order: orderId, p_reason: reason.trim() });
  });
  useWholesale.setState((s) => ({ packing: Object.fromEntries(Object.entries(s.packing).filter(([id]) => id !== orderId)) }));
}

/** Sends what is packed and makes the invoice. Gives its number. deviceId: the counter that takes the cash. */
export async function dispatch(input: DispatchInput & { deviceId?: string }): Promise<string> {
  const order = get().orders.find((o) => o.id === input.orderId);
  if (!order || order.closed) throw new Error('This order is closed');
  const cartons = (get().packing[order.id] ?? EMPTY_PACKING).cartons.filter((c) => Object.keys(c).length > 0);
  const lots = lotsForPacking(order, get().packing[order.id] ?? EMPTY_PACKING, get().dispatches, input.place);
  if (lots.length === 0) throw new Error('Pack at least one pair');
  const t = input.transport;
  if (t.ewayNo && !/^\d{12}$/.test(t.ewayNo)) throw new Error('An e-way bill number has 12 digits');
  if (t.freight > 0 && t.freightBy === 'us' && !t.transporterId) throw new Error('Choose the transporter: we owe them this freight');
  const series = needSeries(input.place);
  const shift = input.cash > 0 ? shiftFor(input.deviceId) : null;
  const before = get().sending[order.id];
  const { answer } = await post('dispatch', { ...input, lots, cartons }, (api, id) => {
    // The answer of an earlier try was lost and something was typed differently since then.
    if (before && before !== id && get().dispatches.some((d) => d.id === before)) throw new ServerError('These pairs were already sent the first time. See the invoice below.', '', true);
    useWholesale.setState((s) => ({ sending: { ...s.sending, [order.id]: id } }));
    return api.call<string>('dispatch_order', {
      p: {
        id, bill_id: second(id), order_id: order.id, location_id: input.place, device_id: series, lots: lots.map((l) => ({ batch_id: l.batchId, qty: l.qty })),
        cartons: cartons.flatMap((c, i) => Object.entries(c).map(([variant_id, qty]) => ({ no: i + 1, variant_id, qty }))),
        cash: input.cash, upi: input.upi, upi_reference: input.upiRef.trim() || null, shift_id: shift,
        transport: {
          transporter_id: named(t.transporterId), lr_no: t.lrNo ?? null, vehicle_no: t.vehicleNo ?? null, eway_no: t.ewayNo ?? null, freight: t.freight, freight_by: t.freightBy,
        },
      },
    });
  });
  // At once, also when the new list could not be loaded: what is sent must not be sent again.
  useWholesale.setState((s) => ({ packing: Object.fromEntries(Object.entries(s.packing).filter(([id]) => id !== order.id)) }));
  return answer;
}

export async function setTransport(dispatchId: string, patch: Pick<Transport, 'lrNo' | 'vehicleNo' | 'ewayNo'>): Promise<void> {
  if (patch.ewayNo && !/^\d{12}$/.test(patch.ewayNo)) throw new Error('An e-way bill number has 12 digits');
  await theEngine().change((api) => api.update('dispatches', dispatchId, { lr_no: named(patch.lrNo), vehicle_no: named(patch.vehicleNo), eway_no: named(patch.ewayNo) }));
}
