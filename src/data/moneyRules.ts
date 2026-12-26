import { ACCOUNTS, type AccountId, type Voucher } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { allVouchers } from './books';
import { findOpenShift, shiftFigures } from './selectors';
import { useData } from './store';

/** Rules shared by the karigar, order and vendor payment pages whenever money or stock changes. */

/** home = cash that never passed through the counter drawer. */
export type PayHow = 'cash' | 'home' | 'upi' | 'bank' | 'card';
export interface Pay {
  how: PayHow;
  reference?: string;
}

export const PAY_LABEL: Record<PayHow, string> = {
  cash: 'Cash from the counter drawer',
  home: 'Cash kept outside the counter',
  upi: 'UPI',
  bank: 'Bank transfer or cheque',
  card: 'Card',
};

export function requireSenior(staffId: string, what: string): void {
  const role = useData.getState().staff.find((s) => s.id === staffId)?.role;
  if (role !== 'owner' && role !== 'manager') throw new Error(`Only the owner or a manager can ${what}`);
}

export function requireStaff(staffId: string): void {
  if (!useData.getState().staff.some((s) => s.id === staffId && !s.inactive)) throw new Error('Enter your PIN first');
}

/** What should be in the counter drawer now, or null when no shift is open. */
export function drawerCash(): Paise | null {
  const s = useData.getState();
  const shift = findOpenShift(s.shifts);
  if (!shift) return null;
  const f = shiftFigures(shift, s.bills, s.cashMovements, s.salesReturns);
  return f.openingFloat + f.cashSales - (f.cashRefunds ?? 0) + f.cashIn - f.cashOut;
}

/** Every refusal recordMoney could give, checked before anything is written. */
export function checkPay(pay: Pay, direction: 'in' | 'out', amount: Paise): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Enter an amount');
  if (pay.how === 'bank' && !pay.reference?.trim()) throw new Error('Enter the bank reference or cheque number');
  if (pay.how !== 'cash') return;
  const inDrawer = drawerCash();
  if (inDrawer === null) throw new Error('Open the shift first: this cash goes through the counter drawer');
  if (direction === 'out' && amount > inDrawer) throw new Error(`The counter drawer has only ${formatINR(inDrawer)}`);
}

/** The money part of a recordMoney call. Card and UPI both land in the bank, and so does a transfer. */
export function payFields(pay: Pay): { mode: 'cash' | 'upi' | 'card'; outsideDrawer?: boolean } {
  if (pay.how === 'cash') return { mode: 'cash' };
  if (pay.how === 'home') return { mode: 'cash', outsideDrawer: true };
  return { mode: pay.how === 'card' ? 'card' : 'upi' };
}

export function payText(pay: Pay): string {
  const how = { cash: 'cash', home: 'cash outside the counter', upi: 'UPI', bank: 'bank', card: 'card' }[pay.how];
  const ref = pay.reference?.trim();
  return ref ? `${how}, ref ${ref}` : how;
}

/** One party in one account: positive when they owe us, negative when we owe them. */
export function sideBalance(vouchers: readonly Voucher[], account: AccountId, partyId?: string): Paise {
  let sum = 0;
  for (const v of vouchers) for (const l of v.lines) if (l.account === account && l.partyId === partyId) sum += l.amount;
  return sum;
}

export function books(): Voucher[] {
  return allVouchers(useData.getState());
}

/** Browser storage is small: if a module's data does not fit, put it back as it was and say so. */
export function commitModule<T>(store: { getState: () => T; setState: (patch: Partial<T>) => void }, patch: Partial<T>): void {
  const before = store.getState();
  try {
    store.setState(patch);
  } catch {
    try {
      store.setState(before);
    } catch {
      /* the old data is still in storage */
    }
    throw new Error('This browser is out of storage space, so nothing was saved. Remove some photos and try again.');
  }
}

export interface StatementRow {
  id: string;
  at: string;
  text: string;
  /** Positive: they owe us more (we paid, or pairs went back). Negative: we owe them more. */
  amount: Paise;
  balance: Paise;
}

/**
 * All entries of one party with a running balance, oldest first. `joined` holds vouchers that only
 * correct the entry they refer to (our own material in a karigar's lot): shown as one row with it.
 */
export function partyStatement(vouchers: readonly Voucher[], partyId: string, joined: ReadonlySet<string> = new Set()): StatementRow[] {
  const net = (v: Voucher) => v.lines.reduce((a, l) => a + (l.partyId === partyId ? l.amount : 0), 0);
  const extra = new Map<string, Paise>();
  for (const v of vouchers) if (joined.has(v.id) && v.refId) extra.set(v.refId, (extra.get(v.refId) ?? 0) + net(v));
  const rows: StatementRow[] = [];
  let balance = 0;
  for (const v of vouchers) {
    if (joined.has(v.id) || !v.lines.some((l) => l.partyId === partyId)) continue;
    const amount = net(v) + (v.kind === 'purchase' && v.refId ? (extra.get(v.refId) ?? 0) : 0);
    balance += amount;
    rows.push({ id: v.id, at: v.at, text: v.text, amount, balance });
  }
  return rows;
}

export const accountName = (id: AccountId): string => ACCOUNTS[id].name;
