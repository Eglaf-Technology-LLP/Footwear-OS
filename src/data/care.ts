import { financialYear } from '../domain/billNumber';
import type { Paise } from '../domain/money';
import { compareSizes, normaliseSize } from '../domain/sizes';
import { daysSince, formatDate, isValidMobile, nowIso, uid } from '../lib/util';
import { variantLabel } from './lots';
import { createModuleStore } from './moduleStore';
import { dayOf } from './period';
import { localDay } from './purchase';
import type { Asked } from './reorder';
import { isMadeToOrder, MAIN_LOCATION } from './selectors';
import { useData } from './store';
import type { Batch, Design, Variant } from './types';

/* What a customer asked for and did not get, and pairs that came back for repair or with a complaint. No React here. */

// ------------------------------------------------------------------------------- sizes that were not here

/** One of: a size of the list, a design in a size that was never bought, or only words. */
export interface Wish {
  variantId?: string;
  designId?: string;
  size?: string;
  what?: string;
}
export interface SizeRequest extends Wish {
  id: string;
  at: string;
  locationId: string;
  /** The price of one pair; 0 when it is not known. */
  value: Paise;
  by: string;
  name?: string;
  /** With a number the person wants to be told. */
  mobile?: string;
  toldAt?: string;
  outcome?: 'bought' | 'dropped' | 'mistake';
}
export type RequestStep = 'told' | 'bought' | 'dropped' | 'mistake';
export interface RequestInput extends Wish {
  name?: string;
  mobile?: string;
}

/** Whole days and no names: what the office needs to see what was missing. */
export interface MissedFact extends Wish {
  day: string;
  locationId: string;
  times: number;
  /** Of these, people who came back and bought. */
  bought: number;
  value: Paise;
  boughtValue: Paise;
}

type Catalog = { designs: readonly Design[]; variants: readonly Variant[] };

export function wishText(w: Wish, d: Catalog): string {
  if (w.variantId && d.variants.some((v) => v.id === w.variantId)) return variantLabel(w.variantId, d.designs, d.variants);
  const design = d.designs.find((x) => x.id === w.designId);
  return [design?.name ?? w.what ?? 'Item', w.size ? `size ${w.size}` : ''].filter(Boolean).join(' ');
}

/** What is saved: a size that is in the list after all becomes that size. */
export function checkRequest(input: RequestInput, d: Catalog): RequestInput & { value: Paise } {
  const name = input.name?.trim();
  const mobile = input.mobile?.trim();
  if (mobile && !isValidMobile(mobile)) throw new Error('Enter a 10-digit mobile number');
  if (name && !mobile) throw new Error('Enter the mobile number, so the person can be told');
  const person = { ...(name ? { name } : {}), ...(mobile ? { mobile } : {}) };
  const size = input.size?.trim() ? normaliseSize(input.size) : undefined;
  const own = d.variants.filter((v) => v.designId === input.designId);
  const variant = d.variants.find((v) => v.id === input.variantId) ?? (new Set(own.map((v) => v.colour)).size === 1 ? own.find((v) => v.size === size) : undefined);
  if (variant) return { variantId: variant.id, designId: variant.designId, size: variant.size, value: variant.listPrice, ...person };
  if (input.designId) {
    if (!size) throw new Error('Enter the size');
    return { designId: input.designId, size, value: Math.max(0, ...own.map((v) => v.listPrice)), ...person };
  }
  const what = input.what?.trim();
  if (!what) throw new Error('Write what was asked for');
  return { what: what.slice(0, 100), ...(size ? { size } : {}), value: 0, ...person };
}

export interface Place {
  locationId: string;
  pairs: number;
}
/** Free pairs of each place, by lot, turned into places per size, most pairs first. */
export function placesOf(variantId: string, batches: readonly Batch[], free: ReadonlyMap<string, ReadonlyMap<string, number>>): Place[] {
  const lots = batches.filter((b) => b.variantId === variantId);
  return [...free]
    .map(([locationId, byLot]) => ({ locationId, pairs: lots.reduce((a, b) => a + Math.max(0, byLot.get(b.id) ?? 0), 0) }))
    .filter((p) => p.pairs > 0)
    .sort((a, b) => b.pairs - a.pairs);
}

/** Other designs of the same kind that have this size here: same occasion, style and near price first. */
export function similarHere(design: Design, size: string, d: Catalog, pairs: ReadonlyMap<string, number>, most = 4): Variant[] {
  const designs = new Map(d.designs.map((x) => [x.id, x]));
  const price = (v: Variant) => v.listPrice;
  const own = d.variants.filter((v) => v.designId === design.id).map(price);
  const target = own.length ? own.reduce((a, n) => a + n, 0) / own.length : 0;
  const far = (v: Variant) => {
    const x = designs.get(v.designId)!;
    return (x.occasion === design.occasion ? 0 : 1) + (x.style === design.style ? 0 : 1) + (target ? Math.abs(price(v) - target) / target : 0);
  };
  const best = new Map<string, Variant>();
  for (const v of d.variants) {
    if (v.designId === design.id || v.size.toUpperCase() !== size.toUpperCase() || (pairs.get(v.id) ?? 0) <= 0 || isMadeToOrder(v)) continue;
    if (designs.get(v.designId)?.category !== design.category) continue;
    const known = best.get(v.designId);
    if (!known || far(v) < far(known)) best.set(v.designId, v);
  }
  return [...best.values()].sort((a, b) => far(a) - far(b)).slice(0, most);
}

/** The places that have what this person asked for. Words alone are never matched. */
export function placesFor(r: Wish, d: Catalog & { batches: readonly Batch[] }, free: ReadonlyMap<string, ReadonlyMap<string, number>>): Place[] {
  const variants = r.variantId ? [r.variantId] : d.variants.filter((v) => r.designId && v.designId === r.designId && v.size === r.size && !isMadeToOrder(v)).map((v) => v.id);
  const sum = new Map<string, number>();
  for (const id of variants) for (const p of placesOf(id, d.batches, free)) sum.set(p.locationId, (sum.get(p.locationId) ?? 0) + p.pairs);
  return [...sum].map(([locationId, pairs]) => ({ locationId, pairs })).sort((a, b) => b.pairs - a.pairs);
}

export const waitingPeople = (requests: readonly SizeRequest[]): SizeRequest[] =>
  requests.filter((r) => r.mobile && !r.outcome && (!r.toldAt || daysSince(r.toldAt) < 30)).sort((a, b) => a.at.localeCompare(b.at));

/** The message for WhatsApp; the person presses send. */
export const tellText = (r: SizeRequest, item: string, s: { businessName: string; storeName: string; phone: string }): string =>
  [`Namaste${r.name ? ` ${r.name}` : ''}, ${item} that you asked for has come.`, `See it at ${s.businessName}, ${s.storeName}. Pairs are few, so please come soon.`, s.phone].filter(Boolean).join('\n');

export function factsOf(requests: readonly SizeRequest[]): MissedFact[] {
  const map = new Map<string, MissedFact>();
  for (const r of requests) {
    if (r.outcome === 'mistake') continue;
    const day = dayOf(r.at);
    const key = [day, r.locationId, r.variantId, r.designId, r.size, r.what].join('|');
    const f = map.get(key) ?? {
      day, locationId: r.locationId, times: 0, bought: 0, value: 0, boughtValue: 0,
      ...(r.variantId ? { variantId: r.variantId } : {}), ...(r.designId ? { designId: r.designId } : {}), ...(r.size ? { size: r.size } : {}), ...(r.what ? { what: r.what } : {}),
    };
    const came = r.outcome === 'bought';
    map.set(key, { ...f, times: f.times + 1, bought: f.bought + Number(came), value: f.value + r.value, boughtValue: f.boughtValue + (came ? r.value : 0) });
  }
  return [...map.values()];
}

export interface MissedRow {
  key: string;
  item: string;
  size: string;
  variantId?: string;
  times: number;
  bought: number;
  /** One pair for each time, less those who came back and bought. */
  lost: Paise;
  last: string;
}
/** Most often missed first. */
export function missedRows(facts: readonly MissedFact[], d: Catalog): MissedRow[] {
  const map = new Map<string, MissedRow>();
  for (const f of facts) {
    const key = f.variantId ?? `${f.designId ?? f.what?.toLowerCase()}|${f.size ?? ''}`;
    const v = d.variants.find((x) => x.id === f.variantId);
    const design = d.designs.find((x) => x.id === (v?.designId ?? f.designId));
    const row = map.get(key) ?? {
      key, item: design ? [design.designNo, design.name, v?.colour].filter(Boolean).join(' ') : f.what ?? 'Item', size: v?.size ?? f.size ?? '', times: 0, bought: 0, lost: 0, last: f.day,
      ...(f.variantId ? { variantId: f.variantId } : {}),
    };
    map.set(key, { ...row, times: row.times + f.times, bought: row.bought + f.bought, lost: row.lost + f.value - f.boughtValue, last: f.day > row.last ? f.day : row.last });
  }
  return [...map.values()].sort((a, b) => b.times - a.times || b.lost - a.lost || a.item.localeCompare(b.item));
}

/** How often each size was missing, small sizes first. */
export function missedSizes(rows: readonly MissedRow[]): { size: string; times: number }[] {
  const map = new Map<string, number>();
  for (const r of rows) if (r.size) map.set(r.size, (map.get(r.size) ?? 0) + r.times);
  return [...map].map(([size, times]) => ({ size, times })).sort((a, b) => compareSizes(a.size, b.size));
}

/** For buying: a pair that was bought later is already counted as a sale. */
export function askedOf(facts: readonly MissedFact[], today = localDay()): Map<string, Asked> {
  const map = new Map<string, Asked>();
  const now = new Date(`${today}T12:00:00`);
  for (const f of facts) {
    const age = daysSince(`${f.day}T12:00:00`, now);
    const n = f.times - f.bought;
    if (!f.variantId || age >= 90 || n <= 0) continue;
    const a = map.get(f.variantId) ?? { days30: 0, days90: 0 };
    map.set(f.variantId, { days30: a.days30 + (age < 30 ? n : 0), days90: a.days90 + n });
  }
  return map;
}

// ------------------------------------------------------------------------------- repairs and complaints

export const PROBLEMS = { sole: 'Sole came off', stitching: 'Stitching opened', strap: 'Strap or buckle broke', heel: 'Heel broke', colour: 'Colour came off', size: 'Tight or loose', other: 'Something else' } as const;
export const OUTCOMES = { repaired: 'Repaired', replaced: 'New pair given', money_back: 'Money given back', not_repaired: 'Given back as it was' } as const;
export type Problem = keyof typeof PROBLEMS;
export type RepairOutcome = keyof typeof OUTCOMES;

export interface RepairInput {
  /** A complaint is about our goods; a repair is work the customer asks for. */
  kind: 'repair' | 'complaint';
  name?: string;
  mobile?: string;
  billId?: string;
  /** The lot of the pair, which says the vendor. Missing for a pair that is not ours. */
  batchId?: string;
  item?: string;
  problem: Problem;
  note?: string;
  charge: Paise;
  /** The promised day, YYYY-MM-DD. */
  dueOn: string;
}
export interface Repair extends RepairInput {
  id: string;
  no: string;
  at: string;
  locationId: string;
  by: string;
  billNo?: string;
  sentTo?: string;
  sentAt?: string;
  readyAt?: string;
  outcome?: RepairOutcome;
  closedAt?: string;
  /** true: the server has it. */
  photo?: string | true;
}
export type RepairStep = { step: 'sent'; sentTo: string } | { step: 'ready' } | { step: 'given'; outcome: RepairOutcome } | { step: 'day'; dueOn: string };
export type RepairStatus = 'here' | 'sent' | 'ready' | 'closed';
export const REPAIR_STATUS: Record<RepairStatus, string> = { here: 'Here, not started', sent: 'Being repaired', ready: 'Ready to give', closed: 'Given back' };

export const repairStatus = (r: Repair): RepairStatus => (r.closedAt ? 'closed' : r.readyAt ? 'ready' : r.sentAt ? 'sent' : 'here');
export const isLate = (r: Repair, today = localDay()): boolean => !r.closedAt && !r.readyAt && r.dueOn < today;

export function checkRepair(input: RepairInput, today = localDay()): RepairInput {
  const [name, mobile, item, note] = [input.name?.trim(), input.mobile?.trim(), input.item?.trim(), input.note?.trim()];
  if (!name && !mobile) throw new Error('Enter the name or mobile of the customer');
  if (mobile && !isValidMobile(mobile)) throw new Error('Enter a 10-digit mobile number');
  if (!input.batchId && !item) throw new Error('Say which pair it is');
  if (!input.dueOn || input.dueOn < today) throw new Error('Choose the promised day, today or later');
  if (!Number.isInteger(input.charge) || input.charge < 0) throw new Error('Enter the charge in rupees, or leave it empty');
  return {
    kind: input.kind, problem: input.problem, charge: input.charge, dueOn: input.dueOn, ...(name ? { name } : {}), ...(mobile ? { mobile } : {}), ...(note ? { note } : {}),
    ...(input.billId ? { billId: input.billId } : {}), ...(input.batchId ? { batchId: input.batchId } : item ? { item } : {}),
  };
}

export function repairItem(r: Pick<RepairInput, 'batchId' | 'item'>, d: Catalog & { batches: readonly Batch[] }): string {
  const lot = d.batches.find((b) => b.id === r.batchId);
  return lot ? variantLabel(lot.variantId, d.designs, d.variants) : r.item ?? 'Pair';
}

export const repairText = (r: Repair, item: string, s: { businessName: string; storeName: string; phone: string }): string =>
  [
    `Namaste${r.name ? ` ${r.name}` : ''},`,
    repairStatus(r) === 'ready' ? `your pair is ready: ${item}, slip ${r.no}. Please collect it.` : `we have your pair: ${item}, slip ${r.no}. It will be ready by ${formatDate(`${r.dueOn}T12:00:00`)}.`,
    ...(r.charge ? [`Charge: ₹${(r.charge / 100).toFixed(2).replace(/\.00$/, '')}`] : []), `${s.businessName}, ${s.storeName}`, s.phone,
  ].filter(Boolean).join('\n');

export interface FailRow {
  key: string;
  name: string;
  /** Complaints and repairs of pairs from this vendor or of this design. */
  problems: number;
  /** Pairs that left the shop, of every lot. */
  sold: number;
  /** Problems in 100 pairs sold; null when nothing left the shop. */
  percent: number | null;
  most: Problem;
}
/** Which vendor's goods, or which design, came back most. stock: pairs left per lot in the whole business. */
export function failRows(repairs: readonly Repair[], by: 'vendor' | 'design', d: Catalog & { batches: readonly Batch[] }, stock: ReadonlyMap<string, number>): FailRow[] {
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  const designs = new Map(d.designs.map((x) => [x.id, x]));
  const lots = new Map(d.batches.map((b) => [b.id, b]));
  const group = (b: Batch): [string, string] => {
    if (by === 'vendor') return [b.vendor, b.vendor || 'Old stock, vendor not known'];
    const x = designs.get(variants.get(b.variantId)?.designId ?? '');
    return [x?.id ?? '', x ? `${x.designNo} ${x.name}` : 'Item'];
  };
  const map = new Map<string, { name: string; kinds: Map<Problem, number> }>();
  for (const r of repairs) {
    const lot = lots.get(r.batchId ?? '');
    if (!lot || r.problem === 'size') continue; // a tight pair is not the vendor's fault
    const [key, name] = group(lot);
    const g = map.get(key) ?? { name, kinds: new Map<Problem, number>() };
    g.kinds.set(r.problem, (g.kinds.get(r.problem) ?? 0) + 1);
    map.set(key, g);
  }
  const gone = new Map<string, number>();
  for (const b of d.batches) {
    const [key] = group(b);
    if (map.has(key)) gone.set(key, (gone.get(key) ?? 0) + Math.max(0, b.qtyReceived - Math.max(0, stock.get(b.id) ?? 0)));
  }
  return [...map]
    .map(([key, { name, kinds }]): FailRow => {
      const problems = [...kinds.values()].reduce((a, n) => a + n, 0);
      const sold = gone.get(key) ?? 0;
      return { key, name, problems, sold, percent: sold > 0 ? (problems * 100) / sold : null, most: [...kinds].sort((a, b) => b[1] - a[1])[0]![0] };
    })
    .sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0) || b.problems - a.problems);
}

// ------------------------------------------------------------------------------- the demo, and what a live device holds

/** Live: only people who wait, what was noted today, open slips and those of the last 60 days. */
export const useCare = createModuleStore<{ requests: SizeRequest[]; repairs: Repair[] }>('care', () => ({ requests: [], repairs: [] }));

/** Noted on this device and not on the server yet, oldest first. */
export const useUnsentRequests = createModuleStore<{ items: SizeRequest[] }>('size-requests', () => ({ items: [] }), true);

function requireStaff(staffId: string): void {
  if (!useData.getState().staff.some((s) => s.id === staffId && !s.inactive)) throw new Error('Enter your PIN first');
}

export function addRequest(input: RequestInput, staffId: string): SizeRequest {
  requireStaff(staffId);
  const d = useData.getState();
  const r: SizeRequest = { ...checkRequest(input, d), id: uid(), at: nowIso(), locationId: d.settings.locationId || MAIN_LOCATION, by: staffId };
  useCare.setState((s) => ({ requests: [r, ...s.requests] }));
  return r;
}

/** Closing removes the name and the number: they were given only for the message. */
export function stepRequest(id: string, step: RequestStep): void {
  useCare.setState((s) => ({
    requests: s.requests.map((r) => {
      if (r.id !== id || r.outcome) return r;
      if (step === 'told') return { ...r, toldAt: nowIso() };
      const { name: _n, mobile: _m, ...rest } = r;
      return { ...rest, outcome: step };
    }),
  }));
}

export function addRepair(input: RepairInput, photo: string, staffId: string): Repair {
  requireStaff(staffId);
  const d = useData.getState();
  const at = nowIso();
  const fy = financialYear(new Date(at));
  const { repairs } = useCare.getState();
  const n = Math.max(0, ...repairs.filter((x) => x.no.split('/')[1] === fy).map((x) => Number(x.no.split('/')[2]))) + 1;
  const billNo = d.bills.find((b) => b.id === input.billId)?.billNo;
  const r: Repair = {
    ...checkRepair(input), id: uid(), no: `REP/${fy}/${String(n).padStart(7, '0')}`, at, locationId: d.settings.locationId || MAIN_LOCATION, by: staffId,
    ...(billNo ? { billNo } : {}), ...(photo ? { photo } : {}),
  };
  useCare.setState({ repairs: [r, ...repairs] });
  return r;
}

export function stepRepair(id: string, s: RepairStep, staffId: string): void {
  requireStaff(staffId);
  const r = useCare.getState().repairs.find((x) => x.id === id);
  if (!r || r.closedAt) throw new Error('This pair was already given back');
  const at = nowIso();
  const { readyAt: _r, ...notReady } = r;
  let next: Repair;
  if (s.step === 'sent') {
    if (!s.sentTo.trim()) throw new Error('Say who repairs it');
    next = { ...notReady, sentTo: s.sentTo.trim(), sentAt: at };
  } else if (s.step === 'ready') next = { ...r, readyAt: r.readyAt ?? at };
  else if (s.step === 'given') next = { ...r, outcome: s.outcome, closedAt: at };
  else {
    if (!s.dueOn || s.dueOn < localDay()) throw new Error('Choose the promised day, today or later');
    next = { ...r, dueOn: s.dueOn };
  }
  useCare.setState((x) => ({ repairs: x.repairs.map((y) => (y.id === id ? next : y)) }));
}

const theirs = (r: Repair, customerId: string, mobile: string | undefined): boolean =>
  Boolean((mobile && r.mobile === mobile) || (r.billId && useData.getState().bills.some((b) => b.id === r.billId && b.customerId === customerId)));
export const hasOpenRepair = (customerId: string, mobile: string | undefined): boolean => useCare.getState().repairs.some((r) => !r.closedAt && theirs(r, customerId, mobile));

/** A customer deleted on request also leaves these papers. */
export function eraseFromCare(customerId: string, mobile: string | undefined): void {
  useCare.setState((s) => ({
    requests: s.requests.map((r) => {
      if (!mobile || r.mobile !== mobile) return r;
      const { name: _n, mobile: _m, ...rest } = r;
      return rest;
    }),
    repairs: s.repairs.map((r) => {
      if (!theirs(r, customerId, mobile)) return r;
      const { name: _n, mobile: _m, note: _t, photo: _p, ...rest } = r;
      return rest;
    }),
  }));
}
