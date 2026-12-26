import { allocate, roundToRupee, type Paise } from './money';
import {
  pickRate,
  summarizeByRate,
  taxForLine,
  type PriceMode,
  type RateSummary,
  type TaxRule,
} from './gst';

export interface BillLineInput {
  key: string;
  qty: number;
  /** Per pair, before any discount. */
  listPrice: Paise;
  /** Per pair, the agreed price before a bill-level discount. */
  unitPrice: Paise;
  /** Per pair, from the batch. */
  floorPrice: Paise;
  /** Per pair, from the batch (rate + freight + packing). */
  landedCost: Paise;
  taxRule: TaxRule;
}

export interface BillOptions {
  /** Extra discount on the whole bill, spread across lines in proportion to their value. */
  billDiscount: Paise;
  mode: PriceMode;
  interState: boolean;
  /** Composition firms issue a bill of supply and charge no tax. */
  composition: boolean;
}

export interface BillLineResult extends BillLineInput {
  billDiscountShare: Paise;
  /** Line value after every discount (what the slab is tested on). */
  lineNet: Paise;
  rate: number;
  taxable: Paise;
  tax: Paise;
  gross: Paise;
  /** True when the bill discount pushed this line below its floor price. */
  belowFloor: boolean;
  /** Taxable value minus landed cost: the real margin on this line. */
  profit: Paise;
}

export interface BillResult {
  docType: 'tax_invoice' | 'bill_of_supply';
  lines: BillLineResult[];
  listTotal: Paise;
  lineDiscount: Paise;
  billDiscount: Paise;
  taxable: Paise;
  tax: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  byRate: RateSummary[];
  grossBeforeRound: Paise;
  roundOff: Paise;
  total: Paise;
  profit: Paise;
  linesBelowFloor: string[];
}

function validateLine(l: BillLineInput): void {
  if (!Number.isInteger(l.qty) || l.qty <= 0) throw new Error(`Line ${l.key}: qty must be positive`);
  for (const [label, v] of [
    ['listPrice', l.listPrice],
    ['unitPrice', l.unitPrice],
    ['floorPrice', l.floorPrice],
    ['landedCost', l.landedCost],
  ] as const) {
    if (!Number.isSafeInteger(v) || v < 0) throw new Error(`Line ${l.key}: ${label} must be whole paise ≥ 0`);
  }
}

export function computeBill(lines: readonly BillLineInput[], opts: BillOptions): BillResult {
  lines.forEach(validateLine);
  const amounts = lines.map((l) => l.unitPrice * l.qty);
  const beforeBillDiscount = amounts.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(opts.billDiscount) || opts.billDiscount < 0) {
    throw new Error('Bill discount must be whole paise ≥ 0');
  }
  if (opts.billDiscount > beforeBillDiscount) throw new Error('Bill discount is larger than the bill');

  const shares = allocate(opts.billDiscount, amounts);

  const results: BillLineResult[] = lines.map((l, i) => {
    const share = shares[i] ?? 0;
    const lineNet = (amounts[i] ?? 0) - share;
    const rate = opts.composition ? 0 : pickRate(l.taxRule, lineNet, l.qty, opts.mode);
    const t = taxForLine(lineNet, rate, opts.mode);
    return {
      ...l,
      billDiscountShare: share,
      lineNet,
      rate: t.rate,
      taxable: t.taxable,
      tax: t.tax,
      gross: t.gross,
      belowFloor: lineNet < l.floorPrice * l.qty,
      profit: t.taxable - l.landedCost * l.qty,
    };
  });

  const sum = (pick: (r: BillLineResult) => number) => results.reduce((a, r) => a + pick(r), 0);
  const byRate = opts.composition ? [] : summarizeByRate(results, opts.interState);
  const grossBeforeRound = sum((r) => r.gross);
  const { rounded, roundOff } = roundToRupee(grossBeforeRound);

  return {
    docType: opts.composition ? 'bill_of_supply' : 'tax_invoice',
    lines: results,
    listTotal: sum((r) => r.listPrice * r.qty),
    lineDiscount: sum((r) => Math.max(0, r.listPrice - r.unitPrice) * r.qty),
    billDiscount: opts.billDiscount,
    taxable: sum((r) => r.taxable),
    tax: sum((r) => r.tax),
    cgst: byRate.reduce((a, r) => a + r.cgst, 0),
    sgst: byRate.reduce((a, r) => a + r.sgst, 0),
    igst: byRate.reduce((a, r) => a + r.igst, 0),
    byRate,
    grossBeforeRound,
    roundOff,
    total: rounded,
    profit: sum((r) => r.profit),
    linesBelowFloor: results.filter((r) => r.belowFloor).map((r) => r.key),
  };
}
