import { DEFAULT_RULES } from '../../data/reorder';
import { useReorder } from '../../data/reorderStore';
import { keepDraft } from '../drafts';
import type { LiveModule } from './types';

interface Answer {
  rules: { cover_days: number; count_wholesale: boolean } | null;
  minimums: Record<string, number>;
  orders: { id: string; at: string; by: string; vendor: string; lines: { variant_id: string; qty: number }[] }[];
  sold: { variant_id: string; last_sold: string; retail30: number; retail90: number; all30: number; all90: number }[];
  promised: Record<string, number>;
}

keepDraft('to-buy', useReorder, 'typed');

/** Rules, minimums, orders with vendors, and the sales of every counter for the whole time. */
export const reorder: LiveModule<Answer> = {
  name: 'reorder', counter: [], office: ['reorder', 'clearance'], fn: 'reorder_data',
  fill: (data) => {
    useReorder.setState({
      rules: data.rules ? { coverDays: data.rules.cover_days, countWholesale: data.rules.count_wholesale } : DEFAULT_RULES,
      min: data.minimums,
      // Compared as text with the time of a delivery, so both are written the same way.
      placed: data.orders.map((o) => ({ id: o.id, at: new Date(o.at).toISOString(), by: o.by, vendor: o.vendor, lines: o.lines.map((l) => ({ variantId: l.variant_id, qty: l.qty })) })),
      server: {
        sold: data.sold.map((s) => ({ variantId: s.variant_id, lastSold: new Date(s.last_sold).toISOString(), retail: [s.retail30, s.retail90], all: [s.all30, s.all90] })),
        promised: data.promised,
      },
    });
  },
};
