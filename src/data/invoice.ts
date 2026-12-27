import { STATES } from '../domain/gstin';
import type { Paise } from '../domain/money';
import type { DesignColour } from './lots';
import type { Bill, Party, SavedLine, Settings } from './types';

/* What an A4 or A5 invoice needs beside the bill itself. No React and no storage here. */

export interface PrintSettings {
  /** data: address of a small picture. */
  logo?: string;
  terms: string;
  footer: string;
  bankName: string;
  accountName: string;
  accountNo: string;
  ifsc: string;
  paper: 'A4' | 'A5';
}
export const NO_PRINT: PrintSettings = { terms: '', footer: '', bankName: '', accountName: '', accountNo: '', ifsc: '', paper: 'A4' };

export function checkPrint(p: PrintSettings): PrintSettings {
  const out = { ...p, terms: p.terms.trim(), footer: p.footer.trim(), bankName: p.bankName.trim(), accountName: p.accountName.trim(), accountNo: p.accountNo.replace(/\s/g, ''), ifsc: p.ifsc.trim().toUpperCase() };
  if (out.accountNo && !/^\d{6,20}$/.test(out.accountNo)) throw new Error('The account number has 6 to 20 digits');
  if (out.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(out.ifsc)) throw new Error('The IFSC has 11 letters and digits, and the fifth is a zero');
  if (Boolean(out.accountNo) !== Boolean(out.ifsc)) throw new Error('Enter the account number and the IFSC together');
  if (out.terms.length > 1500) throw new Error('The terms are too long');
  if (out.footer.length > 300) throw new Error('The footer is too long');
  if (out.logo && out.logo.length > 150_000) throw new Error('The logo is too large');
  return out;
}

/** CGST Rules, rule 48(1): three copies when goods are supplied. */
export const COPIES = ['Original for recipient', 'Duplicate for transporter', 'Triplicate for supplier'] as const;

/** Above this value the name and address of a buyer without GSTIN must be on the invoice, rule 46(e). */
export const NAMED_BUYER_FROM: Paise = 5_000_000;

/** The state the goods are supplied in: a pair sold at the counter is supplied at the counter. */
export function placeOfSupply(bill: Pick<Bill, 'channel' | 'interState'>, seller: Pick<Settings, 'stateCode'>, buyer: Party | undefined): string {
  const code = bill.interState || bill.channel === 'wholesale' ? (buyer?.stateCode ?? buyer?.gstin?.slice(0, 2) ?? seller.stateCode) : seller.stateCode;
  return STATES[code] ? `${STATES[code]} (${code})` : code;
}

/** What rule 46 asks for and this bill does not have. Shown on the screen, not on the paper. */
export function invoiceGaps(bill: Bill, seller: Pick<Settings, 'address' | 'gstin'>, buyer: Party | undefined, hsn: readonly string[]): string[] {
  const gaps: string[] = [];
  if (!seller.address.trim()) gaps.push('The address of the shop is missing. Add it in Settings.');
  if (bill.docType === 'tax_invoice' && !seller.gstin) gaps.push('The GSTIN of the shop is missing. Add it in Settings.');
  if (hsn.some((h) => !/^\d{4}(\d{2}(\d{2})?)?$/.test(h))) gaps.push('An item has no right HSN code: 4, 6 or 8 digits.');
  if (buyer?.gstin && !buyer.address?.trim()) gaps.push(`The address of ${buyer.name} is missing. A buyer with a GSTIN needs name, address and GSTIN.`);
  if (!buyer?.gstin && bill.taxable >= NAMED_BUYER_FROM && !(buyer?.name && buyer.address?.trim())) {
    gaps.push('Goods of ₹50,000 or more: the invoice needs the name and address of the buyer.');
  }
  if (bill.billNo.length > 16) gaps.push('The bill number is longer than 16 letters.');
  return gaps;
}

export interface InvoiceRow {
  key: string;
  name: string;
  hsn: string;
  qty: number;
  /** Price of one pair as it was billed. */
  price: Paise;
  /** Off this row from the discount on the whole bill. */
  discount: Paise;
  rate: number;
  taxable: Paise;
  tax: Paise;
  gross: Paise;
}

/** Sizes of one design, colour, price and tax rate stand together on one row. */
export function invoiceRows(lines: readonly SavedLine[], groups: readonly DesignColour[]): InvoiceRow[] {
  const rows = new Map<string, InvoiceRow & { sizes: Map<string, number> }>();
  for (const l of lines) {
    const g = groups.find((x) => x.variants.some((v) => v.id === l.variantId));
    const key = [g?.key ?? l.variantId, l.unitPrice, l.rate].join('|');
    const row = rows.get(key) ?? {
      key, name: g ? `${g.design.designNo} ${g.design.name}${g.colour ? `, ${g.colour}` : ''}` : 'Item', hsn: g?.design.hsn ?? '',
      qty: 0, price: l.unitPrice, discount: 0, rate: l.rate, taxable: 0, tax: 0, gross: 0, sizes: new Map<string, number>(),
    };
    const size = g?.variants.find((v) => v.id === l.variantId)?.size;
    if (size && size !== 'Free') row.sizes.set(size, (row.sizes.get(size) ?? 0) + l.qty);
    row.qty += l.qty;
    row.discount += l.billDiscountShare;
    row.taxable += l.taxable;
    row.tax += l.tax;
    row.gross += l.gross;
    rows.set(key, row);
  }
  return [...rows.values()].map(({ sizes, ...r }) => ({ ...r, name: sizes.size ? `${r.name}, size ${[...sizes].map(([s, n]) => (n > 1 ? `${s}×${n}` : s)).join(', ')}` : r.name }));
}

export const upiLink = (vpa: string, name: string, amount: Paise, note: string): string =>
  `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(name)}&am=${(amount / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note)}`;
