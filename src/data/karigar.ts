import type { VoucherLine } from '../domain/ledger';
import type { Paise } from '../domain/money';
import type { ReceiveLine } from './purchase';

/*
 * Karigar job work: our material, their work. No React and no storage here.
 *
 * Material is an asset of the shop until it becomes part of a finished pair, whether it lies in our
 * store or with the karigar. It sits in the account "Karigar advances and material" with no party
 * on the line, so a karigar's own balance is only money: wages we owe, less advances they took.
 */

/** Quantities are whole thousandths of the unit (2.5 sq ft = 2500), for the same reason money is in paise. */
export type Milli = number;

export interface Material {
  id: string;
  name: string;
  unit: string;
}

export interface JobLine {
  id: string;
  designId: string;
  colour: string;
  size: string;
  qty: number;
  /** Wage per good pair. */
  rate: Paise;
  /** Known already for a customer's order; a normal job gets its prices when the pairs arrive. */
  prices?: PairPrices;
}

export interface PairPrices {
  list: Paise;
  mrp: Paise;
  floor: Paise;
}

export interface Job {
  id: string;
  no: number;
  at: string;
  createdBy: string;
  karigarId: string;
  lines: JobLine[];
  /** Local day, YYYY-MM-DD. */
  dueOn: string;
  note?: string;
  orderId?: string;
  orderNo?: string;
  closedAt?: string;
  closedBy?: string;
  closeReason?: string;
}

export interface JobReceipt {
  id: string;
  jobId: string;
  at: string;
  by: string;
  lines: { lineId: string; good: number; rejected: number }[];
  wages: Paise;
  /** Missing when every pair was rejected. */
  purchaseId?: string;
  lotNo?: number;
  /** The voucher that takes our material out of what the karigar is owed. */
  voucherId?: string;
  rejectReason?: string;
}

export type MaterialMoveKind = 'buy' | 'issue' | 'used' | 'wasted' | 'returned' | 'lost' | 'count';

export interface MaterialMove {
  id: string;
  at: string;
  materialId: string;
  /** With the karigar for this job; missing: in our own store. */
  jobId?: string;
  kind: MaterialMoveKind;
  qty: Milli;
  value: Paise;
  refId: string;
  by: string;
}

export interface Pool {
  qty: Milli;
  value: Paise;
}

export function parseQty(text: string): Milli | null {
  const t = text.replace(/[,\s]/g, '');
  return /^\d{1,7}(\.\d{1,3})?$/.test(t) ? Math.round(Number(t) * 1000) : null;
}

export function formatQty(q: Milli): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(q / 1000);
}

/** What is in our store (no jobId) or with the karigar for one job, by material. */
export function materialPools(moves: readonly MaterialMove[], jobId?: string): Map<string, Pool> {
  const map = new Map<string, Pool>();
  for (const m of moves) {
    if (m.jobId !== jobId) continue;
    const p = map.get(m.materialId) ?? { qty: 0, value: 0 };
    map.set(m.materialId, { qty: p.qty + m.qty, value: p.value + m.value });
  }
  return map;
}

/** Value of part of a pool at its average cost. The last bit takes all that is left, so nothing is stranded. */
export function takeValue(pool: Pool | undefined, qty: Milli, name: string): Paise {
  if (!Number.isSafeInteger(qty) || qty < 0) throw new Error(`${name}: enter a valid quantity`);
  if (qty === 0) return 0;
  if (!pool || qty > pool.qty) throw new Error(`${name}: only ${formatQty(Math.max(0, pool?.qty ?? 0))} available`);
  return qty === pool.qty ? pool.value : Math.round((pool.value * qty) / pool.qty);
}

export interface LineProgress {
  ordered: number;
  good: number;
  rejected: number;
  pending: number;
}

export function lineProgress(job: Job, receipts: readonly JobReceipt[]): Map<string, LineProgress> {
  const map = new Map(job.lines.map((l) => [l.id, { ordered: l.qty, good: 0, rejected: 0, pending: l.qty }]));
  for (const r of receipts) {
    if (r.jobId !== job.id) continue;
    for (const l of r.lines) {
      const p = map.get(l.lineId);
      if (!p) continue;
      p.good += l.good;
      p.rejected += l.rejected;
      p.pending -= l.good + l.rejected;
    }
  }
  return map;
}

export function jobProgress(job: Job, receipts: readonly JobReceipt[]): LineProgress {
  const sum = { ordered: 0, good: 0, rejected: 0, pending: 0 };
  for (const p of lineProgress(job, receipts).values()) {
    sum.ordered += p.ordered;
    sum.good += p.good;
    sum.rejected += p.rejected;
    sum.pending += p.pending;
  }
  return sum;
}

/** Days past the due date while pairs are still to come. */
export function daysLate(job: Job, receipts: readonly JobReceipt[], today: string): number {
  if (job.closedAt || jobProgress(job, receipts).pending <= 0) return 0;
  return Math.max(0, dayDiff(job.dueOn, today));
}

/** Whole calendar days from one local day to another. */
export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function isDay(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text));
}

export function checkPrices(p: PairPrices | undefined, label: string): PairPrices {
  if (!p || [p.list, p.mrp, p.floor].some((n) => !Number.isSafeInteger(n) || n < 0) || p.list === 0 || p.mrp === 0) {
    throw new Error(`${label}: enter the selling price, MRP and floor price`);
  }
  if (p.list > p.mrp) throw new Error(`${label}: the selling price is above the MRP`);
  if (p.floor > p.list) throw new Error(`${label}: the floor price is above the selling price`);
  return p;
}

export interface ReceiveJobInput {
  jobId: string;
  lines: { lineId: string; good: number; rejected: number }[];
  /** Material that went into these pairs, and what was wasted while making them. */
  material: { materialId: string; used: Milli; wasted: Milli }[];
  prices?: PairPrices;
  rejectReason?: string;
  /** The karigar pays for the material of rejected pairs. */
  chargeRejected: boolean;
  /** Part of the wages kept back against an earlier advance. */
  cutAdvance: Paise;
  /** GST on a registered karigar's bill. */
  gst?: Paise;
}

export interface ReceiptPlan {
  lines: { lineId: string; good: number; rejected: number }[];
  good: number;
  rejected: number;
  wages: Paise;
  materialValue: Paise;
  /** Material in one good pair, whole paise. */
  materialPerPair: Paise;
  receive: ReceiveLine[];
  moves: { materialId: string; kind: 'used' | 'wasted'; qty: Milli; value: Paise }[];
  /** Balanced. Empty when no material was used. */
  correction: VoucherLine[];
  finishes: boolean;
}

/**
 * Works out what one lot of finished pairs does to the books.
 *
 * receivePurchase adds pairs × (material + wage) to stock and says the karigar is owed all of it.
 * The material was ours, so the correction takes it off what they are owed and out of the material
 * account. What then stands against their name is wages (and GST on their bill).
 *
 * Material in rejected pairs never reaches stock: it is a loss, or the karigar pays for it.
 */
export function planReceipt(
  input: ReceiveJobInput,
  job: Job,
  receipts: readonly JobReceipt[],
  pools: ReadonlyMap<string, Pool>,
  nameOf: (materialId: string) => string,
): ReceiptPlan {
  if (job.closedAt) throw new Error('This job is closed');
  const progress = lineProgress(job, receipts);
  const lines = input.lines.filter((l) => l.good !== 0 || l.rejected !== 0);
  if (new Set(lines.map((l) => l.lineId)).size !== lines.length) throw new Error('A size is entered twice');
  let good = 0;
  let rejected = 0;
  let wages = 0;
  for (const l of lines) {
    const line = job.lines.find((x) => x.id === l.lineId);
    const p = progress.get(l.lineId);
    if (!line || !p) throw new Error('This job has changed; open it again');
    if (![l.good, l.rejected].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error('Pairs must be whole numbers');
    if (l.good + l.rejected > p.pending) throw new Error(`Size ${line.size}: only ${p.pending} pairs are pending`);
    good += l.good;
    rejected += l.rejected;
    wages += l.good * line.rate;
  }
  if (good + rejected === 0) throw new Error('Enter the pairs that came');
  if (rejected > 0 && (input.rejectReason ?? '').trim().length < 3) throw new Error('Say why the pairs were rejected');

  const moves: ReceiptPlan['moves'] = [];
  let materialValue = 0;
  if (new Set(input.material.map((m) => m.materialId)).size !== input.material.length) throw new Error('A material is entered twice');
  for (const m of input.material) {
    const name = nameOf(m.materialId);
    if (![m.used, m.wasted].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error(`${name}: enter a valid quantity`);
    const total = takeValue(pools.get(m.materialId), m.used + m.wasted, name);
    const wasted = m.used === 0 ? total : Math.round((total * m.wasted) / Math.max(1, m.used + m.wasted));
    if (m.used) moves.push({ materialId: m.materialId, kind: 'used', qty: m.used, value: total - wasted });
    if (m.wasted) moves.push({ materialId: m.materialId, kind: 'wasted', qty: m.wasted, value: wasted });
    materialValue += total;
  }

  const inGood = Math.round((materialValue * good) / (good + rejected));
  const inRejected = materialValue - inGood;
  const materialPerPair = good > 0 ? Math.floor(inGood / good) : 0;
  const correction = (
    [
      { account: 'creditors', amount: materialPerPair * good + (input.chargeRejected ? inRejected : 0), partyId: job.karigarId },
      { account: 'stock_loss', amount: input.chargeRejected ? 0 : inRejected },
      // A few paise that do not divide equally between the pairs.
      { account: 'round_off', amount: inGood - materialPerPair * good },
      { account: 'karigar_advance', amount: -materialValue },
    ] satisfies VoucherLine[]
  ).filter((l) => l.amount !== 0);

  const receive = lines
    .filter((l) => l.good > 0)
    .map((l): ReceiveLine => {
      const line = job.lines.find((x) => x.id === l.lineId)!;
      const p = checkPrices(line.prices ?? input.prices, `Size ${line.size}`);
      return {
        designId: line.designId, size: line.size, colour: line.colour, qty: l.good,
        unitCost: materialPerPair + line.rate, listPrice: p.list, mrp: p.mrp, floorPrice: p.floor,
      };
    });
  const materialLeft = [...pools.entries()].some(([id, p]) => p.qty > moves.filter((m) => m.materialId === id).reduce((a, m) => a + m.qty, 0));
  const finishes = [...progress.values()].reduce((a, p) => a + p.pending, 0) === good + rejected && !materialLeft;
  return { lines, good, rejected, wages, materialValue, materialPerPair, receive, moves, correction, finishes };
}

/** The share of what is with the karigar that these pairs should have used, as a starting guess. */
export function suggestUsed(pool: Pool, pairs: number, pending: number): Milli {
  if (pending <= 0 || pairs <= 0) return 0;
  return pairs >= pending ? pool.qty : Math.round((pool.qty * pairs) / pending);
}

export interface KarigarStats {
  good: number;
  rejected: number;
  pending: number;
  lateJobs: number;
  /** Quantity wasted or lost, as a percent of all material consumed. By value, so units can be mixed. */
  wastePercent: number;
}

export function karigarStats(karigarId: string, jobs: readonly Job[], receipts: readonly JobReceipt[], moves: readonly MaterialMove[], today: string): KarigarStats {
  const own = jobs.filter((j) => j.karigarId === karigarId);
  const ids = new Set(own.map((j) => j.id));
  const out: KarigarStats = { good: 0, rejected: 0, pending: 0, lateJobs: 0, wastePercent: 0 };
  for (const j of own) {
    const p = jobProgress(j, receipts);
    out.good += p.good;
    out.rejected += p.rejected;
    if (!j.closedAt) out.pending += p.pending;
    if (daysLate(j, receipts, today) > 0) out.lateJobs += 1;
  }
  let used = 0;
  let wasted = 0;
  for (const m of moves) {
    if (!m.jobId || !ids.has(m.jobId)) continue;
    if (m.kind === 'used') used -= m.value;
    if (m.kind === 'wasted' || m.kind === 'lost') wasted -= m.value;
  }
  out.wastePercent = used + wasted > 0 ? Math.round((wasted * 1000) / (used + wasted)) / 10 : 0;
  return out;
}
