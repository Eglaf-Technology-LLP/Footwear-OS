import { ACCOUNTS, type AccountId, type Voucher } from '../domain/ledger';
import { loyaltyPoints } from '../domain/loyalty';
import type { Paise } from '../domain/money';
import { normaliseSize } from '../domain/sizes';
import type { StaffRole } from '../domain/pricing';
import type { Bill, CreditNote, Design, Party, SalesReturn, Variant } from './types';

/* What the shop knows about a customer, worked out from bills and returns. No React, no storage. */

export interface CustomerFacts {
  customer: Party;
  /** Newest first, cancelled bills left out. */
  bills: Bill[];
  returns: SalesReturn[];
  /** Paid less returned. */
  spent: Paise;
  lastSeen?: string;
  points: { earned: number; used: number; balance: number };
  /** Sizes bought (a returned one is still a hint) and family sizes. */
  sizes: Set<string>;
  categories: Set<string>;
}

export interface CustomerData {
  bills: readonly Bill[];
  salesReturns: readonly SalesReturn[];
  variants: readonly Variant[];
  designs: readonly Design[];
}

export const isSenior = (role: StaffRole | undefined): boolean => role === 'owner' || role === 'manager';

/**
 * Counter bills may carry only the mobile number, so both links count. `unlinked` are bills of a
 * person who was deleted on request: they never come back under the same number.
 */
export function factsFor(customer: Party, d: CustomerData, unlinked: ReadonlySet<string> = new Set()): CustomerFacts {
  const mine = d.bills
    .filter((b) => (b.customerId ? b.customerId === customer.id : Boolean(customer.mobile) && b.customerMobile === customer.mobile && !unlinked.has(b.id)));
  const ids = new Set(mine.map((b) => b.id));
  const returns = d.salesReturns.filter((r) => ids.has(r.billId));
  const bills = mine.filter((b) => b.status !== 'cancelled').sort((a, b) => b.billedAt.localeCompare(a.billedAt));
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  const designs = new Map(d.designs.map((x) => [x.id, x]));
  const sizes = new Set(Object.values(customer.sizes ?? {}).map(normaliseSize));
  const categories = new Set<string>();
  for (const l of bills.flatMap((b) => b.lines)) {
    const v = variants.get(l.variantId);
    if (!v) continue;
    if (v.size !== 'Free') sizes.add(normaliseSize(v.size));
    const category = designs.get(v.designId)?.category;
    if (category) categories.add(category);
  }
  const seen = [bills[0]?.billedAt, ...returns.map((r) => r.at)].filter((x): x is string => Boolean(x)).sort().at(-1);
  return {
    customer, bills, returns, sizes, categories,
    spent: bills.reduce((a, b) => a + b.total, 0) - returns.reduce((a, r) => a + r.total, 0),
    // The same count the counter and saveBill use, so points shown here can always be spent.
    points: loyaltyPoints(d.bills, d.salesReturns, customer.id),
    ...(seen ? { lastSeen: seen } : {}),
  };
}

export interface Segment {
  notSeenDays?: number;
  category?: string;
  size?: string;
  spentAbove?: Paise;
  birthdayThisMonth?: boolean;
}

/** Every condition that is set must hold. */
export function inSegment(f: CustomerFacts, seg: Segment, now = new Date()): boolean {
  if (seg.notSeenDays !== undefined) {
    // Someone who never bought counts from the day they were added.
    const last = f.lastSeen ?? f.customer.createdAt;
    if (last && now.getTime() - Date.parse(last) < seg.notSeenDays * 86_400_000) return false;
  }
  if (seg.category && !f.categories.has(seg.category)) return false;
  if (seg.size && !f.sizes.has(normaliseSize(seg.size))) return false;
  if (seg.spentAbove !== undefined && f.spent <= seg.spentAbove) return false;
  if (seg.birthdayThisMonth && birthdayMonth(f.customer.birthday) !== now.getMonth() + 1) return false;
  return true;
}

export function birthdayMonth(birthday: string | undefined): number | null {
  const m = /(\d{2})-(\d{2})$/.exec(birthday ?? '');
  return m ? Number(m[1]) : null;
}

export type SearchOutcome = { list: Party[] } | { message: string };

/**
 * Owner and manager get a list. Everyone else gets one customer, and only when what they typed
 * points at exactly one, so nobody can walk through the shop's customers.
 */
export function searchCustomers(parties: readonly Party[], query: string, role: StaffRole): SearchOutcome {
  const q = query.trim().toLowerCase();
  const all = parties.filter((p) => p.kind === 'customer' && !isErased(p));
  const digits = q.replace(/\D/g, '');
  const byMobile = digits.length > 0 && /^[\d\s+-]+$/.test(q);
  const nameHit = (p: Party) => p.name.toLowerCase().includes(q);
  if (isSenior(role)) {
    const hits = q === '' ? all : all.filter((p) => (byMobile ? (p.mobile ?? '').includes(digits) : nameHit(p)));
    return { list: hits.sort((a, b) => a.name.localeCompare(b.name)) };
  }
  if (byMobile) {
    if (digits.length < 10) return { message: 'Type the full mobile number' };
    return { list: all.filter((p) => p.mobile === digits.slice(-10)) };
  }
  if (q.length < 3) return { message: 'Type the mobile number or the name' };
  const exact = all.filter((p) => p.name.toLowerCase() === q);
  const hits = exact.length > 0 ? exact : all.filter((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q));
  if (hits.length > 1) return { message: 'More than one customer has this name. Type the full name or the mobile number.' };
  return { list: hits };
}

export function openNotes(notes: readonly CreditNote[], f: Pick<CustomerFacts, 'customer' | 'returns'>, now = new Date()): CreditNote[] {
  const mine = new Set(f.returns.map((r) => r.id));
  return notes.filter((n) => n.returnId !== undefined && mine.has(n.returnId) && n.used < n.amount && n.expiresAt >= now.toISOString());
}

/** Every account is looked at alone: udhaar and an advance of the same size do not cancel out. */
export function openMoney(vouchers: readonly Voucher[], customerId: string): { account: AccountId; name: string; amount: Paise }[] {
  const map = new Map<AccountId, Paise>();
  for (const l of vouchers.flatMap((v) => v.lines)) if (l.partyId === customerId) map.set(l.account, (map.get(l.account) ?? 0) + l.amount);
  return [...map].filter(([, amount]) => amount !== 0).map(([account, amount]) => ({ account, amount, name: ACCOUNTS[account].name }));
}

const ERASED = 'Deleted customer';
export const erasedName = (id: string): string => `${ERASED} ${id.slice(0, 8)}`;
export const isErased = (p: Party): boolean => p.name.startsWith(ERASED) && !p.mobile;

export function campaignText(template: string, customer: Party, shop: string): string {
  const first = customer.name.split(/\s+/)[0] ?? customer.name;
  return `${template.replaceAll('{name}', first).trim()}\n\n${shop}\nReply STOP if you do not want offers.`;
}
