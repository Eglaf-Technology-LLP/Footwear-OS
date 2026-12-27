import { useMemo } from 'react';
import { LIVE } from '../../data/mode';
import type { PlacedOrder } from '../../data/reorder';
import { useReorder } from '../../data/reorderStore';
import type { View } from '../../live/period';
import { useServer } from '../../live/serverAnswer';

interface Answer {
  stamp: string;
  orders: {
    id: string; no: number; at: string; by: string; vendor_id: string; vendor: string; due_on: string | null; note: string | null;
    closed_at: string | null; closed_by: string | null; lines: { variant_id: string; qty: number }[];
  }[];
}

/** Every order to a vendor, the closed ones too. Null on a database that cannot number them yet. */
export function useVendorOrders(): View<PlacedOrder[]> {
  const placed = useReorder((s) => s.placed);
  const { data: got, ...rest } = useServer<Answer>('vendor_order_list', {});
  const live = useMemo(() => got && got.orders.map((o): PlacedOrder => ({
    // Compared as text with the time of a delivery, so both are written the same way.
    id: o.id, no: o.no, at: new Date(o.at).toISOString(), by: o.by, vendorId: o.vendor_id, vendor: o.vendor, lines: o.lines.map((l) => ({ variantId: l.variant_id, qty: l.qty })),
    ...(o.due_on ? { dueOn: o.due_on } : {}), ...(o.note ? { note: o.note } : {}), ...(o.closed_at ? { closed: { at: new Date(o.closed_at).toISOString(), by: o.closed_by ?? '' } } : {}),
  })), [got]);
  return { ...rest, data: LIVE ? live : placed };
}
