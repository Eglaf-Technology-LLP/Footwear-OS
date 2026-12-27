import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Bill, CashMovement, Design, Party, Shift } from '../data/types';

/**
 * Everything done on this device that the server does not have yet, oldest first. It is written to
 * localStorage before the screen says "saved", so closing the tab or losing power keeps it.
 */
export type Op =
  | { kind: 'party'; party: Party }
  | { kind: 'design'; design: Design }
  | { kind: 'shift_open'; shift: Shift }
  | { kind: 'cash'; move: CashMovement }
  | { kind: 'bill'; bill: Bill }
  | { kind: 'shift_close'; shift: Shift };

export type Queued = Op & {
  key: string;
  at: string;
  /** What the server said when it refused. */
  error?: string;
  /** Set when the server has it, until a newer snapshot shows it. */
  sentAt?: number;
};

interface OutboxState {
  /** The counter (or office login) these papers belong to. */
  owner: string | null;
  items: Queued[];
  /** Last bill number used on this device in each financial year. */
  seq: Record<string, number>;
}

export const useOutbox = create<OutboxState>()(
  persist((): OutboxState => ({ owner: null, items: [], seq: {} }), { name: 'foslive-outbox', version: 1 }),
);

export const waiting = (items: readonly Queued[]): Queued[] => items.filter((i) => i.sentAt === undefined);

const subject = (op: Op): string => {
  switch (op.kind) {
    case 'party': return op.party.id;
    case 'design': return op.design.id;
    case 'cash': return op.move.id;
    case 'bill': return op.bill.id;
    default: return op.shift.id;
  }
};

export function enqueue(op: Op): void {
  const key = `${op.kind}:${subject(op)}`;
  const { items, seq } = useOutbox.getState();
  const earlier = items.find((i) => i.key === key && i.sentAt === undefined);
  const queued: Queued = { ...op, key, at: new Date().toISOString() };
  const before = useOutbox.getState();
  const patch = {
    // A second change of the same unsent design takes the place of the first.
    items: earlier ? items.map((i) => (i === earlier ? queued : i)) : [...items.filter((i) => i.key !== key), queued],
    ...(op.kind === 'bill' ? { seq: { ...seq, [op.bill.fy]: Math.max(seq[op.bill.fy] ?? 0, Number(op.bill.billNo.split('/')[2])) } } : {}),
  };
  try {
    useOutbox.setState(patch);
  } catch (e) {
    useOutbox.setState(before); // storage is full: not half saved
    throw e;
  }
}

/** What must reach the server first. A paper is not sent while one of these is refused. */
export function blockedBy(item: Queued, items: readonly Queued[]): Queued | undefined {
  const refused = items.filter((i) => i.error && i.sentAt === undefined && i !== item);
  return refused.find((r) => {
    if (item.kind === 'bill') return (r.kind === 'shift_open' && r.shift.id === item.bill.shiftId) || (r.kind === 'party' && r.party.id === item.bill.customerId);
    if (item.kind === 'cash') return r.kind === 'shift_open' && r.shift.id === item.move.shiftId;
    // Closing first would leave the bill or the cash outside the counted drawer for good.
    if (item.kind === 'shift_close') {
      return (r.kind === 'shift_open' && r.shift.id === item.shift.id) || (r.kind === 'bill' && r.bill.shiftId === item.shift.id) || (r.kind === 'cash' && r.move.shiftId === item.shift.id);
    }
    // One open shift per counter: the last one must close first.
    if (item.kind === 'shift_open') return r.kind !== 'party' && r.kind !== 'design';
    return false;
  });
}
