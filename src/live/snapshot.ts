import { summarizeByRate, type PriceMode, type TaxRule } from '../domain/gst';
import type { Offer } from '../domain/offers';
import type { StaffRole } from '../domain/pricing';
import type { NoteCounts } from '../domain/shift';
import { allVouchers } from '../data/books';
import { approvalKey, orderNo } from '../data/orders';
import type { AccountId, Voucher } from '../domain/ledger';
import type { DataState } from '../data/store';
import type {
  ApprovalRequest, ApprovalStatus, AuditEvent, Bill, CashMovement, CreditNote, Design, Location, Party, PartyKind, PriceListId, Purchase, SalesReturn, Settings, ShoeStyle, Shift, Staff,
  StockMovement,
} from '../data/types';
import type { Queued } from './outbox';

/* The answer of shop_snapshot(), and how it becomes the state the screens read. No React, no network. */

export interface SnapStaff {
  id: string; name: string; mobile: string | null; role: string; limit: number; active: boolean; has_pin: boolean; has_login: boolean;
  /** Only on an approved counter. */
  pin_salt?: string | null; pin_hash?: string | null;
}
export interface SnapDevice { id: string; name: string; location_id: string; series_prefix: string; approved: boolean; linked: boolean }
export interface SnapFirm { id: string; legal_name: string; gstin: string | null; state_code: string; is_composition: boolean; address: string | null }
export interface SnapLocation { id: string; firm_id: string; name: string; kind: string; code: string; address: string | null }
interface SnapBill {
  id: string; bill_no: string; fy: string; billed_at: string; shift_id: string; location_id: string; created_by: string; customer_id: string | null;
  customer_mobile: string | null; channel: NonNullable<Bill['channel']>; offer_id: string | null; doc_type: Bill['docType']; price_mode: PriceMode;
  inter_state: boolean; list_total: number; line_discount: number; bill_discount: number; taxable: number; tax: number; cgst: number; sgst: number;
  igst: number; round_off: number; total: number; approval_id: string | null; status: 'paid' | 'credit' | 'cancelled'; cancel_reason: string | null;
  cancelled_by: string | null; cancelled_at: string | null;
  lines: {
    batch_id: string; qty: number; mrp: number; list_price: number; unit_price: number; share: number; rate: number; taxable: number; tax: number; gross: number;
    landed_cost: number; salesperson_id: string; approval_id: string | null; approved_by: string | null;
  }[];
  payments: { mode: Bill['payments'][number]['mode']; amount: number; reference: string | null }[];
}
interface SnapReturn {
  id: string; return_no: string; fy: string; at: string; bill_id: string; bill_no: string; customer_id: string | null; customer_mobile: string | null;
  created_by: string; shift_id: string | null; location_id: string; taxable: number; tax: number; total: number; reason: string; settle: SalesReturn['settle'];
  lines: { line_no: number; batch_id: string; qty: number; rate: number; taxable: number; tax: number; gross: number; landed_cost: number; damaged: boolean }[];
}
/** What a buyer owes by age. Only for the owner's or a manager's login. */
export interface SnapDue { party_id: string; d30: number; d60: number; d90: number; older: number; oldest_days: number }
/** The answer of find_bills(). */
export interface FoundBills { bills: SnapBill[]; returns: SnapReturn[] }

interface BusinessSettings {
  price_code_word?: string; default_price_mode?: PriceMode; cash_out_limit?: number; tax_classes?: Record<string, TaxRule>; phone?: string; upi_vpa?: string;
}

export interface Snapshot {
  role: 'owner' | 'manager' | 'device';
  stamp: string;
  me: string | null;
  business: { id: string; name: string; settings: BusinessSettings };
  device: Omit<SnapDevice, 'approved' | 'linked'> | null;
  devices: SnapDevice[];
  firms: SnapFirm[];
  locations: SnapLocation[];
  staff: SnapStaff[];
  designs: {
    id: string; design_no: string; name: string; category: string; occasion: string | null; style: ShoeStyle; colour_hex: string; accent_hex: string;
    tax_class: string; hsn: string; search_terms: string; photo_key: string | null;
  }[];
  variants: { id: string; design_id: string; variant_no: number; size: string; colour: string; list_price: number; mrp: number }[];
  batches: {
    id: string; variant_id: string; lot_no: number; received_at: string; landed_cost: number; mrp: number; floor_price: number; qty_received: number; vendor: string;
  }[];
  stock: { location_id: string; batch_id: string; qty: number }[];
  purchases: {
    id: string; lot_no: number; kind: Purchase['kind']; vendor_id: string | null; vendor_bill_no: string | null; bill_date: string; freight: number; packing: number;
    other_charges: number; gst: number; settled: boolean; created_by: string | null; created_at: string;
  }[];
  parties: {
    id: string; kind: PartyKind; name: string; mobile: string | null; gstin: string | null; address: string | null; state_code: string | null; credit_limit: number;
    credit_days: number; price_list: PriceListId; broker_id: string | null; marketing_consent: boolean; consent_at: string | null; created_at: string;
  }[];
  offers: {
    id: string; name: string; kind: Offer['type']; percent: number; amount: number; buy: number; get: number; categories: string[]; min_bill: number;
    starts_on: string; ends_on: string; active: boolean; below_floor: boolean; created_by: string;
  }[];
  shifts: {
    id: string; device_id: string; opened_by: string; opened_at: string; opening_float: number; closed_by: string | null; closed_at: string | null;
    note_counts: NoteCounts | null; coins: number | null; expected: number | null; counted: number | null; difference: number | null;
  }[];
  cash: { id: string; shift_id: string; kind: 'in' | 'out'; amount: number; reason: string; staff_id: string; at: string }[];
  bills: SnapBill[];
  bill_seq: Record<string, number>;
  // Missing while the database, or the answer kept on the device, is older than migration 20261227000900.
  returns?: SnapReturn[];
  credit_notes?: {
    id: string; no: string; return_id: string | null; amount: number; balance: number; issued_at: string; expires_at: string; customer_mobile: string | null;
  }[];
  /** Positive: they owe us. A counter gets buyers only. */
  accounts?: { party_id: string; account: AccountId; amount: number }[];
  dues?: SnapDue[];
}

/** Every other answer of shop_snapshot(). */
export type SnapshotAnswer = Snapshot | { role: null } | { role: string; blocked: true } | { role: string; stamp: string; same: true };

export type Photos = Record<string, { key: string; photos: string[] }>;

const COLOURS = ['#4f46e5', '#0891b2', '#db2777', '#ea580c', '#16a34a', '#9333ea', '#ca8a04', '#475569'];

/** Leaves out empty columns, so an optional field is missing and not null. */
export function filled<T extends object>(o: { [K in keyof T]: T[K] | null | undefined }): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as T;
}
/** The database writes times as +00:00; the app compares them as text ending in Z. */
export const iso = (t: string): string => new Date(t).toISOString();
export const isoOr = (t: string | null): string | undefined => (t ? iso(t) : undefined);

/** Where the person or counter works: the counter's own place, or the place chosen on an office login. */
export function placeOf(s: Snapshot, chosen: string | null): SnapLocation | undefined {
  return s.locations.find((l) => l.id === (s.device?.location_id ?? chosen)) ?? s.locations[0];
}

export function settingsOf(s: Snapshot, chosen: string | null): Settings {
  const place = placeOf(s, chosen);
  const firm = s.firms.find((f) => f.id === place?.firm_id) ?? s.firms[0];
  const b = s.business.settings;
  return {
    businessName: s.business.name,
    storeName: place?.name ?? '',
    address: place?.address ?? firm?.address ?? '',
    phone: b.phone ?? '',
    gstin: firm?.gstin ?? '',
    seriesPrefix: s.device?.series_prefix ?? '',
    codeWord: b.price_code_word ?? 'BLACKHORSE',
    priceMode: b.default_price_mode ?? 'inclusive',
    composition: firm?.is_composition ?? false,
    upiVpa: b.upi_vpa ?? '',
    locationId: place?.id ?? '',
    stateCode: firm?.state_code ?? '',
    taxClasses: b.tax_classes ?? {},
    hidePins: true,
    live: true,
  };
}

function toBill(b: SnapBill, s: Snapshot, batches: Map<string, Snapshot['batches'][number]>): Bill {
  const paid = b.payments.reduce((a, p) => a + p.amount, 0);
  // What is not paid is udhaar. A cancelled bill keeps its own total, so the rest is worked out the same way.
  const payments: Bill['payments'] = b.payments.map((p) => filled(p));
  if (paid < b.total) payments.push({ mode: 'credit', amount: b.total - paid });
  return filled<Bill>({
    id: b.id, billNo: b.bill_no, fy: b.fy, billedAt: iso(b.billed_at), shiftId: b.shift_id, createdBy: b.created_by, customerMobile: b.customer_mobile,
    customerId: b.customer_id, channel: b.channel, offerName: s.offers.find((o) => o.id === b.offer_id)?.name, interState: b.inter_state,
    locationId: b.location_id, priceMode: b.price_mode, docType: b.doc_type,
    lines: b.lines.map((l) => filled<Bill['lines'][number]>({
      variantId: batches.get(l.batch_id)?.variant_id ?? '', batchId: l.batch_id, qty: l.qty, listPrice: l.list_price, unitPrice: l.unit_price, mrp: l.mrp,
      landedCost: l.landed_cost, floorPrice: batches.get(l.batch_id)?.floor_price ?? 0, billDiscountShare: l.share, rate: l.rate, taxable: l.taxable, tax: l.tax,
      gross: l.gross, salespersonId: l.salesperson_id, approvalId: l.approval_id, approvedBy: l.approved_by,
    })),
    listTotal: b.list_total, lineDiscount: b.line_discount, billDiscount: b.bill_discount, billApprovalId: b.approval_id, taxable: b.taxable, tax: b.tax,
    cgst: b.cgst, sgst: b.sgst, igst: b.igst, byRate: b.doc_type === 'bill_of_supply' ? [] : summarizeByRate(b.lines, b.inter_state), roundOff: b.round_off,
    total: b.total, profit: b.lines.reduce((a, l) => a + l.taxable - l.landed_cost * l.qty, 0), payments, status: b.status === 'cancelled' ? 'cancelled' : 'paid',
    cancelReason: b.cancel_reason, cancelledBy: b.cancelled_by, cancelledAt: isoOr(b.cancelled_at), synced: true,
  });
}

function toReturn(r: SnapReturn, batches: Map<string, Snapshot['batches'][number]>): SalesReturn {
  return filled<SalesReturn>({
    id: r.id, returnNo: r.return_no, fy: r.fy, at: iso(r.at), billId: r.bill_id, billNo: r.bill_no, customerId: r.customer_id, customerMobile: r.customer_mobile,
    createdBy: r.created_by, shiftId: r.shift_id, locationId: r.location_id, taxable: r.taxable, tax: r.tax, total: r.total, reason: r.reason, settle: r.settle,
    lines: r.lines.map((l) => ({
      billLine: l.line_no - 1, variantId: batches.get(l.batch_id)?.variant_id ?? '', batchId: l.batch_id, qty: l.qty, rate: l.rate, taxable: l.taxable, tax: l.tax,
      gross: l.gross, landedCost: l.landed_cost, damaged: l.damaged,
    })),
  });
}

export const toShift = (x: Snapshot['shifts'][number]): Shift => filled<Shift>({
  id: x.id, openedBy: x.opened_by, openedAt: iso(x.opened_at), openingFloat: x.opening_float, closedBy: x.closed_by, closedAt: isoOr(x.closed_at),
  noteCounts: x.note_counts, coins: x.coins, expected: x.expected, counted: x.counted, difference: x.difference,
});

export function readFound(found: FoundBills, s: Snapshot): { bills: Bill[]; returns: SalesReturn[] } {
  const batches = new Map(s.batches.map((b) => [b.id, b]));
  return { bills: found.bills.map((b) => toBill(b, s, batches)), returns: found.returns.map((r) => toReturn(r, batches)) };
}

/**
 * The device holds only recent papers, so their sum is not what a party owes. One entry per party
 * brings it to the balance of the server; what waits in the outbox then counts on top.
 */
function balancing(s: Snapshot, known: Omit<Parameters<typeof allVouchers>[0], 'vouchers'>): Voucher[] {
  if (!s.accounts) return [];
  const missing = new Map<string, { partyId: string; account: AccountId; amount: number }>();
  const add = (partyId: string, account: AccountId, amount: number) => {
    const key = `${partyId}:${account}`;
    missing.set(key, { partyId, account, amount: (missing.get(key)?.amount ?? 0) + amount });
  };
  for (const a of s.accounts) add(a.party_id, a.account, a.amount);
  for (const l of allVouchers({ ...known, vouchers: [] }).flatMap((v) => v.lines)) if (l.partyId) add(l.partyId, l.account, -l.amount);
  return [...missing].filter(([, m]) => m.amount !== 0).map(([key, m]) => ({
    id: `balance-${key}`, at: new Date(Date.now() - 46 * 86_400_000).toISOString(), kind: 'journal', text: 'All other entries',
    lines: [{ account: m.account, amount: m.amount, partyId: m.partyId }, { account: 'capital', amount: -m.amount }],
  }));
}

export type LiveData = Pick<
  DataState,
  | 'settings' | 'staff' | 'designs' | 'variants' | 'batches' | 'movements' | 'parties' | 'locations' | 'salesReturns' | 'creditNotes' | 'vouchers' | 'returnSeq'
  | 'purchases' | 'stockCounts' | 'lotCorrections' | 'bills' | 'shifts' | 'cashMovements' | 'audit' | 'billSeq'
>;

/** Puts new rows before the old ones, taking the place of a row with the same id. */
const over = <T extends { id: string }>(rows: readonly T[], mine: readonly T[]): T[] => {
  const ids = new Set(mine.map((r) => r.id));
  return [...mine, ...rows.filter((r) => !ids.has(r.id))];
};

/**
 * The state of the screens: what the server said, with everything on top that this device did and the
 * server did not have yet. Works the same after a refresh and after opening the app with no internet.
 */
export function buildState(s: Snapshot, photos: Photos, queue: readonly Queued[], seq: Record<string, number>, chosenPlace: string | null): LiveData {
  const batchById = new Map(s.batches.map((b) => [b.id, b]));
  const bills = s.bills.map((b) => toBill(b, s, batchById));
  const known = new Set([...s.bills, ...s.parties, ...s.shifts, ...s.cash].map((r) => r.id));

  // One row per lot and place instead of the whole history: the screens only add them up.
  const movements: StockMovement[] = s.stock.map((x) => ({
    id: `${x.location_id}:${x.batch_id}`, batchId: x.batch_id, qty: x.qty, reason: 'adjustment', locationId: x.location_id, at: '',
  }));
  const newBills = queue.flatMap((q) => (q.kind === 'bill' && !known.has(q.bill.id) ? [{ ...q.bill, synced: q.sentAt !== undefined }] : [])).reverse();
  for (const b of newBills) {
    for (const [i, l] of b.lines.entries()) {
      movements.push(filled<StockMovement>({ id: `${b.id}:${i}`, batchId: l.batchId, qty: -l.qty, reason: 'sale', refId: b.id, locationId: b.locationId, at: b.billedAt }));
    }
  }

  let shifts = s.shifts.map(toShift);
  for (const q of queue) {
    if (q.kind === 'shift_open' && !known.has(q.shift.id)) shifts = over(shifts, [q.shift]);
    if (q.kind === 'shift_close' && !shifts.find((x) => x.id === q.shift.id)?.closedAt) shifts = shifts.map((x) => (x.id === q.shift.id ? q.shift : x));
  }

  const billSeq = { ...s.bill_seq };
  for (const [fy, n] of Object.entries(seq)) billSeq[fy] = Math.max(billSeq[fy] ?? 0, n);

  const salesReturns = (s.returns ?? []).map((r) => toReturn(r, batchById));
  const creditNotes = (s.credit_notes ?? []).map((n) => filled<CreditNote>({
    id: n.id, no: n.no, returnId: n.return_id, amount: n.amount, issuedAt: iso(n.issued_at), expiresAt: iso(n.expires_at), customerMobile: n.customer_mobile,
    used: n.amount - n.balance + newBills.flatMap((b) => b.payments).reduce((a, p) => a + (p.mode === 'credit_note' && p.reference === n.no ? p.amount : 0), 0),
  }));
  const batches: LiveData['batches'] = s.batches.map((b) => ({
    id: b.id, variantId: b.variant_id, lotNo: b.lot_no, receivedAt: iso(b.received_at), landedCost: b.landed_cost, mrp: b.mrp, floorPrice: b.floor_price,
    qtyReceived: b.qty_received, vendor: b.vendor,
  }));
  const purchases = s.purchases.map((p) => filled<Purchase>({
    id: p.id, lotNo: p.lot_no, kind: p.kind, vendorId: p.vendor_id, vendorBillNo: p.vendor_bill_no, receivedOn: p.bill_date, freight: p.freight, packing: p.packing,
    otherCharges: p.other_charges, gst: p.gst || undefined, settled: p.settled || undefined, createdBy: p.created_by, createdAt: iso(p.created_at),
  }));

  const designs: Design[] = s.designs.map((d) => filled<Design>({
    id: d.id, designNo: d.design_no, name: d.name, category: d.category, occasion: d.occasion ?? '', style: d.style, colourHex: d.colour_hex,
    accentHex: d.accent_hex, taxClass: d.tax_class, hsn: d.hsn, searchTerms: d.search_terms, photos: d.photo_key ? photos[d.id]?.photos : undefined,
  }));

  return {
    settings: settingsOf(s, chosenPlace),
    staff: s.staff.map((x, i) => filled<Staff>({
      id: x.id, name: x.name, role: (['owner', 'manager', 'cashier'].includes(x.role) ? x.role : 'salesperson') as StaffRole, pin: '',
      maxDiscountPercent: x.limit, color: COLOURS[i % COLOURS.length], inactive: x.active ? undefined : true, mobile: x.mobile,
    })),
    designs: over(designs, queue.flatMap((q) => (q.kind === 'design' ? [q.design] : []))),
    variants: s.variants.map((v) => ({ id: v.id, designId: v.design_id, variantNo: v.variant_no, size: v.size, colour: v.colour, listPrice: v.list_price, mrp: v.mrp })),
    batches,
    movements,
    parties: over(
      s.parties.map((p) => filled<Party>({
        id: p.id, kind: p.kind, name: p.name, mobile: p.mobile, gstin: p.gstin, address: p.address, stateCode: p.state_code, creditLimit: p.credit_limit || undefined,
        creditDays: p.credit_days || undefined, priceList: p.price_list === 'retail' ? undefined : p.price_list, brokerId: p.broker_id,
        marketingConsent: p.marketing_consent || undefined, consentAt: isoOr(p.consent_at), createdAt: iso(p.created_at),
      })),
      queue.flatMap((q) => (q.kind === 'party' && !known.has(q.party.id) ? [q.party] : [])),
    ),
    locations: s.locations.map((l) => ({ id: l.id, name: l.name, kind: (l.kind === 'godown' || l.kind === 'stall' ? l.kind : 'store') as Location['kind'] })),
    purchases,
    bills: over(bills, newBills),
    shifts,
    cashMovements: over(
      s.cash.map((c): CashMovement => ({ id: c.id, shiftId: c.shift_id, kind: c.kind, amount: c.amount, reason: c.reason, staffId: c.staff_id, at: iso(c.at) })),
      queue.flatMap((q) => (q.kind === 'cash' && !known.has(q.move.id) ? [q.move] : [])).reverse(),
    ),
    audit: auditOf(bills, shifts),
    billSeq,
    salesReturns, creditNotes,
    vouchers: balancing(s, { bills, salesReturns, purchases, batches, stockCounts: [], shifts: [], cashMovements: [] }),
    // Return numbers come from the server. Counts and corrections are not connected to the database yet.
    returnSeq: {}, stockCounts: [], lotCorrections: [],
  };
}

/** The alerts of the owner's page, read from the bills and shifts themselves. */
function auditOf(bills: readonly Bill[], shifts: readonly Shift[]): AuditEvent[] {
  const events: AuditEvent[] = [];
  for (const b of bills) {
    if (b.status !== 'cancelled' || !b.cancelledAt) continue;
    events.push(filled<AuditEvent>({ id: `c-${b.id}`, at: b.cancelledAt, kind: 'bill_cancelled', staffId: b.cancelledBy, text: `Bill ${b.billNo} cancelled: ${b.cancelReason ?? ''}`, amount: b.total }));
  }
  for (const s of shifts) {
    if (!s.closedAt) continue;
    const off = s.difference ?? 0;
    events.push(filled<AuditEvent>({
      id: `s-${s.id}`, at: s.closedAt, kind: 'shift_closed', staffId: s.closedBy, amount: off,
      text: off === 0 ? 'Shift closed, cash matches' : `Shift closed, cash ₹${Math.abs(off) / 100} ${off < 0 ? 'short' : 'too much'}`,
    }));
  }
  return events.sort((a, b) => b.at.localeCompare(a.at));
}

export function offersOf(s: Snapshot): Offer[] {
  return s.offers.map((o) => ({
    id: o.id, name: o.name, type: o.kind, percent: o.percent, amount: o.amount, buy: o.buy, get: o.get, categories: o.categories, minBill: o.min_bill,
    from: o.starts_on, to: o.ends_on, active: o.active, belowFloor: o.below_floor, createdBy: o.created_by,
  }));
}

export interface SnapApproval {
  id: string; requested_by: string; approver_role: 'manager' | 'owner'; reason: ApprovalRequest['reason'] | 'order_price'; batch_id: string | null; bill_id: string | null; qty: number;
  list_price: number | null; floor_price: number | null; asked_price: number | null; note: string | null; decided_price: number | null; decided_by: string | null;
  decided_at: string | null; created_at: string; status: ApprovalStatus; seconds_left: number;
  /** Set for the price of a wedding order. */
  custom_order_id?: string | null; order_no?: number | null;
}

/** mine: the same request as this device made it, which knows its line on the bill. */
export function toApproval(a: SnapApproval, batches: LiveData['batches'], mine: ApprovalRequest | undefined, now = Date.now()): ApprovalRequest {
  const batch = batches.find((b) => b.id === a.batch_id);
  const list = a.list_price ?? 0;
  const asked = a.asked_price ?? 0;
  // The price of a wedding order is judged like the discount on a whole bill.
  const reason = a.reason === 'order_price' ? 'bill_discount' : a.reason;
  const off = reason === 'bill_discount' ? asked : list - asked;
  return filled<ApprovalRequest>({
    ...mine,
    id: a.id, createdAt: iso(a.created_at),
    // Counted from the seconds left, because this device's clock may be wrong.
    expiresAt: mine && a.status !== 'pending' ? mine.expiresAt : new Date(now + a.seconds_left * 1000).toISOString(),
    requestedBy: a.requested_by, approverRole: a.approver_role, reason, qty: a.qty, variantId: batch?.variantId, batchId: a.batch_id, listPrice: list,
    floorPrice: a.floor_price ?? mine?.floorPrice ?? 0, landedCost: batch?.landedCost ?? mine?.landedCost ?? 0, asked, billId: a.bill_id,
    note: a.order_no ? `Order ${orderNo({ no: a.order_no })}` : a.note, ...(a.custom_order_id ? { lineKey: approvalKey(a.custom_order_id) } : {}),
    discountPercent: a.reason === 'cancel_bill' || list <= 0 ? 0 : Math.round((off * 10_000) / list) / 100,
    status: a.status, decided: a.decided_price, decidedBy: a.decided_by, decidedAt: isoOr(a.decided_at),
  });
}
