import { splitTax } from '../domain/gst';
import { closedMonth, useMonthLock } from './monthLock';
import { useExpenses } from './expenseBills';
import type { TwoBFile } from './gst2b';
import { indiaDay, NONE, sumHeads, type GstPapers, type Inward, type Outward, type Registration } from './gstBooks';
import { createModuleStore } from './moduleStore';
import type { DebitNote } from './payables';
import { usePayables } from './payablesStore';
import { useData, type DataState } from './store';

/* The demo keeps here what the live shop keeps on the server, and answers like gst_papers(). It has one firm. */

export const DEMO_FIRM = 'firm';

interface GstDeskState {
  openings: GstPapers['openings'];
  returns: GstPapers['returns'];
  files: TwoBFile[];
}
export const useGstDesk = createModuleStore<GstDeskState>('gst-desk', () => ({ openings: [], returns: [], files: [] }));

export function demoRegistration(s: DataState['settings']): Registration {
  return { key: s.gstin || DEMO_FIRM, name: s.businessName, gstin: s.gstin, state: s.stateCode.padStart(2, '0'), composition: s.composition, firmIds: [DEMO_FIRM], first: true };
}

export function demoPapers(
  d: Pick<DataState, 'bills' | 'salesReturns' | 'purchases' | 'batches' | 'vouchers'> = useData.getState(),
  notes: readonly DebitNote[] = usePayables.getState().notes, expenses = useExpenses.getState().bills, desk = useGstDesk.getState(), closings = useMonthLock.getState().closings,
): GstPapers {
  const output = new Map<string, Outward>();
  const add = (x: Omit<Outward, 'papers' | 'firm_id'>) => {
    const key = `${x.kind}|${x.month}|${x.doc_type}`;
    const was = output.get(key);
    output.set(key, was
      ? { ...was, ...sumHeads([was, x]), papers: was.papers + 1, taxable: was.taxable + x.taxable, total: was.total + x.total, nil: was.nil + x.nil }
      : { ...x, papers: 1, firm_id: DEMO_FIRM });
  };
  const nilOf = (lines: readonly { rate: number; taxable: number }[]) => lines.filter((l) => l.rate === 0).reduce((a, l) => a + l.taxable, 0);
  for (const b of d.bills) {
    if (b.status !== 'cancelled') add({ kind: 'sale', month: indiaDay(b.billedAt).slice(0, 7), doc_type: b.docType, taxable: b.taxable, total: b.total, cgst: b.cgst, sgst: b.sgst, igst: b.igst, nil: nilOf(b.lines) });
  }
  const billById = new Map(d.bills.map((b) => [b.id, b]));
  for (const r of d.salesReturns) {
    const bill = billById.get(r.billId);
    if (!bill) continue;
    const rates = [...new Set(r.lines.map((l) => l.rate))].map((rate) => splitTax(r.lines.filter((l) => l.rate === rate).reduce((a, l) => a + l.tax, 0), bill.interState ?? false));
    add({ kind: 'return', month: indiaDay(r.at).slice(0, 7), doc_type: bill.docType, taxable: r.taxable, total: r.total, ...sumHeads([NONE, ...rates]), nil: nilOf(r.lines) });
  }

  const inward: Inward[] = [];
  const base = { firm_id: DEMO_FIRM, cgst: null, sgst: null, igst: null, claim: true, reverse_charge: false, reverses: null, account: null, rate: null, note: null };
  const value = new Map<number, number>();
  for (const b of d.batches) value.set(b.lotNo, (value.get(b.lotNo) ?? 0) + b.landedCost * b.qtyReceived);
  for (const p of d.purchases) {
    const all = value.get(p.lotNo) ?? 0;
    if (!p.gst && !(p.kind === 'purchase' && p.vendorId)) continue;
    inward.push({ ...base, id: p.id, kind: 'lot', at: p.createdAt, party_id: p.vendorId ?? null, doc_no: p.vendorBillNo ?? null, doc_day: p.receivedOn, text: `Lot ${p.lotNo}`, taxable: all - Math.min(all, p.freight + p.packing + p.otherCharges), tax: p.gst ?? 0 });
  }
  for (const n of notes) inward.push({ ...base, id: n.id, kind: 'debit_note', at: n.at, party_id: n.vendorId, doc_no: n.no, doc_day: indiaDay(n.at), text: `Sent back from lot ${n.lotNo}`, taxable: -n.goods, tax: -n.gst, note: n.reason });
  const billOf = new Map(expenses.map((b) => [b.id, b]));
  for (const v of d.vouchers) {
    const reverses = v.refId?.startsWith('rev:') ? v.refId.slice(4) : null;
    const bill = billOf.get(reverses ?? v.id);
    if (bill) {
      const sign = reverses ? -1 : 1;
      inward.push({
        id: v.id, kind: 'expense', at: v.at, firm_id: DEMO_FIRM, party_id: bill.partyId, doc_no: bill.billNo || null, doc_day: bill.billDate, text: v.text, taxable: sign * bill.taxable, tax: sign * bill.tax,
        cgst: sign * bill.cgst, sgst: sign * bill.sgst, igst: sign * bill.igst, claim: bill.claim, reverse_charge: bill.reverseCharge, reverses, account: bill.account, rate: bill.rate, note: bill.note || null,
      });
      continue;
    }
    const tax = v.lines.filter((l) => l.account === 'gst_input').reduce((a, l) => a + l.amount, 0);
    if (tax === 0 || (v.refId && notes.some((n) => n.purchaseId === v.refId && v.text.startsWith(`Debit note ${n.no} `)))) continue;
    inward.push({
      ...base, id: v.id, firm_id: null, kind: 'other', at: v.at, party_id: v.lines.find((l) => l.partyId)?.partyId ?? null, doc_no: /, bill (.*)$/.exec(v.text)?.[1] ?? null, doc_day: indiaDay(v.at), text: v.text,
      taxable: v.lines.filter((l) => !['gst_input', 'creditors', 'cash', 'bank'].includes(l.account)).reduce((a, l) => a + l.amount, 0), tax, reverses,
    });
  }
  inward.sort((a, b) => a.at.localeCompare(b.at));
  return {
    stamp: '', closed: closedMonth(closings), closings: closings.map((c) => ({ month: c.month, closed_at: c.closedAt, closed_by: c.by, reopened_at: c.reopenedAt ?? null, reason: c.reason ?? null })),
    openings: desk.openings, returns: desk.returns, bill_firms: {}, output: [...output.values()].sort((a, b) => a.month.localeCompare(b.month)), inward, transfers: [], late: [],
  };
}
