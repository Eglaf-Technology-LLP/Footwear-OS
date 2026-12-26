import { computeBill, type BillLineInput } from '../domain/bill';
import { useData, type SaveBillInput } from './store';
import type { Bill, Payment } from './types';

/** For tests only: sells pairs through saveBill, with the same arithmetic as the counter. */
export interface TestSale {
  batchId: string;
  qty?: number;
  price?: number;
  staffId?: string;
  payments?: (total: number) => Payment[];
  extra?: Partial<SaveBillInput>;
}

export function sellForTest({ batchId, qty = 1, price, staffId = 'st-priya', payments = (t) => [{ mode: 'cash', amount: t }], extra = {} }: TestSale): Bill {
  const d = useData.getState();
  const batch = d.batches.find((b) => b.id === batchId)!;
  const variant = d.variants.find((v) => v.id === batch.variantId)!;
  const design = d.designs.find((x) => x.id === variant.designId)!;
  const unitPrice = price ?? variant.listPrice;
  const line: BillLineInput = { key: 'a', qty, listPrice: variant.listPrice, unitPrice, floorPrice: batch.floorPrice, landedCost: batch.landedCost, taxRule: d.settings.taxClasses[design.taxClass]! };
  const r = computeBill([line], { billDiscount: 0, mode: 'inclusive', interState: extra.interState ?? false, composition: d.settings.composition });
  return d.saveBill({
    shiftId: d.shifts[0]?.id ?? 'none', createdBy: staffId, priceMode: 'inclusive', docType: r.docType,
    lines: r.lines.map((x) => ({
      variantId: variant.id, batchId, qty, listPrice: x.listPrice, unitPrice, mrp: batch.mrp, landedCost: batch.landedCost, floorPrice: batch.floorPrice,
      billDiscountShare: 0, rate: x.rate, taxable: x.taxable, tax: x.tax, gross: x.gross, salespersonId: staffId,
    })),
    listTotal: r.listTotal, lineDiscount: r.lineDiscount, billDiscount: 0, taxable: r.taxable, tax: r.tax, cgst: r.cgst, sgst: r.sgst, igst: r.igst,
    byRate: r.byRate, roundOff: r.roundOff, total: r.total, profit: r.profit, payments: payments(r.total), ...extra,
  });
}
