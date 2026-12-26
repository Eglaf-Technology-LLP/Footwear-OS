import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Paise } from '../domain/money';
import { closeShift as computeClose, type NoteCounts, type ShiftCloseResult } from '../domain/shift';
import { financialYear, formatBillNumber } from '../domain/billNumber';
import { DEMO_SETTINGS, DEMO_STAFF, buildDemoData } from './demo';
import { planCount, type CountInput, type CountRows } from './count';
import { planLotCorrection, type LotEdit } from './lotCorrection';
import { findOpenShift, shiftFigures, stockByBatch } from './selectors';
import { emptyDraft, planPurchase, purchasesFromBatches, type PurchaseDraft, type ReceiveInput } from './purchase';
import type {
  ApprovalRequest,
  ApprovalStatus,
  AuditEvent,
  AuditKind,
  Batch,
  Bill,
  CartLine,
  CashMovement,
  Design,
  LineApproval,
  LineState,
  LotCorrection,
  Purchase,
  Settings,
  Shift,
  Staff,
  StockCount,
  StockMovement,
  Variant,
  Vendor,
} from './types';
import { nowIso, uid } from '../lib/util';

/*
 * Three stores, persisted separately in localStorage so two browser tabs (the counter and the
 * "owner's phone") can run side by side without overwriting each other:
 *   useData      — catalog, stock, bills, shifts, audit. Written by the counter.
 *   useApprovals — approval requests. The counter asks; the owner's phone decides.
 *   useCounter   — the bill being made and who is at the counter.
 * In production useData and useApprovals are backed by Supabase (post_bill, decide_approval,
 * Realtime); the shapes match the database tables.
 */

export type SaveBillInput = Omit<Bill, 'id' | 'billNo' | 'fy' | 'billedAt' | 'status' | 'synced'>;

interface DataState {
  settings: Settings;
  staff: Staff[];
  designs: Design[];
  variants: Variant[];
  batches: Batch[];
  movements: StockMovement[];
  vendors: Vendor[];
  purchases: Purchase[];
  stockCounts: StockCount[];
  lotCorrections: LotCorrection[];
  bills: Bill[];
  shifts: Shift[];
  cashMovements: CashMovement[];
  audit: AuditEvent[];
  billSeq: Record<string, number>;
  log: (kind: AuditKind, text: string, staffId?: string, amount?: Paise) => void;
  resetDemo: () => void;
  openShift: (staffId: string, openingFloat: Paise) => Shift;
  addCashMovement: (kind: 'in' | 'out', amount: Paise, reason: string, staffId: string) => void;
  closeShift: (staffId: string, notes: NoteCounts, coins: Paise) => ShiftCloseResult;
  saveBill: (input: SaveBillInput) => Bill;
  cancelBill: (billId: string, reason: string, staffId: string) => void;
  markSynced: (billIds: readonly string[]) => void;
  /** Adds the design, or replaces the one with the same id. */
  saveDesign: (design: Design, staffId: string) => void;
  addVendor: (vendor: Omit<Vendor, 'id'>, staffId: string) => Vendor;
  receivePurchase: (input: ReceiveInput, staffId: string) => Purchase;
  /** Brings the system to the counted pairs. Owner or manager. */
  saveCount: (input: CountInput, staffId: string) => StockCount;
  /** Puts typing mistakes in a saved lot right. Owner only: it can lower a floor price. */
  correctLot: (lotNo: number, edits: LotEdit[], reason: string, staffId: string) => { tagsChanged: boolean };
}

function freshData() {
  return {
    settings: DEMO_SETTINGS,
    staff: DEMO_STAFF,
    ...buildDemoData(),
    stockCounts: [] as StockCount[],
    lotCorrections: [] as LotCorrection[],
    bills: [] as Bill[],
    shifts: [] as Shift[],
    cashMovements: [] as CashMovement[],
    audit: [] as AuditEvent[],
    billSeq: {} as Record<string, number>,
  };
}

function auditEvent(kind: AuditKind, text: string, staffId?: string, amount?: Paise): AuditEvent {
  const e: AuditEvent = { id: uid(), at: nowIso(), kind, text };
  if (staffId) e.staffId = staffId;
  if (amount !== undefined) e.amount = amount;
  return e;
}

const canEditStock = (staff: readonly Staff[], staffId: string): boolean => {
  const role = staff.find((s) => s.id === staffId)?.role;
  return role === 'owner' || role === 'manager';
};

export const useData = create<DataState>()(
  persist(
    (set, get) => {
      /** Browser storage is small and photos fill it: undo the change if it could not be saved. */
      const commit = (patch: Partial<DataState>) => {
        const before = get();
        try {
          set(patch);
        } catch {
          set(before);
          throw new Error('This browser is out of storage space, so nothing was saved. Remove some photos and try again.');
        }
      };
      const requireStockRole = (staffId: string) => {
        if (!canEditStock(get().staff, staffId)) throw new Error('Only the owner or a manager can change stock');
      };
      return {
      ...freshData(),

      saveDesign: (design, staffId) => {
        requireStockRole(staffId);
        const s = get();
        const no = design.designNo.trim().toUpperCase();
        if (s.designs.some((d) => d.id !== design.id && d.designNo.toUpperCase() === no)) {
          throw new Error(`Design number ${no} is already used`);
        }
        const exists = s.designs.some((d) => d.id === design.id);
        commit({
          designs: exists ? s.designs.map((d) => (d.id === design.id ? design : d)) : [design, ...s.designs],
          audit: [auditEvent('design_saved', `Design ${no} ${exists ? 'changed' : 'added'}`, staffId), ...s.audit],
        });
      },

      addVendor: (vendor, staffId) => {
        requireStockRole(staffId);
        const s = get();
        const name = vendor.name.trim();
        if (!name) throw new Error('Enter the name');
        if (s.vendors.some((v) => v.name.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already in the list`);
        const saved: Vendor = { ...vendor, name, id: uid() };
        commit({
          vendors: [...s.vendors, saved],
          audit: [auditEvent('vendor_added', `${vendor.kind === 'karigar' ? 'Karigar' : 'Vendor'} ${name} added`, staffId), ...s.audit],
        });
        return saved;
      },

      receivePurchase: (input, staffId) => {
        requireStockRole(staffId);
        const s = get();
        const plan = planPurchase(input, s, staffId);
        const pairs = plan.batches.reduce((a, b) => a + b.qtyReceived, 0);
        const value = plan.batches.reduce((a, b) => a + b.landedCost * b.qtyReceived, 0);
        commit({
          purchases: [plan.purchase, ...s.purchases],
          variants: plan.variants,
          batches: [...s.batches, ...plan.batches],
          movements: [...s.movements, ...plan.movements],
          audit: [auditEvent('stock_received', `Lot ${plan.purchase.lotNo}: ${pairs} pairs received`, staffId, value), ...s.audit],
        });
        return plan.purchase;
      },

      saveCount: (input, staffId) => {
        requireStockRole(staffId);
        const s = get();
        const plan = planCount(input, { variants: s.variants, batches: s.batches, stock: stockByBatch(s.movements) }, staffId);
        const value = plan.count.lines.reduce((a, l) => a + l.value, 0);
        const wrong = plan.count.lines.filter((l) => l.counted !== l.expected).length;
        commit({
          stockCounts: [plan.count, ...s.stockCounts],
          movements: [...s.movements, ...plan.movements],
          audit: [auditEvent('stock_counted', `${plan.count.lines.length} sizes counted, ${wrong} different`, staffId, value), ...s.audit],
        });
        return plan.count;
      },

      correctLot: (lotNo, edits, reason, staffId) => {
        const s = get();
        if (s.staff.find((x) => x.id === staffId)?.role !== 'owner') throw new Error('Only the owner can correct a saved lot');
        const plan = planLotCorrection(lotNo, edits, reason, s, staffId);
        commit({
          batches: plan.batches,
          variants: plan.variants,
          movements: [...s.movements, ...plan.movements],
          lotCorrections: [plan.correction, ...s.lotCorrections],
          audit: [auditEvent('lot_corrected', `Lot ${lotNo} corrected: ${plan.correction.reason}`, staffId), ...s.audit],
        });
        return { tagsChanged: plan.tagsChanged };
      },

      log: (kind, text, staffId, amount) =>
        set((s) => ({ audit: [auditEvent(kind, text, staffId, amount), ...s.audit].slice(0, 500) })),

      resetDemo: () => set({ ...freshData(), audit: [auditEvent('demo_reset', 'Demo data reset')] }),

      openShift: (staffId, openingFloat) => {
        if (findOpenShift(get().shifts)) throw new Error('A shift is already open on this counter');
        const shift: Shift = { id: uid(), openedBy: staffId, openedAt: nowIso(), openingFloat };
        set((s) => ({
          shifts: [shift, ...s.shifts],
          audit: [auditEvent('shift_opened', 'Shift opened', staffId, openingFloat), ...s.audit],
        }));
        return shift;
      },

      addCashMovement: (kind, amount, reason, staffId) => {
        const shift = findOpenShift(get().shifts);
        if (!shift) throw new Error('Open a shift first');
        if (!Number.isInteger(amount) || amount <= 0) throw new Error('Enter an amount');
        if (!reason.trim()) throw new Error('Give a reason');
        const move: CashMovement = { id: uid(), shiftId: shift.id, kind, amount, reason: reason.trim(), staffId, at: nowIso() };
        set((s) => ({
          cashMovements: [move, ...s.cashMovements],
          audit: [auditEvent(kind === 'in' ? 'cash_in' : 'cash_out', `Cash ${kind}: ${move.reason}`, staffId, amount), ...s.audit],
        }));
      },

      closeShift: (staffId, notes, coins) => {
        const { shifts, bills, cashMovements } = get();
        const shift = findOpenShift(shifts);
        if (!shift) throw new Error('No open shift');
        const result = computeClose(shiftFigures(shift, bills, cashMovements), notes, coins);
        const closed: Shift = {
          ...shift,
          closedBy: staffId,
          closedAt: nowIso(),
          noteCounts: notes,
          coins,
          expected: result.expected,
          counted: result.counted,
          difference: result.difference,
        };
        const text =
          result.status === 'match'
            ? 'Shift closed, cash matches'
            : `Shift closed, cash ${result.status === 'short' ? 'short' : 'excess'}`;
        set((s) => ({
          shifts: s.shifts.map((x) => (x.id === shift.id ? closed : x)),
          audit: [auditEvent('shift_closed', text, staffId, result.difference), ...s.audit],
        }));
        return result;
      },

      saveBill: (input) => {
        const s = get();
        const at = new Date();
        const fy = financialYear(at);
        const seq = (s.billSeq[fy] ?? 0) + 1;
        const bill: Bill = {
          ...input,
          id: uid(),
          billNo: formatBillNumber(s.settings.seriesPrefix, fy, seq),
          fy,
          billedAt: at.toISOString(),
          status: 'paid',
          synced: false,
        };
        const moves: StockMovement[] = bill.lines.map((l) => ({
          id: uid(),
          batchId: l.batchId,
          qty: -l.qty,
          reason: 'sale',
          refId: bill.id,
          at: bill.billedAt,
        }));
        set((st) => ({
          bills: [bill, ...st.bills],
          movements: [...st.movements, ...moves],
          billSeq: { ...st.billSeq, [fy]: seq },
          audit: [auditEvent('bill_saved', `Bill ${bill.billNo} saved`, bill.createdBy, bill.total), ...st.audit],
        }));
        return bill;
      },

      cancelBill: (billId, reason, staffId) => {
        const bill = get().bills.find((b) => b.id === billId);
        if (!bill) throw new Error('Bill not found');
        if (bill.status === 'cancelled') throw new Error('Bill is already cancelled');
        if (reason.trim().length < 3) throw new Error('Give a reason for cancelling');
        const at = nowIso();
        const moves: StockMovement[] = bill.lines.map((l) => ({
          id: uid(),
          batchId: l.batchId,
          qty: l.qty,
          reason: 'sale_return',
          refId: bill.id,
          at,
        }));
        set((s) => ({
          bills: s.bills.map((b) =>
            b.id === billId
              ? { ...b, status: 'cancelled', cancelReason: reason.trim(), cancelledBy: staffId, cancelledAt: at, synced: false }
              : b,
          ),
          movements: [...s.movements, ...moves],
          audit: [
            auditEvent('bill_cancelled', `Bill ${bill.billNo} cancelled: ${reason.trim()}`, staffId, bill.total),
            ...s.audit,
          ],
        }));
      },

      markSynced: (billIds) =>
        set((s) => ({ bills: s.bills.map((b) => (billIds.includes(b.id) ? { ...b, synced: true } : b)) })),
      };
    },
    {
      name: 'fos-data-v1',
      version: 2,
      // Version 1 had no purchases or vendors: rebuild them from the lots already in stock.
      migrate: (old, version) => {
        const state = old as DataState;
        return version < 2 ? { ...state, ...purchasesFromBatches(state.batches) } : state;
      },
    },
  ),
);

// ---------------------------------------------------------------------------------------------

interface ApprovalsState {
  requests: ApprovalRequest[];
  add: (req: ApprovalRequest) => void;
  decide: (id: string, status: Exclude<ApprovalStatus, 'pending' | 'expired'>, decided: Paise | undefined, staffId: string) => void;
  expireOld: () => void;
}

export const APPROVAL_MINUTES = 5;

export const useApprovals = create<ApprovalsState>()(
  persist(
    (set) => ({
      requests: [],
      add: (req) => set((s) => ({ requests: [req, ...s.requests].slice(0, 200) })),
      decide: (id, status, decided, staffId) =>
        set((s) => ({
          requests: s.requests.map((r) => {
            if (r.id !== id || r.status !== 'pending') return r;
            const next: ApprovalRequest = { ...r, status, decidedBy: staffId, decidedAt: nowIso() };
            if (decided !== undefined) next.decided = decided;
            return next;
          }),
        })),
      expireOld: () => {
        const now = nowIso();
        set((s) => {
          if (!s.requests.some((r) => r.status === 'pending' && r.expiresAt < now)) return s;
          return {
            requests: s.requests.map((r) => (r.status === 'pending' && r.expiresAt < now ? { ...r, status: 'expired' } : r)),
          };
        });
      },
    }),
    { name: 'fos-approvals-v1', version: 1 },
  ),
);

// ---------------------------------------------------------------------------------------------

export interface BillApprovalState {
  state: LineState;
  approval: Omit<LineApproval, 'reason'> & { reason: 'over_limit' | 'below_floor' };
}

interface CounterState {
  activeStaffId: string | null;
  lines: CartLine[];
  customerMobile: string;
  billDiscount: Paise;
  billApproval: BillApprovalState | null;
  online: boolean;
  setActiveStaff: (id: string | null) => void;
  addLine: (line: CartLine) => void;
  updateLine: (key: string, patch: Partial<CartLine>) => void;
  removeLine: (key: string) => void;
  clearCart: () => void;
  setCustomerMobile: (mobile: string) => void;
  setBillDiscount: (amount: Paise, approval: BillApprovalState | null) => void;
  setBillApproval: (approval: BillApprovalState | null) => void;
  setOnline: (online: boolean) => void;
}

export const useCounter = create<CounterState>()(
  persist(
    (set) => ({
      activeStaffId: null,
      lines: [],
      customerMobile: '',
      billDiscount: 0,
      billApproval: null,
      online: true,
      setActiveStaff: (id) => set({ activeStaffId: id }),
      addLine: (line) => set((s) => ({ lines: [...s.lines, line] })),
      updateLine: (key, patch) => set((s) => ({ lines: s.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) })),
      removeLine: (key) => set((s) => ({ lines: s.lines.filter((l) => l.key !== key) })),
      clearCart: () => set({ lines: [], customerMobile: '', billDiscount: 0, billApproval: null }),
      setCustomerMobile: (mobile) => set({ customerMobile: mobile }),
      setBillDiscount: (amount, approval) => set({ billDiscount: amount, billApproval: approval }),
      setBillApproval: (approval) => set({ billApproval: approval }),
      setOnline: (online) => set({ online }),
    }),
    { name: 'fos-counter-v1', version: 1 },
  ),
);

/** The purchase being typed, kept so that a phone call or a page change does not lose it. */
interface DraftState {
  draft: PurchaseDraft;
  setDraft: (patch: Partial<PurchaseDraft>) => void;
  clearDraft: () => void;
}

export const usePurchaseDraft = create<DraftState>()(
  persist(
    (set) => ({
      draft: emptyDraft(),
      setDraft: (patch) => set((s) => ({ draft: { ...s.draft, ...patch } })),
      clearDraft: () => set({ draft: emptyDraft() }),
    }),
    { name: 'fos-purchase-draft-v1', version: 1 },
  ),
);

/** The count in progress. Several people can add to it before the owner or a manager saves it. */
interface CountState {
  rows: CountRows;
  countedBy: string[];
  setRow: (variantId: string, row: CountRows[string] | null, staffId: string) => void;
  clearCount: () => void;
}

export const useStockCount = create<CountState>()(
  persist(
    (set) => ({
      rows: {},
      countedBy: [],
      setRow: (variantId, row, staffId) =>
        set((s) => {
          const rows = { ...s.rows };
          if (row) rows[variantId] = row;
          else delete rows[variantId];
          return { rows, countedBy: s.countedBy.includes(staffId) ? s.countedBy : [...s.countedBy, staffId] };
        }),
      clearCount: () => set({ rows: {}, countedBy: [] }),
    }),
    { name: 'fos-count-v1', version: 1 },
  ),
);

/** Keeps tabs in step: when another tab writes a store, this tab reloads it. */
export function listenForOtherTabs(): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === 'fos-approvals-v1') void useApprovals.persist.rehydrate();
    if (e.key === 'fos-data-v1') void useData.persist.rehydrate();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
