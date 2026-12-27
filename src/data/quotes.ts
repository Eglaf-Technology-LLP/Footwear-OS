import { computeBill, type BillResult } from '../domain/bill';
import type { PriceMode } from '../domain/gst';
import { formatINR, type Paise } from '../domain/money';
import { formatDate } from '../lib/util';
import { taxRuleFor } from './cart';
import { addDays, daysBetween } from './period';
import type { CartLine, Design, Party, Settings, Variant } from './types';

/* A quotation is an offer until a date. It is no tax invoice and moves no stock and no money. */

export interface QuoteLine {
  variantId: string;
  qty: number;
  /** Offered price of one pair. */
  rate: Paise;
}
export interface Quote {
  id: string;
  no: string;
  at: string;
  validUntil: string;
  locationId: string;
  partyId?: string;
  name?: string;
  mobile?: string;
  note?: string;
  priceMode: PriceMode;
  lines: QuoteLine[];
  total: Paise;
  by: string;
  cancelledAt?: string;
  /** Set when it became a bill that still stands. */
  billNo?: string;
}
export type QuoteInput = Pick<Quote, 'validUntil' | 'partyId' | 'name' | 'mobile' | 'note' | 'lines'>;

export const QUOTE_DAYS = 7;

export type QuoteStatus = 'open' | 'over' | 'billed' | 'cancelled';
export function quoteStatus(q: Quote, today: string): QuoteStatus {
  if (q.billNo) return 'billed';
  if (q.cancelledAt) return 'cancelled';
  return q.validUntil < today ? 'over' : 'open';
}

export function priceQuote(lines: readonly QuoteLine[], priceMode: PriceMode, d: { designs: readonly Design[]; variants: readonly Variant[] }, settings: Settings): BillResult {
  return computeBill(
    lines.map((l, i) => {
      const design = d.designs.find((x) => x.id === d.variants.find((v) => v.id === l.variantId)?.designId);
      return { key: String(i), qty: l.qty, listPrice: l.rate, unitPrice: l.rate, floorPrice: 0, landedCost: 0, taxRule: taxRuleFor(design, settings) };
    }),
    { billDiscount: 0, mode: priceMode, interState: false, composition: settings.composition },
  );
}

export function checkQuote(q: QuoteInput, variants: readonly Variant[], priceMode: PriceMode, today: string): QuoteInput {
  const name = q.name?.trim();
  const mobile = q.mobile?.trim();
  if (!q.partyId && !name && !mobile) throw new Error('Enter the name or mobile of the customer');
  if (mobile && !/^[6-9]\d{9}$/.test(mobile)) throw new Error('Mobile must be 10 digits, starting 6 to 9');
  if (q.lines.length === 0) throw new Error('Add an item');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.validUntil) || q.validUntil < today || daysBetween(today, q.validUntil) > 365) throw new Error('Choose until when the price is good, at most a year');
  for (const l of q.lines) {
    const v = variants.find((x) => x.id === l.variantId);
    if (!v || !Number.isInteger(l.qty) || l.qty < 1) throw new Error('Check the pairs of every item');
    if (!Number.isSafeInteger(l.rate) || l.rate <= 0) throw new Error('Check the price of every item');
    if (priceMode === 'inclusive' && l.rate > v.mrp) throw new Error(`Size ${v.size}: the price is above the MRP of ${formatINR(v.mrp)}`);
  }
  return {
    validUntil: q.validUntil, lines: q.lines, ...(q.partyId ? { partyId: q.partyId } : {}), ...(name ? { name } : {}), ...(mobile ? { mobile } : {}),
    ...(q.note?.trim() ? { note: q.note.trim() } : {}),
  };
}

/** Pairs of the cart, joined by size and price. */
export function quoteLines(cart: readonly Pick<CartLine, 'variantId' | 'qty' | 'unitPrice'>[]): QuoteLine[] {
  const out = new Map<string, QuoteLine>();
  for (const l of cart) {
    const key = `${l.variantId}|${l.unitPrice}`;
    out.set(key, { variantId: l.variantId, rate: l.unitPrice, qty: (out.get(key)?.qty ?? 0) + l.qty });
  }
  return [...out.values()];
}

export const goodUntil = (today: string): string => addDays(today, QUOTE_DAYS);
export const quoteFor = (q: Quote, parties: readonly Party[]): { name: string; mobile?: string; party?: Party } => {
  const party = parties.find((p) => p.id === q.partyId);
  const mobile = q.mobile ?? party?.mobile;
  return { name: party?.name ?? q.name ?? (mobile || 'Customer'), ...(mobile ? { mobile } : {}), ...(party ? { party } : {}) };
};

export function itemText(variantId: string, d: { designs: readonly Design[]; variants: readonly Variant[] }): string {
  const v = d.variants.find((x) => x.id === variantId);
  const design = d.designs.find((x) => x.id === v?.designId);
  return [design ? `${design.designNo} ${design.name}` : 'Item', v?.colour, v && v.size !== 'Free' ? `size ${v.size}` : ''].filter(Boolean).join(', ');
}

export function quoteText(q: Quote, name: string, d: { designs: readonly Design[]; variants: readonly Variant[] }, s: Pick<Settings, 'businessName' | 'phone'>): string {
  return [
    `${s.businessName}: Quotation ${q.no}`, `For ${name}`,
    ...q.lines.map((l) => `${itemText(l.variantId, d)}: ${l.qty} × ${formatINR(l.rate)} = ${formatINR(l.rate * l.qty)}`),
    `Total: ${formatINR(q.total)}${q.priceMode === 'inclusive' ? ' (GST included)' : ' (with GST)'}`,
    `Price good until ${formatDate(`${q.validUntil}T12:00:00`)}, as long as pairs are in stock.`, 'This is not a tax invoice.', s.phone,
  ].filter(Boolean).join('\n');
}
