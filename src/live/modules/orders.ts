import type { Order, OrderItem, OrderStage, PriceApproval } from '../../data/orders';
import { useOrders } from '../../data/ordersStore';
import { formatINR } from '../../domain/money';
import { filled, iso } from '../snapshot';
import type { LiveModule } from './types';

interface Row {
  id: string; no: number; at: string; booked_by: string; customer_id: string; occasion: string; function_on: string; ready_by: string; note: string | null;
  cancelled_at: string | null; cancelled_by: string | null; cancel_reason: string | null; refunded: number | null; kept: number | null;
  stage: OrderStage; advance_left: number; advance_taken: number; advance_out: number;
  approval: { request_id: string; by: string; off: number; owner: boolean } | null;
  bill: { id: string; no: string; total: number; at: string } | null;
  job: { id: string; no: number; karigar_id: string; due_on: string } | null;
  items: {
    id: string; person: string; size: string | null; foot_mm: number | null; design_id: string; colour: string; details: string | null; has_photo: boolean;
    list_price: number; price: number; floor_price: number; batch_id: string | null; held_at: string | null;
  }[];
  events: { at: string; by: string; text: string }[];
}
export interface OrdersAnswer { orders: Row[]; sizes: Record<string, Record<string, string>> }

function toOrder(o: Row): Order {
  return filled<Order>({
    id: o.id, no: o.no, at: iso(o.at), bookedBy: o.booked_by, customerId: o.customer_id, occasion: o.occasion, functionDate: o.function_on, readyBy: o.ready_by, note: o.note,
    items: o.items.map((i) => filled<OrderItem>({
      id: i.id, person: i.person, size: i.size, footMm: i.foot_mm, designId: i.design_id, colour: i.colour, details: i.details, hasPhoto: i.has_photo || undefined,
      listPrice: i.list_price, price: i.price, floor: i.floor_price, batchId: i.batch_id, heldAt: i.held_at,
    })),
    approval: o.approval ? ({ requestId: o.approval.request_id, by: o.approval.by, off: o.approval.off, owner: o.approval.owner } satisfies PriceApproval) : undefined,
    cancelled: o.cancelled_at ? { at: iso(o.cancelled_at), by: o.cancelled_by ?? '', reason: o.cancel_reason ?? '', refunded: o.refunded ?? 0, kept: o.kept ?? 0 } : undefined,
    history: o.events.map((e) => ({ at: iso(e.at), by: e.by, text: e.text.replace(/(\d+) paise off$/, (_, p: string) => `${formatINR(Number(p))} off`) })),
    live: filled<NonNullable<Order['live']>>({
      stage: o.stage, taken: o.advance_taken, refunded: o.advance_out, left: o.advance_left,
      bill: o.bill ? { id: o.bill.id, billNo: o.bill.no, total: o.bill.total, at: iso(o.bill.at) } : undefined,
      job: o.job ? { id: o.job.id, no: o.job.no, karigarId: o.job.karigar_id, dueOn: o.job.due_on } : undefined,
    }),
  });
}

export const orders: LiveModule<OrdersAnswer> = {
  name: 'orders', counter: ['orders'], office: ['orders'], fn: 'live_orders',
  fill(data, _snapshot, state) {
    useOrders.setState({ orders: data.orders.map(toOrder) });
    const orderOf = new Map(data.orders.flatMap((o) => (o.bill ? [[o.bill.id, o.id] as const] : [])));
    return {
      parties: state.parties.map((p) => (data.sizes[p.id] ? { ...p, sizes: data.sizes[p.id]! } : p)),
      bills: state.bills.map((b) => (orderOf.has(b.id) ? { ...b, orderId: orderOf.get(b.id)! } : b)),
    };
  },
};
