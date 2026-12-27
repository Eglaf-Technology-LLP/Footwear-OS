import { useAdjust } from './adjust';
import { usePayables } from './payablesStore';
import type { PaperNames } from './stockLedger';
import type { DataState } from './store';
import { useTransfers } from './transfersStore';

/** The demo: what every movement of the stock belongs to. Live, the server says so. */
export function paperNames(d: Pick<DataState, 'bills' | 'salesReturns' | 'purchases' | 'stockCounts' | 'lotCorrections'>): PaperNames {
  type Name = PaperNames extends ReadonlyMap<string, infer N> ? N : never;
  const names = new Map<string, Name>();
  const note = (text: string | undefined) => (text ? { note: text } : {});
  for (const b of d.bills) names.set(b.id, { kind: 'cancel', paper: b.billNo, staffId: b.createdBy });
  for (const r of d.salesReturns) names.set(r.id, { kind: 'return', paper: r.returnNo, staffId: r.createdBy, ...note(r.reason) });
  for (const p of d.purchases) names.set(p.id, { paper: `Lot ${p.lotNo}${p.vendorBillNo ? `, bill ${p.vendorBillNo}` : ''}`, staffId: p.createdBy });
  for (const c of d.stockCounts) names.set(c.id, { kind: 'count', staffId: c.approvedBy, ...note(c.note) });
  for (const c of d.lotCorrections) names.set(c.id, { kind: 'correct', paper: `Lot ${c.lotNo}`, staffId: c.staffId, note: c.reason });
  for (const t of useTransfers.getState().transfers) names.set(t.id, { paper: t.no });
  for (const n of usePayables.getState().notes) names.set(n.id, { paper: n.no, staffId: n.by });
  for (const a of useAdjust.getState().list) names.set(a.id, { kind: 'adjust', paper: `SA-${a.no}`, reason: a.reverses ? 'reversed' : a.reason, staffId: a.staffId, ...note(a.note) });
  return names;
}

/** Every step of the transfers: + sent, - received or written off. */
export const demoWay = (): { batchId: string; qty: number; at: string }[] =>
  useTransfers.getState().transfers.flatMap((t) => [
    ...(t.dispatch?.lots ?? []).map((l) => ({ batchId: l.batchId, qty: l.qty, at: t.dispatch!.at })),
    ...[...t.receipts, ...t.writeOffs].flatMap((s) => s.lots.map((l) => ({ batchId: l.batchId, qty: -l.qty, at: s.at }))),
  ]);
