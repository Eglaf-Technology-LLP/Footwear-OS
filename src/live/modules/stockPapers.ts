import { useStockCount } from '../../data/store';
import type { CountReason, StockCount } from '../../data/types';
import { formatINR } from '../../domain/money';
import type { LiveModule } from './types';

interface Answer {
  counts: {
    id: string; at: string; counted_by: string[]; approved_by: string; note: string | null;
    lines: { variant_id: string; expected: number; counted: number; value: number; reason: CountReason | null }[];
  }[];
  corrections: { id: string; lot_no: number; at: string; staff_id: string; reason: string; changes: string[] }[];
}

/** The database writes "cost 60000 → 58000" in paise. */
const inRupees = (text: string) =>
  text.replace(/(cost|MRP|floor|selling price) (\d+) → (\d+)/g, (_, what: string, a: string, b: string) => `${what} ${formatINR(Number(a))} → ${formatINR(Number(b))}`);

/** Past counts and lot corrections. */
export const stockPapers: LiveModule<Answer> = {
  name: 'stock-papers', counter: [], office: ['count', 'stock-in'], fn: 'stock_papers',
  fill: (data) => {
    // A count whose answer was lost turns out to be saved: it must not be saved again.
    const { sent } = useStockCount.getState();
    if (sent && data.counts.some((c) => c.id === sent)) useStockCount.getState().clearCount();
    return {
      stockCounts: data.counts.map((c): StockCount => ({
        id: c.id, at: c.at, countedBy: c.counted_by, approvedBy: c.approved_by, ...(c.note ? { note: c.note } : {}),
        lines: c.lines.map((l) => ({ variantId: l.variant_id, expected: l.expected, counted: l.counted, value: l.value, ...(l.reason ? { reason: l.reason } : {}) })),
      })),
      lotCorrections: data.corrections.map((k) => ({ id: k.id, lotNo: k.lot_no, at: k.at, staffId: k.staff_id, reason: k.reason, changes: k.changes.map(inRupees) })),
    };
  },
};
