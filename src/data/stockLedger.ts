import type { Paise } from '../domain/money';
import { NO_BRAND } from './brands';
import { inPeriod, dayOf, type Period } from './period';
import { MAIN_LOCATION } from './selectors';
import type { Batch, Design, StockMovement, Variant } from './types';

/*
 * The stock book: what happened to the pairs, and how many there were on any day. Live, the server
 * answers with the same shapes (stock_history() and stock_period()), because a device has no history.
 */

export type MoveKind =
  | 'opening' | 'purchase' | 'sale' | 'cancel' | 'return' | 'purchase_return' | 'transfer_out' | 'transfer_in' | 'count' | 'correct' | 'adjust'
  /** Only in a period: pairs that went onto the way between two places and came off it. */
  | 'way';

export const KIND_LABEL: Record<MoveKind, string> = {
  opening: 'Old stock entered', purchase: 'Received', sale: 'Sold', cancel: 'Bill cancelled', return: 'Returned by customer', purchase_return: 'Sent back to vendor',
  transfer_out: 'Sent to another place', transfer_in: 'Came from another place', count: 'Stock count', correct: 'Lot corrected', adjust: 'Stock adjustment', way: 'On the way between places',
};

/** Reasons of a count and of an adjustment, in one list for the history. */
const REASON_TEXT: Record<string, string> = {
  not_found: 'not found', damaged: 'damaged', found: 'found', entry_mistake: 'entry mistake', lost: 'lost', sample: 'sample or gift', own_use: 'own use', single_shoe: 'one shoe missing',
  reversed: 'taken back',
};

export interface HistoryMove {
  id: string;
  at: string;
  locationId: string;
  batchId: string;
  kind: MoveKind;
  qty: number;
  staffId?: string;
  paper?: string;
  reason?: string;
  note?: string;
}
export interface HistoryRow extends HistoryMove {
  in: number;
  out: number;
  balance: number;
}

/** Pairs in, pairs out and what was left after each entry. */
export function withBalance(opening: number, moves: readonly HistoryMove[]): HistoryRow[] {
  let balance = opening;
  return moves.map((m) => ({ ...m, in: Math.max(0, m.qty), out: Math.max(0, -m.qty), balance: (balance += m.qty) }));
}

export const moveText = (m: Pick<HistoryMove, 'kind' | 'reason'>): string => `${KIND_LABEL[m.kind]}${m.reason ? `: ${REASON_TEXT[m.reason] ?? m.reason}` : ''}`;

/** What a paper is called, by its id. The demo gathers this from its stores. */
export type PaperNames = ReadonlyMap<string, { kind?: MoveKind; paper?: string; reason?: string; note?: string; staffId?: string }>;

const REASON_KIND: Record<StockMovement['reason'], MoveKind> = {
  opening: 'opening', purchase: 'purchase', sale: 'sale', sale_return: 'return', adjustment: 'count', damage: 'count', transfer_out: 'transfer_out', transfer_in: 'transfer_in',
  purchase_return: 'purchase_return',
};
/** A cancelled bill, a correction and an adjustment are told apart by their paper. */
const kindOf = (m: StockMovement, names: PaperNames): MoveKind => (m.reason === 'sale' ? 'sale' : (names.get(m.refId ?? '')?.kind ?? REASON_KIND[m.reason]));

export function demoHistory(movements: readonly StockMovement[], batchIds: ReadonlySet<string>, locationId: string | null, period: Period, names: PaperNames): { opening: number; moves: HistoryMove[] } {
  const own = movements.filter((m) => batchIds.has(m.batchId) && (!locationId || (m.locationId ?? MAIN_LOCATION) === locationId));
  return {
    opening: own.filter((m) => dayOf(m.at) < period.from).reduce((a, m) => a + m.qty, 0),
    moves: own.filter((m) => inPeriod(m.at, period)).sort((a, b) => a.at.localeCompare(b.at)).map((m) => {
      const { kind: _, ...name } = names.get(m.refId ?? '') ?? {};
      return { id: m.id, at: m.at, locationId: m.locationId ?? MAIN_LOCATION, batchId: m.batchId, kind: kindOf(m, names), qty: m.qty, ...name };
    }),
  };
}

// --- Any day, any period ------------------------------------------------------------------------------

/** The place of pairs that are between two places. */
export const ON_THE_WAY = 'way';

export interface LotRow {
  locationId: string;
  batchId: string;
  opening: number;
  closing: number;
  /** Pairs in and out, by kind. */
  moved: Partial<Record<MoveKind, readonly [number, number]>>;
}

/** Stock by the movements beside the stock account of the books, and why they differ. */
export interface StockCheck {
  stock: Paise;
  books: Paise;
  causes: { text: string; amount: Paise }[];
}
export interface PeriodStock {
  rows: LotRow[];
  /** Only for the owner. */
  costs: ReadonlyMap<string, Paise> | null;
  checks: { opening: StockCheck; closing: StockCheck } | null;
}

export function wayRow(batchId: string, opening: number, closing: number): LotRow {
  const net = closing - opening;
  return { locationId: ON_THE_WAY, batchId, opening, closing, moved: net === 0 ? {} : { way: [Math.max(0, net), Math.max(0, -net)] } };
}

/** way: every step of the transfers, + sent, - received or written off. */
export function demoPeriod(movements: readonly StockMovement[], way: readonly { batchId: string; qty: number; at: string }[], period: Period, names: PaperNames): LotRow[] {
  const rows = new Map<string, LotRow & { moved: Partial<Record<MoveKind, [number, number]>> }>();
  for (const m of movements) {
    const day = dayOf(m.at);
    if (day > period.to) continue;
    const locationId = m.locationId ?? MAIN_LOCATION;
    const key = `${locationId}|${m.batchId}`;
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { locationId, batchId: m.batchId, opening: 0, closing: 0, moved: {} }));
    r.closing += m.qty;
    if (day < period.from) {
      r.opening += m.qty;
      continue;
    }
    const pair = (r.moved[kindOf(m, names)] ??= [0, 0]);
    pair[m.qty > 0 ? 0 : 1] += Math.abs(m.qty);
  }
  const between = new Map<string, [number, number]>();
  for (const w of way) {
    const day = dayOf(w.at);
    if (day > period.to) continue;
    const n = between.get(w.batchId) ?? [0, 0];
    between.set(w.batchId, [n[0] + (day < period.from ? w.qty : 0), n[1] + w.qty]);
  }
  return [
    ...[...rows.values()].filter((r) => r.opening !== 0 || r.closing !== 0 || Object.keys(r.moved).length > 0),
    ...[...between].filter(([, n]) => n[0] !== 0 || n[1] !== 0).map(([id, n]) => wayRow(id, n[0], n[1])),
  ];
}

export type GroupBy = 'design' | 'size' | 'category' | 'brand' | 'place' | 'lot';
export interface StockLine {
  key: string;
  name: string;
  detail: string;
  /** Of a design or a size. */
  brand: string;
  opening: number;
  received: number;
  returned: number;
  sold: number;
  sentBack: number;
  /** Between places: 0 for all places together, unless pairs were lost on the way. */
  moved: number;
  /** Counts, corrections and adjustments: + found, - missing. */
  adjusted: number;
  closing: number;
  openingValue: Paise;
  closingValue: Paise;
}

const net = (m: LotRow['moved'], ...kinds: MoveKind[]) => kinds.reduce((a, k) => a + (m[k]?.[0] ?? 0) - (m[k]?.[1] ?? 0), 0);

/** Opening + received + returned - sold - sent back + moved + adjusted = closing, in every line and in the total. */
export function groupStock(
  rows: readonly LotRow[],
  by: GroupBy,
  d: { designs: readonly Design[]; variants: readonly Variant[]; batches: readonly Batch[]; locations: readonly { id: string; name: string }[] },
  costs: ReadonlyMap<string, Paise> | null,
): StockLine[] {
  const batch = new Map(d.batches.map((b) => [b.id, b]));
  const variant = new Map(d.variants.map((v) => [v.id, v]));
  const design = new Map(d.designs.map((x) => [x.id, x]));
  const place = new Map<string, string>([...d.locations.map((l) => [l.id, l.name] as const), [ON_THE_WAY, 'On the way between places']]);
  const label = (r: LotRow): [string, string, string] => {
    const b = batch.get(r.batchId);
    const v = variant.get(b?.variantId ?? '');
    const x = design.get(v?.designId ?? '');
    switch (by) {
      case 'design':
        return [x?.id ?? '?', x?.name ?? 'Removed design', x?.designNo ?? ''];
      case 'size':
        return [v?.id ?? '?', x?.name ?? 'Removed design', `${x?.designNo ?? ''} ${v?.colour ?? ''} ${v?.size ?? ''}`.replace(/\s+/g, ' ').trim()];
      case 'category':
        return [x?.category ?? '?', x ? x.category[0]!.toUpperCase() + x.category.slice(1) : 'Removed design', ''];
      case 'brand':
        return [x?.brand?.trim() || NO_BRAND, x?.brand?.trim() || NO_BRAND, ''];
      case 'place':
        return [r.locationId, place.get(r.locationId) ?? 'Removed place', ''];
      case 'lot':
        return [String(b?.lotNo ?? '?'), b ? `Lot ${b.lotNo}` : 'Removed lot', b?.vendor ?? ''];
    }
  };
  const out = new Map<string, StockLine>();
  for (const r of rows) {
    const [key, name, detail] = label(r);
    let l = out.get(key);
    if (!l) out.set(key, (l = { key, name, detail, brand: by === 'design' || by === 'size' ? design.get(variant.get(batch.get(r.batchId)?.variantId ?? '')?.designId ?? '')?.brand?.trim() ?? '' : '', opening: 0, received: 0, returned: 0, sold: 0, sentBack: 0, moved: 0, adjusted: 0, closing: 0, openingValue: 0, closingValue: 0 }));
    const cost = costs?.get(r.batchId) ?? 0;
    l.opening += r.opening;
    l.received += net(r.moved, 'opening', 'purchase');
    l.returned += net(r.moved, 'cancel', 'return');
    l.sold -= net(r.moved, 'sale');
    l.sentBack -= net(r.moved, 'purchase_return');
    l.moved += net(r.moved, 'transfer_in', 'transfer_out', 'way');
    l.adjusted += net(r.moved, 'count', 'correct', 'adjust');
    l.closing += r.closing;
    l.openingValue += r.opening * cost;
    l.closingValue += r.closing * cost;
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-IN', { numeric: true }) || a.detail.localeCompare(b.detail, 'en-IN', { numeric: true }));
}

/** Pairs in and out by reason. */
export function byKind(rows: readonly LotRow[]): { kind: MoveKind; in: number; out: number }[] {
  const sums = new Map<MoveKind, [number, number]>();
  for (const r of rows) {
    for (const [k, [came, went]] of Object.entries(r.moved) as [MoveKind, readonly [number, number]][]) {
      const s = sums.get(k) ?? [0, 0];
      sums.set(k, [s[0] + came, s[1] + went]);
    }
  }
  return (Object.keys(KIND_LABEL) as MoveKind[]).flatMap((kind) => (sums.has(kind) ? [{ kind, in: sums.get(kind)![0], out: sums.get(kind)![1] }] : []));
}

export const difference = (c: StockCheck): Paise => c.stock - c.books;
