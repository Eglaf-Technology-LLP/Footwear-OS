import type { Voucher, VoucherLine } from '../domain/ledger';
import type { Batch, Bill, CashMovement, Payment, Purchase, SalesReturn, Shift, StockCount } from './types';

export interface BooksData {
  bills: readonly Bill[];
  salesReturns: readonly SalesReturn[];
  purchases: readonly Purchase[];
  batches: readonly Batch[];
  stockCounts: readonly StockCount[];
  shifts: readonly Shift[];
  cashMovements: readonly CashMovement[];
  vouchers: readonly Voucher[];
  /** Live, for a period: the entries as the server's own books have them. Then nothing is worked out here. */
  books?: readonly Voucher[];
}

const clean = (lines: VoucherLine[]) => lines.filter((l) => l.amount !== 0);

function paymentLine(p: Payment, customerId: string | undefined): VoucherLine {
  switch (p.mode) {
    case 'cash':
      return { account: 'cash', amount: p.amount };
    case 'upi':
    case 'card':
      return { account: 'bank', amount: p.amount };
    case 'credit':
      return { account: 'debtors', amount: p.amount, ...(customerId ? { partyId: customerId } : {}) };
    case 'credit_note':
      return { account: 'credit_notes', amount: p.amount };
    case 'advance':
      return { account: 'customer_advance', amount: p.amount, ...(customerId ? { partyId: customerId } : {}) };
    case 'loyalty':
      return { account: 'loyalty', amount: p.amount };
  }
}

/** Every business event as a balanced voucher, oldest first. A cancelled bill leaves no entry. */
export function allVouchers(d: BooksData): Voucher[] {
  if (d.books) return [...d.books];
  const out: Voucher[] = [...d.vouchers];

  for (const b of d.bills) {
    if (b.status === 'cancelled') continue;
    const cost = b.lines.reduce((a, l) => a + l.landedCost * l.qty, 0);
    out.push({
      id: `v-${b.id}`, at: b.billedAt, kind: 'sale', text: `Bill ${b.billNo}`, refId: b.id, staffId: b.createdBy,
      lines: clean([
        ...b.payments.map((p) => paymentLine(p, b.customerId)),
        { account: 'sales', amount: -b.taxable },
        { account: 'gst_output', amount: -b.tax },
        { account: 'round_off', amount: -b.roundOff },
        { account: 'cogs', amount: cost },
        { account: 'stock', amount: -cost },
      ]),
    });
  }

  for (const r of d.salesReturns) {
    const cost = r.lines.reduce((a, l) => a + l.landedCost * l.qty, 0);
    const settle: VoucherLine =
      r.settle === 'cash' ? { account: 'cash', amount: -r.total }
      : r.settle === 'upi' ? { account: 'bank', amount: -r.total }
      : r.settle === 'credit' ? { account: 'debtors', amount: -r.total, ...(r.customerId ? { partyId: r.customerId } : {}) }
      : { account: 'credit_notes', amount: -r.total };
    out.push({
      id: `v-${r.id}`, at: r.at, kind: 'return', text: `Return ${r.returnNo} on bill ${r.billNo}`, refId: r.id, staffId: r.createdBy,
      lines: clean([
        { account: 'sales', amount: r.taxable },
        { account: 'gst_output', amount: r.tax },
        { account: 'round_off', amount: r.total - r.taxable - r.tax },
        settle,
        // Damaged pairs do not go back on the shelf, so their cost is a loss.
        ...r.lines.map((l): VoucherLine => ({ account: l.damaged ? 'stock_loss' : 'stock', amount: l.landedCost * l.qty })),
        { account: 'cogs', amount: -cost },
      ]),
    });
  }

  const lotValue = new Map<number, number>();
  for (const b of d.batches) lotValue.set(b.lotNo, (lotValue.get(b.lotNo) ?? 0) + b.landedCost * b.qtyReceived);
  for (const p of d.purchases) {
    const value = lotValue.get(p.lotNo) ?? 0;
    const charges = Math.min(value, p.freight + p.packing + p.otherCharges);
    const gst = p.gst ?? 0;
    // Old stock and lots entered before the books started are the owner's own capital.
    const own = p.kind === 'opening' || p.settled || !p.vendorId;
    out.push({
      id: `v-${p.id}`, at: p.createdAt, kind: 'purchase', text: `Lot ${p.lotNo}${p.vendorBillNo ? `, bill ${p.vendorBillNo}` : ''}`, refId: p.id,
      lines: clean([
        { account: 'stock', amount: value },
        { account: 'gst_input', amount: gst },
        ...(own
          ? [{ account: 'capital', amount: -value - gst } as VoucherLine]
          : [
              { account: 'creditors', amount: -(value - charges) - gst, partyId: p.vendorId! } as VoucherLine,
              { account: 'charges_payable', amount: -charges } as VoucherLine,
            ]),
      ]),
    });
  }

  for (const c of d.stockCounts) {
    const value = c.lines.reduce((a, l) => a + l.value, 0);
    if (value === 0) continue;
    out.push({
      id: `v-${c.id}`, at: c.at, kind: 'stock', text: 'Stock count', refId: c.id, staffId: c.approvedBy,
      lines: [{ account: 'stock', amount: value }, { account: 'stock_loss', amount: -value }],
    });
  }

  for (const s of d.shifts) {
    if (!s.closedAt || !s.difference) continue;
    out.push({
      id: `v-${s.id}`, at: s.closedAt, kind: 'shift', text: 'Cash difference at shift close', refId: s.id,
      lines: [{ account: 'cash', amount: s.difference }, { account: 'cash_difference', amount: -s.difference }],
    });
  }

  for (const c of d.cashMovements) {
    if (c.voucherId) continue; // already in the books as a receipt, payment or expense
    const amount = c.kind === 'in' ? c.amount : -c.amount;
    out.push({
      id: `v-${c.id}`, at: c.at, kind: 'journal', text: `Counter cash ${c.kind}: ${c.reason}`, refId: c.id, staffId: c.staffId,
      lines: [{ account: 'cash', amount }, { account: 'counter_cash', amount: -amount }],
    });
  }

  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
