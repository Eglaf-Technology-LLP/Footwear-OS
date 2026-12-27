import { nowIso, uid } from '../lib/util';
import { createModuleStore } from './moduleStore';
import { DEFAULT_RULES, type BuyLine, type ServerSales, type PlacedOrder, type ReorderRules } from './reorder';
import { localDay } from './purchase';
import { useData } from './store';

interface ReorderState {
  rules: ReorderRules;
  /** Smallest number of pairs to keep, per size. */
  min: Record<string, number>;
  /** Quantities typed over the suggestion. */
  typed: Record<string, number>;
  placed: PlacedOrder[];
  /** Live: worked out by the server, because this device has only the bills of the last 45 days. */
  server: ServerSales | null;
  setRules: (rules: ReorderRules, staffId: string) => void;
  setMin: (variantIds: readonly string[], pairs: number, staffId: string) => void;
  /** null goes back to the suggestion. */
  setTyped: (variantId: string, qty: number | null, staffId: string) => void;
  placeOrder: (vendor: string, lines: readonly BuyLine[], staffId: string, more?: Pick<PlacedOrder, 'vendorId' | 'dueOn' | 'note'>) => PlacedOrder;
  /** The vendor will not send the rest. */
  closePlaced: (id: string, staffId: string) => void;
}

function requireSenior(staffId: string): void {
  const role = useData.getState().staff.find((s) => s.id === staffId && !s.inactive)?.role;
  if (role !== 'owner' && role !== 'manager') throw new Error('Only the owner or a manager can plan buying');
}
const whole = (n: number) => Number.isInteger(n) && n >= 0 && n <= 9999;

export const useReorder = createModuleStore<ReorderState>('reorder', (set, get) => ({
  rules: DEFAULT_RULES,
  min: {},
  typed: {},
  placed: [],
  server: null,

  setRules: (rules, staffId) => {
    requireSenior(staffId);
    if (!Number.isInteger(rules.coverDays) || rules.coverDays < 1 || rules.coverDays > 365) throw new Error('Days must be 1 to 365');
    set({ rules });
    useData.getState().log('module', `Reorder: stock for ${rules.coverDays} days, wholesale ${rules.countWholesale ? 'counted' : 'not counted'}`, staffId);
  },

  setMin: (variantIds, pairs, staffId) => {
    requireSenior(staffId);
    if (!whole(pairs)) throw new Error('Pairs must be a whole number');
    set((s) => ({ min: { ...s.min, ...Object.fromEntries(variantIds.map((id) => [id, pairs])) } }));
  },

  setTyped: (variantId, qty, staffId) => {
    requireSenior(staffId);
    if (qty !== null && !whole(qty)) throw new Error('Pairs must be a whole number');
    set((s) => {
      const typed = { ...s.typed };
      if (qty === null) delete typed[variantId];
      else typed[variantId] = qty;
      return { typed };
    });
  },

  placeOrder: (vendor, lines, staffId, more = {}) => {
    requireSenior(staffId);
    if (lines.length === 0 || lines.some((l) => !whole(l.qty) || l.qty === 0)) throw new Error('Nothing to order');
    if (more.dueOn && more.dueOn < localDay()) throw new Error('The day it is expected is over');
    const no = Math.max(0, ...get().placed.map((o) => o.no ?? 0)) + 1;
    const order: PlacedOrder = { id: uid(), no, ...more, at: nowIso(), by: staffId, vendor, lines: lines.map(({ variantId, qty }) => ({ variantId, qty })) };
    set((s) => ({
      placed: [order, ...s.placed],
      typed: Object.fromEntries(Object.entries(s.typed).filter(([id]) => !lines.some((l) => l.variantId === id))),
    }));
    useData.getState().log('module', `Ordered ${lines.reduce((a, l) => a + l.qty, 0)} pairs from ${vendor}`, staffId);
    return order;
  },

  closePlaced: (id, staffId) => {
    requireSenior(staffId);
    const order = get().placed.find((o) => o.id === id);
    if (!order || order.closed) throw new Error('This order is already closed');
    set((s) => ({ placed: s.placed.map((o) => (o.id === id ? { ...o, closed: { at: nowIso(), by: staffId } } : o)) }));
    useData.getState().log('module', `Order to ${order.vendor} closed, the rest is not coming`, staffId);
  },
}));
