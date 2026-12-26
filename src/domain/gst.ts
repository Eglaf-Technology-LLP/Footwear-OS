import type { Paise } from './money';

/**
 * A price-based slab, as footwear (HSN chapter 64) has had since 22 Sep 2025:
 * sale value up to ₹2,500 per pair → 5%, above → 18%.
 * Rates live in data (settings), so a future GST change is a settings change, not a code change.
 */
export interface FootwearSlabRule {
  kind: 'footwear_slab';
  thresholdPerPair: Paise;
  lowRate: number;
  highRate: number;
}

/** A single rate whatever the price, e.g. socks, polish, bags. */
export interface FixedRateRule {
  kind: 'fixed';
  rate: number;
}

export type TaxRule = FootwearSlabRule | FixedRateRule;

export const FOOTWEAR_SLAB_2025: FootwearSlabRule = {
  kind: 'footwear_slab',
  thresholdPerPair: 250_000,
  lowRate: 5,
  highRate: 18,
};

/** Retail prices are usually GST-inclusive (MRP); wholesale rates are often exclusive. */
export type PriceMode = 'inclusive' | 'exclusive';

/**
 * Picks the GST rate for one bill line.
 *
 * `lineNet` is the line value after every discount, including its share of a bill-level
 * discount, for `qty` pairs. The slab is tested per pair, on the value excluding GST,
 * after a discount shown on the invoice (CGST Act section 15).
 *
 * For tax-inclusive prices the value is tested at the low rate first: a pair stays at the
 * low rate while price / (1 + low rate) ≤ threshold, i.e. up to ₹2,625 inclusive today.
 * That cut-off is an interpretation the client's CA must confirm.
 *
 * Integer-only comparison, so there is no floating-point edge at exactly the threshold.
 */
export function pickRate(rule: TaxRule, lineNet: Paise, qty: number, mode: PriceMode): number {
  if (rule.kind === 'fixed') return rule.rate;
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('qty must be a positive whole number');
  const limit =
    mode === 'inclusive'
      ? rule.thresholdPerPair * qty * (100 + rule.lowRate)
      : rule.thresholdPerPair * qty * 100;
  return lineNet * 100 <= limit ? rule.lowRate : rule.highRate;
}

export interface LineTax {
  rate: number;
  taxable: Paise;
  tax: Paise;
  /** What the customer pays for this line before bill round-off. */
  gross: Paise;
}

export function taxForLine(lineNet: Paise, rate: number, mode: PriceMode): LineTax {
  if (mode === 'inclusive') {
    const taxable = Math.round((lineNet * 100) / (100 + rate));
    return { rate, taxable, tax: lineNet - taxable, gross: lineNet };
  }
  const tax = Math.round((lineNet * rate) / 100);
  return { rate, taxable: lineNet, tax, gross: lineNet + tax };
}

export interface TaxSplit {
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
}

/** Intra-state supply → CGST + SGST (half each); inter-state → IGST. */
export function splitTax(tax: Paise, interState: boolean): TaxSplit {
  if (interState) return { cgst: 0, sgst: 0, igst: tax };
  const cgst = Math.round(tax / 2);
  return { cgst, sgst: tax - cgst, igst: 0 };
}

export interface RateSummary extends TaxSplit {
  rate: number;
  taxable: Paise;
  tax: Paise;
}

/** The GST summary block printed on a bill: one row per rate. */
export function summarizeByRate(lines: readonly LineTax[], interState: boolean): RateSummary[] {
  const byRate = new Map<number, { taxable: Paise; tax: Paise }>();
  for (const l of lines) {
    const row = byRate.get(l.rate) ?? { taxable: 0, tax: 0 };
    row.taxable += l.taxable;
    row.tax += l.tax;
    byRate.set(l.rate, row);
  }
  return [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, { taxable, tax }]) => ({ rate, taxable, tax, ...splitTax(tax, interState) }));
}
