import type { Paise } from '../domain/money';
import { useOnline } from './onlineStore';
import { nowIso, uid } from '../lib/util';
import { freeStock, nPairs, NOTHING_PICKED, takeLots, variantLabel, type LotQty, type Picked } from './lots';
import { createModuleStore } from './moduleStore';
import { useCounter, useData } from './store';
import type { Batch } from './types';

/*
 * Moving pairs between places. transfer_out takes them from the sending place at dispatch and
 * transfer_in adds them where they are received, so in between they belong to neither place. What is
 * on the way is always dispatch - received - written off, never a stored number. The books keep
 * those pairs in "Stock at cost" until they are received or written off.
 */

export type ShortReason = 'coming' | 'missing' | 'damaged' | 'wrong_count';
export const SHORT_REASONS: Record<ShortReason, string> = {
  coming: 'Rest is still coming',
  missing: 'Not in the carton',
  damaged: 'Damaged on the way',
  wrong_count: 'Sender sent fewer',
};

interface Step {
  /** Live: the id the app sent it with. */
  id?: string;
  at: string;
  by: string;
}
export interface Transfer {
  id: string;
  no: string;
  from: string;
  to: string;
  note?: string;
  requestedAt: string;
  requestedBy: string;
  lines: { variantId: string; qty: number }[];
  dispatch?: Step & { lots: LotQty[]; carrier?: string };
  /** place is where they were found: the receiving place, or back at the sending place. */
  receipts: (Step & { lots: LotQty[]; place: string })[];
  shortage?: Step & { reason: ShortReason };
  writeOffs: (Step & { lots: LotQty[]; reason: string; value: Paise })[];
  cancelled?: Step & { reason: string };
}

export type TransferStatus = 'requested' | 'in_transit' | 'short' | 'done' | 'cancelled';
export const STATUS_LABEL: Record<TransferStatus, string> = {
  requested: 'Asked', in_transit: 'On the way', short: 'Short, to settle', done: 'Done', cancelled: 'Cancelled',
};

/** Pairs of one transfer that were sent but not yet received or written off, by lot. */
export function onTheWay(t: Transfer): Map<string, number> {
  const map = new Map<string, number>();
  for (const l of t.dispatch?.lots ?? []) map.set(l.batchId, (map.get(l.batchId) ?? 0) + l.qty);
  for (const step of [...t.receipts, ...t.writeOffs]) for (const l of step.lots) map.set(l.batchId, (map.get(l.batchId) ?? 0) - l.qty);
  for (const [id, n] of map) if (n === 0) map.delete(id);
  return map;
}

/** Every pair on the way in the whole business. Stock of all places + this = the books' stock. */
export function inTransitByBatch(transfers: readonly Transfer[], to?: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const t of transfers) {
    if (to && t.to !== to) continue;
    for (const [id, n] of onTheWay(t)) map.set(id, (map.get(id) ?? 0) + n);
  }
  return map;
}

export function inTransitValue(transfers: readonly Transfer[], batches: readonly Batch[]): Paise {
  const map = inTransitByBatch(transfers);
  return batches.reduce((a, b) => a + (map.get(b.id) ?? 0) * b.landedCost, 0);
}

export function transferStatus(t: Transfer): TransferStatus {
  if (t.cancelled) return 'cancelled';
  if (!t.dispatch) return 'requested';
  if (onTheWay(t).size === 0) return 'done';
  return t.shortage ? 'short' : 'in_transit';
}

/** Pairs picked for one step must not be taken for the count of the next one. */
export const pickKey = (t: Transfer): string => `${t.id}:${(t.dispatch ? 1 : 0) + t.receipts.length + t.writeOffs.length}`;

export const pairsOf = (lots: readonly { qty: number }[]): number => lots.reduce((a, l) => a + l.qty, 0);

export interface TransferInput {
  from: string;
  to: string;
  note: string;
  lines: { variantId: string; qty: number }[];
}

interface TransfersState {
  transfers: Transfer[];
  /** Pairs scanned or typed so far, kept so that a page change or another person's PIN loses nothing. */
  picked: Record<string, Picked>;
  /** Live: pairs promised to customers, which cannot be sent. */
  kept: { place: string; batchId: string; qty: number }[];
  setPicked: (transferId: string, picked: Picked) => void;
  /** Anyone may ask. */
  request: (input: TransferInput, staffId: string) => Transfer;
  dispatch: (id: string, carrier: string, staffId: string) => void;
  receive: (id: string, place: string, reason: ShortReason | undefined, staffId: string) => void;
  writeOff: (id: string, reason: string, staffId: string) => void;
  cancel: (id: string, reason: string, staffId: string) => void;
}

const roleOf = (staffId: string) => useData.getState().staff.find((s) => s.id === staffId && !s.inactive)?.role;
const placeName = (id: string) => useData.getState().locations.find((l) => l.id === id)?.name ?? 'that place';

/** This device works for one place; the owner may act for any. */
export function canActFor(place: string, role: string | undefined, here: string): boolean {
  return role === 'owner' || (role === 'manager' && place === here);
}
function requirePlace(place: string, staffId: string, what: string): void {
  const role = roleOf(staffId);
  if (role !== 'owner' && role !== 'manager') throw new Error(`Only the owner or a manager can ${what}`);
  if (!canActFor(place, role, useData.getState().settings.locationId)) throw new Error(`Only ${placeName(place)} can ${what}`);
}

export const useTransfers = createModuleStore<TransfersState>('transfers', (set, get) => {
  const find = (id: string): Transfer => {
    const t = get().transfers.find((x) => x.id === id);
    if (!t) throw new Error('Transfer not found');
    return t;
  };
  const save = (t: Transfer) =>
    set((s) => {
      const picked = { ...s.picked };
      delete picked[t.id];
      return { transfers: s.transfers.map((x) => (x.id === t.id ? t : x)), picked };
    });
  const label = (variantId: string) => variantLabel(variantId, useData.getState().designs, useData.getState().variants);

  return {
    transfers: [],
    picked: {},
    kept: [],
    setPicked: (id, picked) => set((s) => ({ picked: { ...s.picked, [id]: picked } })),

    request: (input, staffId) => {
      const d = useData.getState();
      if (!roleOf(staffId)) throw new Error('Enter your PIN first');
      if (![input.from, input.to].every((p) => d.locations.some((l) => l.id === p))) throw new Error('Choose both places');
      if (input.from === input.to) throw new Error('Choose two different places');
      const lines = input.lines.filter((l) => l.qty !== 0);
      if (lines.length === 0) throw new Error('Enter the pairs you need');
      if (lines.some((l) => !Number.isInteger(l.qty) || l.qty < 0 || !d.variants.some((v) => v.id === l.variantId))) throw new Error('Pairs must be whole numbers');
      if (new Set(lines.map((l) => l.variantId)).size !== lines.length) throw new Error('A size is entered twice');
      const t: Transfer = {
        id: uid(), no: `TR-${get().transfers.length + 1}`, from: input.from, to: input.to, requestedAt: nowIso(), requestedBy: staffId,
        lines, receipts: [], writeOffs: [], ...(input.note.trim() ? { note: input.note.trim() } : {}),
      };
      set((s) => ({ transfers: [t, ...s.transfers] }));
      d.log('module', `${t.no}: ${placeName(t.to)} asked ${placeName(t.from)} for ${nPairs(pairsOf(lines))}`, staffId);
      return t;
    },

    dispatch: (id, carrier, staffId) => {
      const t = find(id);
      if (transferStatus(t) !== 'requested') throw new Error('This transfer was already sent or cancelled');
      requirePlace(t.from, staffId, 'send these pairs');
      const d = useData.getState();
      const p = get().picked[id] ?? NOTHING_PICKED;
      const free = freeStock(d.movements, t.from, useCounter.getState().lines, d.settings.locationId, useOnline.getState().orders, { shelfOnly: true });
      const lots: LotQty[] = [];
      for (const [variantId, qty] of Object.entries(p.count)) {
        const asked = t.lines.find((l) => l.variantId === variantId)?.qty ?? 0;
        if (qty > asked) throw new Error(`${label(variantId)}: ${asked} asked, not ${qty}`);
        lots.push(...takeLots(d.batches, free, variantId, qty, p.scans, label(variantId)));
      }
      if (lots.length === 0) throw new Error('Scan or type the pairs you are sending');
      d.addMovements(
        lots.map((l) => ({ ...l, qty: -l.qty, reason: 'transfer_out' as const, refId: id, locationId: t.from })),
        `${t.no}: ${nPairs(pairsOf(lots))} sent from ${placeName(t.from)} to ${placeName(t.to)}`, staffId,
      );
      save({ ...t, dispatch: { at: nowIso(), by: staffId, lots, ...(carrier.trim() ? { carrier: carrier.trim() } : {}) } });
    },

    receive: (id, place, reason, staffId) => {
      const t = find(id);
      const status = transferStatus(t);
      if (status !== 'in_transit' && status !== 'short') throw new Error('Nothing of this transfer is on the way');
      if (place !== t.to && place !== t.from) throw new Error('These pairs were not sent to this place');
      requirePlace(place, staffId, 'take these pairs in');
      const d = useData.getState();
      const p = get().picked[id] ?? NOTHING_PICKED;
      const way = onTheWay(t);
      const lots: LotQty[] = [];
      for (const [variantId, qty] of Object.entries(p.count)) {
        lots.push(...takeLots(d.batches, way, variantId, qty, p.scans, `${label(variantId)}, still on the way`));
      }
      const got = pairsOf(lots);
      const left = [...way.values()].reduce((a, n) => a + n, 0) - got;
      if (place === t.from && got === 0) throw new Error('Scan or type the pairs that came back');
      if (place === t.to && left > 0 && !reason) throw new Error(`${nPairs(left)} short. Choose the reason.`);
      if (got > 0) {
        d.addMovements(
          lots.map((l) => ({ ...l, reason: 'transfer_in' as const, refId: id, locationId: place })),
          `${t.no}: ${nPairs(got)} received at ${placeName(place)}${left > 0 ? `, ${left} still open` : ''}`, staffId,
        );
      } else d.log('module', `${t.no}: nothing arrived at ${placeName(place)}, ${nPairs(left)} open`, staffId);
      const at = nowIso();
      const next: Transfer = { ...t, receipts: got > 0 ? [...t.receipts, { at, by: staffId, lots, place }] : t.receipts };
      if (place === t.to && left > 0 && reason) next.shortage = { at, by: staffId, reason };
      save(next);
    },

    writeOff: (id, reason, staffId) => {
      const t = find(id);
      if (transferStatus(t) !== 'short') throw new Error('Only pairs that the receiving place reported short can be written off');
      const role = roleOf(staffId);
      if (role !== 'owner' && role !== 'manager') throw new Error('Only the owner or a manager can write off pairs');
      // Whoever handled the carton must not be the one who closes the loss.
      if (role !== 'owner' && [t.dispatch?.by, t.shortage?.by, ...t.receipts.map((r) => r.by)].includes(staffId)) {
        throw new Error('You sent or received these pairs, so the owner must write them off');
      }
      if (reason.trim().length < 3) throw new Error('Give a reason for the loss');
      const d = useData.getState();
      const lots = [...onTheWay(t)].map(([batchId, qty]) => ({ batchId, qty }));
      const value = lots.reduce((a, l) => a + l.qty * (d.batches.find((b) => b.id === l.batchId)?.landedCost ?? 0), 0);
      const text = `${t.no}: ${nPairs(pairsOf(lots))} lost on the way, ${reason.trim()}`;
      if (value > 0) {
        d.postVoucher({
          kind: 'stock', text, refId: id, staffId,
          lines: [{ account: 'stock_loss', amount: value }, { account: 'stock', amount: -value }],
        });
      }
      d.log('module', text, staffId);
      save({ ...t, writeOffs: [...t.writeOffs, { at: nowIso(), by: staffId, lots, reason: reason.trim(), value }] });
    },

    cancel: (id, reason, staffId) => {
      const t = find(id);
      if (transferStatus(t) !== 'requested') throw new Error('These pairs were already sent, so it cannot be cancelled');
      const role = roleOf(staffId);
      if (role !== 'owner' && role !== 'manager' && t.requestedBy !== staffId) throw new Error('Only the person who asked, a manager or the owner can cancel this');
      if (reason.trim().length < 3) throw new Error('Give a reason');
      save({ ...t, cancelled: { at: nowIso(), by: staffId, reason: reason.trim() } });
      useData.getState().log('module', `${t.no} cancelled: ${reason.trim()}`, staffId);
    },
  };
});
