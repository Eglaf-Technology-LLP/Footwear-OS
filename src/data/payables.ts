import type { AccountId, Voucher, VoucherLine } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { dayDiff } from './karigar';
import { extraPerPair, localDay } from './purchase';
import type { Batch, Purchase } from './types';

/* What we owe, bill by bill, and pairs going back to a vendor. No React and no storage here. */

export const DEFAULT_CREDIT_DAYS = 30;
/** MSMED Act section 15: 45 days at most, and 15 when nothing is agreed in writing. */
export const MSME_DAYS = 45;
export const MSME_DAYS_NO_AGREEMENT = 15;

export interface OpenBill {
  /** The purchase or entry it came from. A payment names it in refId. */
  key: string;
  at: string;
  text: string;
  amount: Paise;
  paid: Paise;
  left: Paise;
}

/**
 * Splits one account into bills and what was paid on each. A payment or debit note that names a bill
 * goes to that bill; everything else pays the oldest bill first. Whatever is over is `credit`.
 */
export function openBills(
  vouchers: readonly Voucher[],
  account: AccountId,
  partyId: string | undefined,
  joined: ReadonlySet<string> = new Set(),
): { bills: OpenBill[]; credit: Paise } {
  const bills = new Map<string, OpenBill>();
  const debits: { refId?: string; amount: Paise; joined: boolean }[] = [];
  for (const v of vouchers) {
    let net = 0;
    for (const l of v.lines) if (l.account === account && l.partyId === partyId) net += l.amount;
    if (net > 0) debits.push({ amount: net, joined: joined.has(v.id), ...(v.refId ? { refId: v.refId } : {}) });
    if (net >= 0) continue;
    const key = v.refId ?? v.id;
    const b = bills.get(key) ?? { key, at: v.at, text: v.text, amount: 0, paid: 0, left: 0 };
    bills.set(key, { ...b, amount: b.amount - net, left: b.left - net });
  }
  // Our own material in a karigar's lot was never owed: it makes the bill smaller, it does not pay it.
  for (const d of debits) {
    const b = d.joined && d.refId ? bills.get(d.refId) : undefined;
    if (!b) continue;
    const cut = Math.min(d.amount, b.left);
    b.amount -= cut;
    b.left -= cut;
    d.amount -= cut;
  }
  const pay = (b: OpenBill, amount: Paise): Paise => {
    const part = Math.min(b.left, amount);
    b.paid += part;
    b.left -= part;
    return amount - part;
  };
  let loose = 0;
  for (const d of debits) {
    const b = d.refId ? bills.get(d.refId) : undefined;
    loose += b ? pay(b, d.amount) : d.amount;
  }
  const list = [...bills.values()].sort((a, b) => a.at.localeCompare(b.at));
  for (const b of list) loose = pay(b, loose);
  return { bills: list, credit: loose };
}

export interface VendorTerms {
  /** Registered as a micro or small business (Udyam). */
  msme: boolean;
  /** Payment days are agreed in writing. */
  agreement: boolean;
}

export interface BillDue {
  receivedOn: string;
  age: number;
  dueOn: string;
  /** Negative when it is over. */
  daysLeft: number;
  /** Last day allowed for a small vendor; missing for others. */
  msmeBy?: string;
  msme?: 'soon' | 'over';
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** `warnDays` before the legal last day the warning starts, or at once when our own due date is later than it. */
export function billDue(receivedOn: string, creditDays: number, terms: VendorTerms | undefined, today = localDay(), warnDays = 7): BillDue {
  const dueOn = addDays(receivedOn, creditDays);
  const out: BillDue = { receivedOn, age: dayDiff(receivedOn, today), dueOn, daysLeft: dayDiff(today, dueOn) };
  if (terms?.msme) {
    const by = addDays(receivedOn, terms.agreement ? Math.min(MSME_DAYS, Math.max(1, creditDays)) : MSME_DAYS_NO_AGREEMENT);
    out.msmeBy = by;
    const left = dayDiff(today, by);
    if (left < 0) out.msme = 'over';
    else if (left <= warnDays || dueOn > by) out.msme = 'soon';
  }
  return out;
}

export interface DebitNote {
  id: string;
  no: string;
  at: string;
  by: string;
  vendorId: string;
  purchaseId: string;
  lotNo: number;
  lines: { batchId: string; qty: number; landedCost: Paise }[];
  /** What the vendor gives us back. */
  goods: Paise;
  gst: Paise;
  total: Paise;
  /** Freight, or our own material, that nobody gives back. */
  lost: Paise;
  reason: string;
}

export interface ReturnPlan {
  lines: DebitNote['lines'];
  goods: Paise;
  gst: Paise;
  total: Paise;
  lost: Paise;
  voucher: VoucherLine[];
}

/**
 * Pairs leave stock at landed cost. The vendor owes us only their own price for them (a karigar: the
 * wage), with its GST; freight we paid on those pairs, or our material in them, is our loss.
 */
export function planPurchaseReturn(input: {
  purchase: Purchase;
  lot: readonly Batch[];
  stock: ReadonlyMap<string, number>;
  lines: readonly { batchId: string; qty: number }[];
  earlier: readonly DebitNote[];
  /** For lots made from our material: the karigar's wage for one pair of this batch. */
  wageOf?: (batch: Batch) => Paise;
}): ReturnPlan {
  const { purchase, lot, stock } = input;
  if (!purchase.vendorId) throw new Error('This lot has no vendor to send it back to');
  const pairs = lot.reduce((a, b) => a + b.qtyReceived, 0);
  const value = lot.reduce((a, b) => a + b.landedCost * b.qtyReceived, 0);
  const charges = Math.min(value, purchase.freight + purchase.packing + purchase.otherCharges);
  const extra = extraPerPair(charges, pairs);
  const priceOf = (b: Batch) => (input.wageOf ? input.wageOf(b) : Math.max(0, b.landedCost - extra));

  const lines: DebitNote['lines'] = [];
  const seen = new Set<string>();
  let goods = 0;
  let landed = 0;
  let back = 0;
  for (const l of input.lines) {
    if (l.qty === 0) continue;
    const b = lot.find((x) => x.id === l.batchId);
    if (!b || seen.has(l.batchId)) throw new Error('This pair is not in the lot');
    seen.add(l.batchId);
    if (!Number.isSafeInteger(l.qty) || l.qty < 0) throw new Error('Pairs must be whole numbers');
    const have = Math.max(0, stock.get(b.id) ?? 0);
    if (l.qty > have) throw new Error(`Only ${have} of these pairs are in stock here`);
    lines.push({ batchId: b.id, qty: l.qty, landedCost: b.landedCost });
    goods += priceOf(b) * l.qty;
    landed += b.landedCost * l.qty;
    back += l.qty;
  }
  if (back === 0) throw new Error('Enter the pairs going back');

  // GST goes back in proportion. Counting from the start means part returns never add up to more.
  const all = input.wageOf ? lot.reduce((a, b) => a + priceOf(b) * b.qtyReceived, 0) : value - charges;
  const before = input.earlier.filter((n) => n.purchaseId === purchase.id);
  const goodsBefore = before.reduce((a, n) => a + n.goods, 0);
  const pairsBefore = before.reduce((a, n) => a + n.lines.reduce((x, l) => x + l.qty, 0), 0);
  // Freight per pair is rounded, so the last pair takes whatever is left of the vendor's bill.
  if (pairsBefore + back === pairs) goods = Math.max(0, all - goodsBefore);
  const gstBefore = before.reduce((a, n) => a + n.gst, 0);
  const gstUpTo = all > 0 ? Math.round(((purchase.gst ?? 0) * Math.min(all, goodsBefore + goods)) / all) : 0;
  const gst = Math.max(0, gstUpTo - gstBefore);
  const lost = landed - goods;
  const voucher = (
    [
      { account: 'creditors', amount: goods + gst, partyId: purchase.vendorId },
      { account: input.wageOf ? 'stock_loss' : 'transport', amount: lost },
      { account: 'stock', amount: -landed },
      { account: 'gst_input', amount: -gst },
    ] satisfies VoucherLine[]
  ).filter((l) => l.amount !== 0);
  return { lines, goods, gst, total: goods + gst, lost, voucher };
}

export function debitNoteText(n: DebitNote, vendor: string, shop: string): string {
  return [
    shop,
    `Debit note ${n.no} for ${vendor}`,
    `Lot ${n.lotNo}: ${n.lines.reduce((a, l) => a + l.qty, 0)} pairs sent back`,
    `Reason: ${n.reason}`,
    `Goods ${formatINR(n.goods)}${n.gst ? ` + GST ${formatINR(n.gst)}` : ''} = ${formatINR(n.total)}`,
  ].join('\n');
}
