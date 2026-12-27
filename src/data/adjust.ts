import type { AccountId } from '../domain/ledger';
import type { Paise } from '../domain/money';
import { nowIso, uid } from '../lib/util';
import { freeStock, takeLots, variantLabel, type LotQty, type Picked } from './lots';
import { createModuleStore } from './moduleStore';
import { useOnline } from './onlineStore';
import { useCounter, useData } from './store';

/*
 * Pairs that leave or join the stock without a sale and without a full count. The same rules as
 * save_adjustment() and reverse_adjustment() in the database.
 */

export type AdjustReason = 'damaged' | 'lost' | 'found' | 'sample' | 'own_use' | 'single_shoe';
/** account: what the cost becomes in the books. */
export const ADJUST_REASONS: Record<AdjustReason, { label: string; words: string; account: AccountId; gst?: string }> = {
  damaged: { label: 'Damaged, cannot be sold', words: 'damaged', account: 'stock_loss', gst: '17(5)(h)' },
  single_shoe: { label: 'One shoe of the pair is missing', words: 'one shoe missing', account: 'stock_loss', gst: '17(5)(h)' },
  lost: { label: 'Lost or stolen', words: 'lost', account: 'stock_loss', gst: '17(5)(h)' },
  sample: { label: 'Given as sample or gift', words: 'given as sample or gift', account: 'other_expense', gst: '17(5)(h)' },
  own_use: { label: 'Taken for own use', words: 'taken for own use', account: 'capital', gst: '17(5)(g)' },
  found: { label: 'Found, not in the system', words: 'found', account: 'stock_loss' },
};

/** For the CA. Nothing is posted for it. */
export const gstNote = (reason: AdjustReason, composition: boolean): string | null => {
  const section = ADJUST_REASONS[reason].gst;
  return !section || composition ? null
    : `For your CA: GST claimed on these pairs may have to be given back, section ${section} of the CGST Act. This app does not post it. If your CA agrees, give the amount in GSTR-3B.`;
};

export interface Adjustment {
  id: string;
  no: number;
  at: string;
  locationId: string;
  staffId: string;
  reason: AdjustReason;
  note?: string;
  /** Live, only that there is one. */
  photo?: string | true;
  /** qty below 0: the pairs left. */
  lots: LotQty[];
  /** What the stock gained or lost at cost. Missing for a manager. */
  value?: Paise;
  /** The demo: the cost of each lot when it was saved. */
  costs?: Record<string, Paise>;
  /** Numbers of the adjustment this one takes back, and of the one that took this back. */
  reverses?: number;
  reversedBy?: number;
}

export interface AdjustInput {
  locationId: string;
  reason: AdjustReason;
  note: string;
  photo?: string;
  /** Typed and scanned pairs by size. A scanned pair is taken from its own lot. */
  picked: Picked;
}

/** Free pairs of a place: less those kept for orders and those in the bill being made there. */
export function freeAt(place: string): Map<string, number> {
  const d = useData.getState();
  return freeStock(d.movements, place, useCounter.getState().lines, d.settings.locationId, useOnline.getState().orders);
}

/** A scanned pair is of its own lot. The others: the oldest lots go first, and found pairs join the newest lot. */
export function lotsFor(a: AdjustInput): LotQty[] {
  const d = useData.getState();
  const free = freeAt(a.locationId);
  const wanted = Object.entries(a.picked.count).filter(([, n]) => n !== 0);
  if (wanted.length === 0) throw new Error('Enter the pairs');
  return wanted.flatMap(([variantId, qty]) => {
    const name = variantLabel(variantId, d.designs, d.variants);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw new Error(`${name}: enter 1 to 999 pairs`);
    if (a.reason !== 'found') return takeLots(d.batches, free, variantId, qty, a.picked.scans, `${name}, free to take`);
    const own = d.batches.filter((b) => b.variantId === variantId).sort((x, y) => y.lotNo - x.lotNo);
    if (!own[0]) throw new Error(`${name} was never received. Enter it in Stock in.`);
    const lots = new Map(own.flatMap((b) => (a.picked.scans[b.id] ? [[b.id, a.picked.scans[b.id]!] as const] : [])));
    const rest = qty - [...lots.values()].reduce((x, n) => x + n, 0);
    if (rest < 0) throw new Error(`${name}: more tags were scanned than pairs entered`);
    if (rest > 0) lots.set(own[0].id, (lots.get(own[0].id) ?? 0) + rest);
    return [...lots].map(([batchId, n]) => ({ batchId, qty: n }));
  });
}

interface AdjustState {
  list: Adjustment[];
}
export const useAdjust = createModuleStore<AdjustState>('adjust', () => ({ list: [] }));

function post(a: Omit<Adjustment, 'id' | 'no' | 'at' | 'value' | 'costs'>, costs: ReadonlyMap<string, Paise>, text: string): Adjustment {
  const d = useData.getState();
  const { list } = useAdjust.getState();
  const value = a.lots.reduce((x, l) => x + l.qty * (costs.get(l.batchId) ?? 0), 0);
  const saved: Adjustment = { ...a, id: uid(), no: Math.max(0, ...list.map((x) => x.no)) + 1, at: nowIso(), value, costs: Object.fromEntries(a.lots.map((l) => [l.batchId, costs.get(l.batchId) ?? 0])) };
  const words = `Stock adjustment SA-${saved.no}, ${text}`;
  d.addMovements(
    a.lots.map((l) => ({ ...l, reason: a.reason === 'damaged' || a.reason === 'single_shoe' ? 'damage' as const : 'adjustment' as const, refId: saved.id, locationId: a.locationId })), words, a.staffId);
  if (value !== 0) {
    d.postVoucher({ kind: 'stock', text: words, refId: saved.id, staffId: a.staffId, lines: [{ account: 'stock', amount: value }, { account: ADJUST_REASONS[a.reason].account, amount: -value }] });
  }
  return saved;
}

const senior = (staffId: string) => {
  const role = useData.getState().staff.find((s) => s.id === staffId && !s.inactive)?.role;
  if (role !== 'owner' && role !== 'manager') throw new Error('Only the owner or a manager can adjust stock');
};
const costNow = () => new Map(useData.getState().batches.map((b) => [b.id, b.landedCost]));

/** The demo. */
export function adjustHere(input: AdjustInput, staffId: string): number {
  senior(staffId);
  const lots = lotsFor(input);
  const sign = input.reason === 'found' ? 1 : -1;
  const note = input.note.trim();
  const saved = post(
    { locationId: input.locationId, staffId, reason: input.reason, lots: lots.map((l) => ({ ...l, qty: sign * l.qty })), ...(note ? { note } : {}), ...(input.photo ? { photo: input.photo } : {}) },
    costNow(), `${ADJUST_REASONS[input.reason].words}${note ? `: ${note}` : ''}`,
  );
  useAdjust.setState((s) => ({ list: [saved, ...s.list] }));
  return saved.no;
}

export function takeBackHere(id: string, reason: string, staffId: string): number {
  senior(staffId);
  const why = reason.trim();
  if (why.length < 3) throw new Error('Give a reason');
  const a = useAdjust.getState().list.find((x) => x.id === id);
  if (!a) throw new Error('Adjustment not found');
  if (a.reverses) throw new Error('This one takes back another. Make a new adjustment instead.');
  if (a.reversedBy) throw new Error(`SA-${a.no} was already taken back`);
  const free = freeAt(a.locationId);
  if (a.lots.some((l) => l.qty > Math.max(0, free.get(l.batchId) ?? 0))) throw new Error('These pairs were sold or kept meanwhile, so they cannot be taken off again');
  // At the cost it was saved with, so the books come back to where they were.
  const { list: before } = useAdjust.getState();
  const costs = new Map([...costNow(), ...Object.entries(a.costs ?? {})]);
  const saved = post({ locationId: a.locationId, staffId, reason: a.reason, note: why, reverses: a.no, lots: a.lots.map((l) => ({ ...l, qty: -l.qty })) }, costs, `takes back SA-${a.no}: ${why}`);
  useAdjust.setState({ list: [saved, ...before.map((x) => (x.id === id ? { ...x, reversedBy: saved.no } : x))] });
  return saved.no;
}
