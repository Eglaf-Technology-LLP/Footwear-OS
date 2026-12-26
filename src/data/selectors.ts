import type { ShiftFigures } from '../domain/shift';
import type { StaffPolicy } from '../domain/pricing';
import type { Bill, CartLine, CashMovement, PaymentMode, SalesReturn, Shift, Staff, StockMovement, Variant } from './types';

export const MAIN_LOCATION = 'loc-main';

/** Stock of one place, or of the whole business when no place is given. */
export function stockByBatch(movements: readonly StockMovement[], locationId?: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const m of movements) {
    if (locationId && (m.locationId ?? MAIN_LOCATION) !== locationId) continue;
    map.set(m.batchId, (map.get(m.batchId) ?? 0) + m.qty);
  }
  return map;
}

/** Pairs of each batch already in the cart, so the same pair is not sold twice. */
export function cartQtyByBatch(lines: readonly CartLine[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const l of lines) map.set(l.batchId, (map.get(l.batchId) ?? 0) + l.qty);
  return map;
}

export function findOpenShift(shifts: readonly Shift[]): Shift | undefined {
  return shifts.find((s) => !s.closedAt);
}

export function shiftFigures(
  shift: Shift,
  bills: readonly Bill[],
  cash: readonly CashMovement[],
  returns: readonly SalesReturn[] = [],
): ShiftFigures {
  const shiftBills = bills.filter((b) => b.shiftId === shift.id && b.status !== 'cancelled');
  const cashSales = shiftBills.reduce(
    (sum, b) => sum + b.payments.filter((p) => p.mode === 'cash').reduce((a, p) => a + p.amount, 0),
    0,
  );
  const moves = cash.filter((c) => c.shiftId === shift.id);
  return {
    openingFloat: shift.openingFloat,
    cashSales,
    cashRefunds: returns.filter((r) => r.shiftId === shift.id && r.settle === 'cash').reduce((a, r) => a + r.total, 0),
    cashIn: moves.filter((c) => c.kind === 'in').reduce((a, c) => a + c.amount, 0),
    cashOut: moves.filter((c) => c.kind === 'out').reduce((a, c) => a + c.amount, 0),
  };
}

export function paymentTotals(bills: readonly Bill[]): Record<PaymentMode, number> {
  const totals: Record<PaymentMode, number> = { cash: 0, upi: 0, card: 0, credit: 0, credit_note: 0, advance: 0, loyalty: 0 };
  for (const b of bills) {
    if (b.status === 'cancelled') continue;
    for (const p of b.payments) totals[p.mode] += p.amount;
  }
  return totals;
}

export function policyOf(staff: Staff): StaffPolicy {
  return { role: staff.role, maxDiscountPercent: staff.maxDiscountPercent };
}

export interface StaffSales {
  staffId: string;
  bills: number;
  pairs: number;
  sales: number;
  discount: number;
  listValue: number;
  approvals: number;
}

/** Sales, pairs and discount per salesperson, from bill lines (who actually helped). */
export function salesByStaff(bills: readonly Bill[]): Map<string, StaffSales> {
  const map = new Map<string, StaffSales>();
  for (const bill of bills) {
    if (bill.status === 'cancelled') continue;
    const seen = new Set<string>();
    for (const l of bill.lines) {
      const row =
        map.get(l.salespersonId) ??
        { staffId: l.salespersonId, bills: 0, pairs: 0, sales: 0, discount: 0, listValue: 0, approvals: 0 };
      if (!seen.has(l.salespersonId)) {
        row.bills += 1;
        seen.add(l.salespersonId);
      }
      row.pairs += l.qty;
      row.sales += l.gross;
      row.listValue += l.listPrice * l.qty;
      row.discount += Math.max(0, l.listPrice - l.unitPrice) * l.qty + l.billDiscountShare;
      if (l.approvalId) row.approvals += 1;
      map.set(l.salespersonId, row);
    }
  }
  return map;
}

/** Leaves out one order (its own bill may take its pairs), or the pairs made for one person. */
export interface KeptOptions {
  exceptOrder?: string;
  shelfOnly?: boolean;
}
let keptSource: (locationId: string, options: KeptOptions) => Map<string, number> = () => new Map();

/** The wedding order store says here which pairs are promised, so that selling pages need not know it. */
export function setKeptSource(source: typeof keptSource): void {
  keptSource = source;
}

/** Pairs kept for wedding orders at one place, by lot. */
export const keptByBatch = (locationId: string, options: KeptOptions = {}): Map<string, number> => keptSource(locationId, options);

/** A pair made for one person's order has its own colour name, for example "Maroon (order 12-1)". */
export const isMadeToOrder = (v: Pick<Variant, 'colour'>): boolean => /\(order \d+-\d+\)$/.test(v.colour);
