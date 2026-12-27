import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Paise } from '../domain/money';
import { closeShift as computeClose, type NoteCounts, type ShiftCloseResult } from '../domain/shift';
import { financialYear, formatBillNumber } from '../domain/billNumber';
import { assertBalanced, partyBalance, type AccountId, type Voucher } from '../domain/ledger';
import { CREDIT_NOTE_DAYS, refundTotal, returnAmount, withinReturnDays } from '../domain/returns';
import { POINT_VALUE, loyaltyPoints } from '../domain/loyalty';
import { allVouchers } from './books';
import { DEMO_LOCATIONS, DEMO_PARTIES, DEMO_SETTINGS, DEMO_STAFF, buildDemoData } from './demo';
import { planCount, type CountInput, type CountRows } from './count';
import { planLotCorrection, type LotEdit } from './lotCorrection';
import { LIVE, storageName } from './mode';
import { isClosed, needOpen } from './monthLock';
import { MAIN_LOCATION, findOpenShift, keptByBatch, shiftFigures, stockByBatch } from './selectors';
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
  CreditNote,
  Design,
  LineApproval,
  LineState,
  Location,
  LotCorrection,
  Party,
  Purchase,
  SalesReturn,
  Settings,
  Shift,
  Staff,
  StockCount,
  StockMovement,
  Variant,
} from './types';
import type { DeliveryInput } from './counterWork';
import { nowIso, uid } from '../lib/util';

/*
 * Three stores, persisted separately in localStorage so two browser tabs (the counter and the
 * "owner's phone") can run side by side without overwriting each other:
 *   useData      — catalog, stock, bills, shifts, audit. Written by the counter.
 *   useApprovals — approval requests. The counter asks; the owner's phone decides.
 *   useCounter   — the bill being made and who is at the counter.
 * That is the demo. In live mode src/live/engine.ts fills these stores from Supabase and sends what
 * is done here; the screens stay the same.
 */

export type SaveBillInput = Omit<Bill, 'id' | 'billNo' | 'fy' | 'billedAt' | 'status' | 'synced'>;

export interface MoneyInput {
  /** in = the business receives money. */
  direction: 'in' | 'out';
  mode: 'cash' | 'upi' | 'card';
  amount: Paise;
  /** The other side: debtors for a customer, creditors for a vendor, rent for rent… */
  account: AccountId;
  partyId?: string;
  text: string;
  staffId: string;
  /** Cash that did not pass through the counter drawer (the owner paid from home). */
  outsideDrawer?: boolean;
  refId?: string;
  /** For an entry of an older day. Missing: now. */
  at?: string;
}

export interface ReturnInput {
  billId: string;
  lines: { billLine: number; qty: number; damaged: boolean }[];
  reason: string;
  settle: SalesReturn['settle'];
  staffId: string;
}

export interface DataState {
  settings: Settings;
  staff: Staff[];
  designs: Design[];
  variants: Variant[];
  batches: Batch[];
  movements: StockMovement[];
  parties: Party[];
  locations: Location[];
  salesReturns: SalesReturn[];
  creditNotes: CreditNote[];
  vouchers: Voucher[];
  returnSeq: Record<string, number>;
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
  /** Adds the party, or replaces the one with the same id. */
  saveParty: (party: Omit<Party, 'id'> & { id?: string }, staffId: string) => Party;
  saveLocation: (location: Omit<Location, 'id'> & { id?: string }, staffId: string) => void;
  saveSettings: (patch: Partial<Settings>, staffId: string) => void;
  /** Clears the demo and starts the owner's real shop. Settings, tax rules and the owner's own login stay. */
  startShop: (staffId: string) => void;
  saveStaff: (staff: Omit<Staff, 'id'> & { id?: string }, staffId: string) => void;
  /** Receipt, payment or expense: into the books and, for cash, into the open shift's drawer. */
  recordMoney: (input: MoneyInput) => Voucher;
  /** A journal entry with no cash in it. Must balance. */
  postVoucher: (voucher: Omit<Voucher, 'id' | 'at'> & { id?: string; at?: string }) => Voucher;
  /** Moves pairs. Every row needs its place; use for transfers, vendor returns and similar. */
  addMovements: (rows: Omit<StockMovement, 'id' | 'at'>[], text: string, staffId: string) => void;
  saveReturn: (input: ReturnInput) => { ret: SalesReturn; note?: CreditNote };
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
    locations: DEMO_LOCATIONS,
    salesReturns: [] as SalesReturn[],
    creditNotes: [] as CreditNote[],
    vouchers: [] as Voucher[],
    returnSeq: {} as Record<string, number>,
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
      const roleOf = (staffId: string) => get().staff.find((x) => x.id === staffId)?.role;
      const requireOwner = (staffId: string, what: string) => {
        if (roleOf(staffId) !== 'owner') throw new Error(`Only the owner can ${what}`);
      };
      const here = () => get().settings.locationId;
      return {
      ...freshData(),

      saveParty: (party, staffId) => {
        const s = get();
        const name = party.name.trim();
        if (!name) throw new Error('Enter the name');
        const old = s.parties.find((p) => p.id === party.id);
        const senior = canEditStock(s.staff, staffId);
        if (!senior && (party.kind !== 'customer' || (party.creditLimit ?? 0) !== (old?.creditLimit ?? 0) || (party.priceList ?? 'retail') !== (old?.priceList ?? 'retail'))) {
          throw new Error('Only the owner or a manager can change credit, price list or business parties');
        }
        if (party.mobile && s.parties.some((p) => p.id !== party.id && p.kind === party.kind && p.mobile === party.mobile)) {
          throw new Error('This mobile number is already in the list');
        }
        if (s.parties.some((p) => p.id !== party.id && p.kind === party.kind && !p.mobile && !party.mobile && p.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`${name} is already in the list`);
        }
        const saved: Party = { ...party, name, id: party.id ?? uid(), createdAt: old?.createdAt ?? nowIso() };
        commit({
          parties: old ? s.parties.map((p) => (p.id === saved.id ? saved : p)) : [...s.parties, saved],
          audit: [auditEvent('party_saved', `${name} ${old ? 'changed' : 'added'}`, staffId), ...s.audit],
        });
        return saved;
      },

      saveLocation: (location, staffId) => {
        requireOwner(staffId, 'change stores');
        const s = get();
        if (!location.name.trim()) throw new Error('Enter the name');
        const saved: Location = { ...location, name: location.name.trim(), id: location.id ?? uid() };
        const exists = s.locations.some((l) => l.id === saved.id);
        commit({
          locations: exists ? s.locations.map((l) => (l.id === saved.id ? saved : l)) : [...s.locations, saved],
          audit: [auditEvent('settings_changed', `Store ${saved.name} saved`, staffId), ...s.audit],
        });
      },

      saveSettings: (patch, staffId) => {
        requireOwner(staffId, 'change settings');
        const s = get();
        commit({
          settings: { ...s.settings, ...patch },
          audit: [auditEvent('settings_changed', `Settings changed: ${Object.keys(patch).join(', ')}`, staffId), ...s.audit],
        });
      },

      startShop: (staffId) => {
        requireOwner(staffId, 'start the shop');
        const s = get();
        commit({
          ...freshData(),
          settings: { ...s.settings, hidePins: true, live: true },
          staff: s.staff.filter((x) => x.id === staffId),
          designs: [], variants: [], batches: [], movements: [], purchases: [], parties: [],
          locations: s.locations.filter((l) => l.id === s.settings.locationId),
          audit: [auditEvent('settings_changed', 'Demo data removed, shop started', staffId)],
        });
      },

      saveStaff: (staff, staffId) => {
        requireOwner(staffId, 'change staff');
        const s = get();
        if (!staff.name.trim()) throw new Error('Enter the name');
        if (!/^\d{4}$/.test(staff.pin)) throw new Error('The PIN must be 4 digits');
        if (s.staff.some((x) => x.id !== staff.id && x.pin === staff.pin)) throw new Error('Someone else already uses this PIN');
        if (!(staff.maxDiscountPercent >= 0 && staff.maxDiscountPercent <= 100)) throw new Error('The discount limit must be 0 to 100');
        const saved: Staff = { ...staff, name: staff.name.trim(), id: staff.id ?? uid() };
        const next = s.staff.some((x) => x.id === saved.id) ? s.staff.map((x) => (x.id === saved.id ? saved : x)) : [...s.staff, saved];
        if (!next.some((x) => x.role === 'owner' && !x.inactive)) throw new Error('At least one owner is needed');
        commit({ staff: next, audit: [auditEvent('staff_saved', `${saved.name} saved`, staffId), ...s.audit] });
      },

      recordMoney: (input) => {
        const s = get();
        if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('Enter an amount');
        if (input.direction === 'out' || input.account !== 'debtors') {
          if (!canEditStock(s.staff, input.staffId) && input.account !== 'customer_advance' && !(input.direction === 'in' && input.account === 'credit_notes')) {
            throw new Error('Only the owner or a manager can do this');
          }
        }
        const id = uid();
        const at = input.at ?? nowIso();
        needOpen(at, 'This entry');
        const sign = input.direction === 'in' ? 1 : -1;
        const voucher: Voucher = {
          id, at, staffId: input.staffId, text: input.text,
          kind: input.direction === 'in' ? 'receipt' : ['creditors', 'debtors', 'customer_advance'].includes(input.account) ? 'payment' : 'expense',
          lines: [
            { account: input.mode === 'cash' ? 'cash' : 'bank', amount: sign * input.amount },
            { account: input.account, amount: -sign * input.amount, ...(input.partyId ? { partyId: input.partyId } : {}) },
          ],
          ...(input.refId ? { refId: input.refId } : {}),
        };
        const patch: Partial<DataState> = {
          vouchers: [voucher, ...s.vouchers],
          audit: [auditEvent('money', input.text, input.staffId, sign * input.amount), ...s.audit],
        };
        if (input.mode === 'cash' && !input.outsideDrawer) {
          const shift = findOpenShift(s.shifts);
          if (!shift) throw new Error('Open the shift first: this cash goes through the counter drawer');
          patch.cashMovements = [
            { id: uid(), shiftId: shift.id, kind: input.direction, amount: input.amount, reason: input.text, staffId: input.staffId, at, voucherId: id },
            ...s.cashMovements,
          ];
        }
        commit(patch);
        return voucher;
      },

      postVoucher: (input) => {
        const s = get();
        assertBalanced(input);
        const voucher: Voucher = { ...input, id: input.id ?? uid(), at: input.at ?? nowIso() };
        needOpen(voucher.at, 'This entry');
        commit({ vouchers: [voucher, ...s.vouchers] });
        return voucher;
      },

      addMovements: (rows, text, staffId) => {
        const s = get();
        requireStockRole(staffId);
        const at = nowIso();
        const moves: StockMovement[] = rows.map((r) => {
          if (!Number.isInteger(r.qty) || r.qty === 0) throw new Error('Pairs must be whole numbers');
          return { ...r, locationId: r.locationId ?? here(), id: uid(), at };
        });
        commit({ movements: [...s.movements, ...moves], audit: [auditEvent('module', text, staffId), ...s.audit] });
      },

      saveReturn: (input) => {
        const s = get();
        const bill = s.bills.find((b) => b.id === input.billId);
        if (!bill || bill.status === 'cancelled') throw new Error('This bill cannot be returned');
        if (input.lines.length === 0) throw new Error('Choose what is coming back');
        if (input.reason.trim().length < 3) throw new Error('Give a reason for the return');
        const senior = canEditStock(s.staff, input.staffId);
        if (!senior && !withinReturnDays(bill.billedAt)) throw new Error('The return period is over. The owner or a manager can still accept it.');
        // Cash back on a made-up return is the easiest theft at a counter.
        if (!senior && (input.settle === 'cash' || input.settle === 'upi')) throw new Error('Money back needs the owner or a manager. Give a credit note instead.');
        const owedOnBill = bill.payments.filter((p) => p.mode === 'credit').reduce((a, p) => a + p.amount, 0);
        if (input.settle === 'credit' && (!bill.customerId || owedOnBill === 0)) throw new Error('This bill was not on udhaar');
        const shift = findOpenShift(s.shifts);
        if (input.settle === 'cash' && !shift) throw new Error('Open the shift first');

        const earlier = s.salesReturns.filter((r) => r.billId === bill.id);
        const at = new Date();
        const seen = new Set<number>();
        const lines = input.lines.map((l) => {
          const line = bill.lines[l.billLine];
          if (!line || seen.has(l.billLine)) throw new Error('This item is not on the bill');
          seen.add(l.billLine);
          const already = earlier.flatMap((r) => r.lines).filter((x) => x.billLine === l.billLine).reduce((a, x) => a + x.qty, 0);
          const money = returnAmount(line, already, l.qty);
          return { billLine: l.billLine, variantId: line.variantId, batchId: line.batchId, qty: l.qty, rate: line.rate, ...money, landedCost: line.landedCost, damaged: l.damaged };
        });
        const gross = lines.reduce((a, l) => a + l.gross, 0);
        const paidSoFar = earlier.reduce((a, r) => a + r.total, 0);
        const total = Math.min(refundTotal(gross), bill.total - paidSoFar);
        if (input.settle === 'credit' && total > owedOnBill) throw new Error('This is more than the udhaar on the bill. Give a credit note instead.');
        const fy = financialYear(at);
        const seq = (s.returnSeq[fy] ?? 0) + 1;
        const id = uid();
        const returnNo = formatBillNumber(`R${s.settings.seriesPrefix}`.slice(0, 5), fy, seq);
        const ret: SalesReturn = {
          id, returnNo, fy, at: at.toISOString(), billId: bill.id, billNo: bill.billNo, createdBy: input.staffId, lines,
          taxable: lines.reduce((a, l) => a + l.taxable, 0),
          tax: lines.reduce((a, l) => a + l.tax, 0),
          total, reason: input.reason.trim(), settle: input.settle, locationId: here(),
          ...(shift ? { shiftId: shift.id } : {}),
          ...(bill.customerId ? { customerId: bill.customerId } : {}),
          ...(bill.customerMobile ? { customerMobile: bill.customerMobile } : {}),
        };
        const note: CreditNote | undefined =
          input.settle === 'credit_note'
            ? {
                id: uid(), no: returnNo, returnId: id, amount: total, used: 0, issuedAt: ret.at,
                expiresAt: new Date(at.getTime() + CREDIT_NOTE_DAYS * 86_400_000).toISOString(),
                ...(bill.customerMobile ? { customerMobile: bill.customerMobile } : {}),
              }
            : undefined;
        commit({
          salesReturns: [ret, ...s.salesReturns],
          creditNotes: note ? [note, ...s.creditNotes] : s.creditNotes,
          returnSeq: { ...s.returnSeq, [fy]: seq },
          movements: [
            ...s.movements,
            ...lines.filter((l) => !l.damaged).map((l): StockMovement => ({ id: uid(), batchId: l.batchId, qty: l.qty, reason: 'sale_return', refId: id, at: ret.at, locationId: here() })),
          ],
          audit: [auditEvent('return_saved', `Return ${returnNo} on bill ${bill.billNo}: ${ret.reason}`, input.staffId, -total), ...s.audit],
        });
        return note ? { ret, note } : { ret };
      },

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
          movements: [...s.movements, ...plan.movements.map((m) => ({ ...m, locationId: here() }))],
          audit: [auditEvent('stock_received', `Lot ${plan.purchase.lotNo}: ${pairs} pairs received`, staffId, value), ...s.audit],
        });
        return plan.purchase;
      },

      saveCount: (input, staffId) => {
        requireStockRole(staffId);
        const s = get();
        const plan = planCount(input, { variants: s.variants, batches: s.batches, stock: stockByBatch(s.movements, here()) }, staffId);
        const value = plan.count.lines.reduce((a, l) => a + l.value, 0);
        const wrong = plan.count.lines.filter((l) => l.counted !== l.expected).length;
        commit({
          stockCounts: [plan.count, ...s.stockCounts],
          movements: [...s.movements, ...plan.movements.map((m) => ({ ...m, locationId: here() }))],
          audit: [auditEvent('stock_counted', `${plan.count.lines.length} sizes counted, ${wrong} different`, staffId, value), ...s.audit],
        });
        return plan.count;
      },

      correctLot: (lotNo, edits, reason, staffId) => {
        const s = get();
        if (s.staff.find((x) => x.id === staffId)?.role !== 'owner') throw new Error('Only the owner can correct a saved lot');
        const plan = planLotCorrection(
          lotNo, edits, reason,
          { ...s, movements: s.movements.filter((m) => (m.locationId ?? MAIN_LOCATION) === here()) },
          staffId,
        );
        commit({
          batches: plan.batches,
          variants: plan.variants,
          movements: [...s.movements, ...plan.movements.map((m) => ({ ...m, locationId: here() }))],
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
        const { shifts, bills, cashMovements, salesReturns } = get();
        const shift = findOpenShift(shifts);
        if (!shift) throw new Error('No open shift');
        const result = computeClose(shiftFigures(shift, bills, cashMovements, salesReturns), notes, coins);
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
        const paid = input.payments.reduce((a, p) => a + p.amount, 0);
        if (paid !== input.total || input.payments.some((p) => p.amount <= 0)) throw new Error('The payments do not add up to the bill');
        const byMode = (mode: string) => input.payments.filter((p) => p.mode === mode).reduce((a, p) => a + p.amount, 0);
        const customer = s.parties.find((p) => p.id === input.customerId);
        const onCredit = byMode('credit');
        const fromAdvance = byMode('advance');
        if ((onCredit > 0 || fromAdvance > 0) && !customer) throw new Error('Choose the customer first');
        if (customer && (onCredit > 0 || fromAdvance > 0)) {
          const books = allVouchers(s);
          const side = (account: AccountId) =>
            partyBalance(books.map((v) => ({ ...v, lines: v.lines.filter((l) => l.account === account) })), customer.id);
          const owed = side('debtors');
          if (onCredit > 0 && owed + onCredit > (customer.creditLimit ?? 0)) {
            throw new Error(`Udhaar limit crossed: ${customer.name} would owe ₹${(owed + onCredit) / 100}, limit ₹${(customer.creditLimit ?? 0) / 100}`);
          }
          if (fromAdvance > -side('customer_advance')) throw new Error(`${customer.name} has less advance than this`);
        }
        // Whatever page the bill comes from, it cannot take a pair promised to another customer.
        const place = input.locationId ?? s.settings.locationId;
        const kept = keptByBatch(place, input.orderId ? { exceptOrder: input.orderId } : {});
        if (kept.size > 0) {
          const stock = stockByBatch(s.movements, place);
          for (const id of new Set(input.lines.map((l) => l.batchId))) {
            const sold = input.lines.reduce((a, l) => a + (l.batchId === id ? l.qty : 0), 0);
            if (kept.has(id) && sold > (stock.get(id) ?? 0) - kept.get(id)!) throw new Error('A pair on this bill is kept for a wedding order');
          }
        }
        const points = byMode('loyalty');
        if (points > 0) {
          if (!customer) throw new Error('Choose the customer first');
          if (points > loyaltyPoints(s.bills, s.salesReturns, customer.id).balance * POINT_VALUE) throw new Error(`${customer.name} does not have that many points`);
        }
        let creditNotes = s.creditNotes;
        for (const p of input.payments.filter((x) => x.mode === 'credit_note')) {
          const note = creditNotes.find((n) => n.no === p.reference);
          if (!note) throw new Error('Credit note not found');
          if (note.expiresAt < at.toISOString()) throw new Error(`Credit note ${note.no} has expired`);
          if (note.amount - note.used < p.amount) throw new Error(`Credit note ${note.no} has only ₹${(note.amount - note.used) / 100} left`);
          creditNotes = creditNotes.map((n) => (n.id === note.id ? { ...n, used: n.used + p.amount } : n));
        }
        const seq = (s.billSeq[fy] ?? 0) + 1;
        const bill: Bill = {
          ...input,
          locationId: input.locationId ?? here(),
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
          locationId: bill.locationId ?? here(),
          at: bill.billedAt,
        }));
        set((st) => ({
          creditNotes,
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
        if (get().salesReturns.some((r) => r.billId === billId)) throw new Error('Pairs of this bill were already returned, so it cannot be cancelled');
        if (reason.trim().length < 3) throw new Error('Give a reason for cancelling');
        if (isClosed(bill.billedAt)) throw new Error(`Bill ${bill.billNo} is of a month that is closed. Take the pairs back as a return instead.`);
        const at = nowIso();
        const moves: StockMovement[] = bill.lines.map((l) => ({
          id: uid(),
          batchId: l.batchId,
          qty: l.qty,
          reason: 'sale_return',
          refId: bill.id,
          locationId: bill.locationId ?? MAIN_LOCATION,
          at,
        }));
        set((s) => ({
          bills: s.bills.map((b) =>
            b.id === billId
              ? { ...b, status: 'cancelled', cancelReason: reason.trim(), cancelledBy: staffId, cancelledAt: at, synced: false }
              : b,
          ),
          movements: [...s.movements, ...moves],
          // A credit note used on this bill can be used again.
          creditNotes: s.creditNotes.map((n) => {
            const back = bill.payments.filter((p) => p.mode === 'credit_note' && p.reference === n.no).reduce((a, p) => a + p.amount, 0);
            return back ? { ...n, used: Math.max(0, n.used - back) } : n;
          }),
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
      name: storageName('fos-data-v1'),
      version: 3,
      // Live, the server has the data and src/live keeps its own copy, so nothing is written here.
      ...(LIVE ? { storage: createJSONStorage<DataState>(() => ({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined })) } : {}),
      // Version 1 had no purchases or vendors: rebuild them from the lots already in stock.
      migrate: (old, version) => {
        const state = old as DataState;
        const base = version < 2 ? { ...state, ...purchasesFromBatches(state.batches) } : state;
        if (version >= 3) return base;
        // Version 2 kept vendors apart from other parties and had one store only.
        const vendors = (old as { vendors?: Party[] }).vendors;
        const parties = [...(version < 2 ? base.parties : (vendors ?? [])), ...DEMO_PARTIES];
        return {
          ...base,
          parties,
          // Nothing was recorded about paying for earlier lots, so the books do not claim it is owed.
          purchases: base.purchases.map((p) => ({ ...p, settled: true })),
          settings: { ...DEMO_SETTINGS, ...base.settings },
        };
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
    { name: storageName('fos-approvals-v1'), version: 1 },
  ),
);

// ---------------------------------------------------------------------------------------------

export interface BillApprovalState {
  state: LineState;
  approval: Omit<LineApproval, 'reason'> & { reason: 'over_limit' | 'below_floor' };
}

/** A bill put aside while the customer decides. Its pairs stay on sale until the bill is saved. */
export interface HeldBill {
  id: string;
  at: string;
  staffId: string;
  lines: CartLine[];
  customerMobile: string;
  /** Given by hand, so that two families are not mixed up. */
  name?: string;
  note?: string;
  quote?: QuoteLink | null;
  creditNoteNo?: string;
  delivery?: DeliveryInput | null;
}
export interface QuoteLink {
  id: string;
  no: string;
}

interface CounterState {
  /** When this bill was first put aside, and its name: it goes back to the same place in the row of bills. */
  tab: { at: string; name?: string } | null;
  /** The pairs of this bill go to the customer's home. */
  delivery: DeliveryInput | null;
  setDelivery: (delivery: DeliveryInput | null) => void;
  renameHeld: (id: string, name: string) => void;
  /** Printed on the bill. */
  billNote: string;
  setBillNote: (note: string) => void;
  /** The quotation this bill is made from. */
  quote: QuoteLink | null;
  setQuote: (quote: QuoteLink | null) => void;
  /** Chosen under Quotations; the counter puts its pairs in the bill. */
  quoteToBill: string | null;
  held: HeldBill[];
  holdBill: (staffId: string) => void;
  /** Brings a held bill back; the bill being made is put aside in its place. */
  resumeBill: (id: string, staffId: string) => void;
  dropHeld: (id: string) => void;
  /** Credit note chosen to pay with. */
  creditNoteNo: string;
  setCreditNoteNo: (no: string) => void;
  offerName: string;
  applyOffer: (name: string, amount: Paise, percent: number, ownerId: string) => void;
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

const NO_DISCOUNT = { billDiscount: 0, billApproval: null, offerName: '' };
const EMPTY_CART = { lines: [] as CartLine[], customerMobile: '', creditNoteNo: '', billNote: '', quote: null as QuoteLink | null, tab: null as CounterState['tab'], delivery: null as DeliveryInput | null, ...NO_DISCOUNT };

export const useCounter = create<CounterState>()(
  persist(
    (set, get) => ({
      activeStaffId: null,
      lines: [],
      customerMobile: '',
      billDiscount: 0,
      billApproval: null,
      online: true,
      held: [],
      creditNoteNo: '',
      offerName: '',
      billNote: '',
      quote: null,
      quoteToBill: null,
      tab: null,
      delivery: null,
      setDelivery: (delivery) => set({ delivery }),
      setBillNote: (note) => set({ billNote: note }),
      setQuote: (quote) => set({ quote }),
      renameHeld: (id, name) => set((s) => ({ held: s.held.map((h) => (h.id === id ? { ...h, name: name.trim() } : h)) })),
      setCreditNoteNo: (no) => set({ creditNoteNo: no }),
      applyOffer: (name, amount, percent, ownerId) =>
        set({
          offerName: name,
          billDiscount: amount,
          billApproval: { state: 'ok', approval: { reason: 'over_limit', approver: 'owner', discountPercent: percent, approvedBy: ownerId } },
        }),
      holdBill: (staffId) =>
        set((s) =>
          s.lines.length === 0
            ? s
            : {
                held: [{
                  id: uid(), at: s.tab?.at ?? nowIso(), staffId, lines: s.lines, customerMobile: s.customerMobile, note: s.billNote, quote: s.quote, creditNoteNo: s.creditNoteNo, delivery: s.delivery,
                  ...(s.tab?.name ? { name: s.tab.name } : {}),
                }, ...s.held],
                ...EMPTY_CART,
              },
        ),
      resumeBill: (id, staffId) => {
        const bill = get().held.find((h) => h.id === id);
        if (!bill) return;
        get().holdBill(staffId);
        set((s) => ({ held: s.held.filter((h) => h.id !== id), ...EMPTY_CART, lines: bill.lines, customerMobile: bill.customerMobile, billNote: bill.note ?? '', quote: bill.quote ?? null, creditNoteNo: bill.creditNoteNo ?? '', delivery: bill.delivery ?? null,
          tab: { at: bill.at, ...(bill.name ? { name: bill.name } : {}) } }));
      },
      dropHeld: (id) => set((s) => ({ held: s.held.filter((h) => h.id !== id) })),
      setActiveStaff: (id) => set({ activeStaffId: id }),
      // A bill discount was checked against these exact pairs and prices, so any change removes it.
      addLine: (line) => set((s) => ({ lines: [...s.lines, line], ...NO_DISCOUNT })),
      updateLine: (key, patch) =>
        set((s) => {
          const old = s.lines.find((l) => l.key === key);
          const repriced = old && ((patch.unitPrice !== undefined && patch.unitPrice !== old.unitPrice) || (patch.qty !== undefined && patch.qty !== old.qty));
          return { lines: s.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)), ...(repriced ? NO_DISCOUNT : {}) };
        }),
      removeLine: (key) =>
        set((s) => {
          const lines = s.lines.filter((l) => l.key !== key);
          // An empty bill is a new bill: the note and the quotation belong to the old one.
          return { lines, ...NO_DISCOUNT, ...(lines.length === 0 ? { billNote: '', quote: null, tab: null, delivery: null } : {}) };
        }),
      clearCart: () => set(EMPTY_CART),
      setCustomerMobile: (mobile) => set({ customerMobile: mobile }),
      setBillDiscount: (amount, approval) => set({ billDiscount: amount, billApproval: approval, offerName: '' }),
      setBillApproval: (approval) => set({ billApproval: approval }),
      setOnline: (online) => set({ online }),
    }),
    { name: storageName('fos-counter-v1'), version: 1 },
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
    { name: storageName('fos-purchase-draft-v1'), version: 1 },
  ),
);

/** The count in progress. Several people can add to it before the owner or a manager saves it. */
interface CountState {
  rows: CountRows;
  countedBy: string[];
  /** Where the shelf is. A count of one store must not be saved for another. */
  place?: string | undefined;
  /** Live: the id this count was sent with, until something is counted again. */
  sent?: string | undefined;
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
          const place = Object.keys(s.rows).length > 0 ? s.place : useData.getState().settings.locationId;
          return { rows, place, sent: undefined, countedBy: s.countedBy.includes(staffId) ? s.countedBy : [...s.countedBy, staffId] };
        }),
      clearCount: () => set({ rows: {}, countedBy: [], place: undefined, sent: undefined }),
    }),
    { name: storageName('fos-count-v1'), version: 1 },
  ),
);

/** Keeps tabs in step: when another tab writes a store, this tab reloads it. */
export function listenForOtherTabs(): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === storageName('fos-approvals-v1')) void useApprovals.persist.rehydrate();
    if (e.key === storageName('fos-data-v1')) void useData.persist.rehydrate();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
