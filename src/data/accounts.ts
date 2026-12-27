import { ACCOUNTS, type AccountId, type Voucher, type VoucherLine } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { expectedCash } from '../domain/shift';
import { dayOf, type Period } from './period';
import { localDay } from './purchase';
import { findOpenShift, shiftFigures } from './selectors';
import { useData, type DataState } from './store';
import type { CashMovement } from './types';

/*
 * Accounts: entries the owner makes, and the statements read from the vouchers. Nothing here is a
 * stored total; every figure is added up from allVouchers() each time.
 */

export type EntryKind = 'rent' | 'electricity' | 'transport' | 'other_expense' | 'drawings' | 'capital' | 'deposit' | 'withdraw' | 'gst_payment' | 'other_income';
/** drawer = cash through the counter; outside = cash that never touched it; bank = UPI or bank. */
export type EntryMode = 'drawer' | 'outside' | 'bank';

export const ENTRY_KINDS: Record<EntryKind, { label: string; account: AccountId; direction: 'in' | 'out'; expense?: true; cashOnly?: true }> = {
  rent: { label: 'Rent', account: 'rent', direction: 'out', expense: true },
  electricity: { label: 'Electricity', account: 'electricity', direction: 'out', expense: true },
  transport: { label: 'Transport', account: 'transport', direction: 'out', expense: true },
  other_expense: { label: 'Other expense', account: 'other_expense', direction: 'out', expense: true },
  drawings: { label: 'Owner took money', account: 'capital', direction: 'out' },
  capital: { label: 'Owner put money in', account: 'capital', direction: 'in' },
  deposit: { label: 'Cash deposited in bank', account: 'bank', direction: 'out', cashOnly: true },
  withdraw: { label: 'Cash taken from bank', account: 'bank', direction: 'in', cashOnly: true },
  gst_payment: { label: 'GST paid to government', account: 'gst_output', direction: 'out' },
  other_income: { label: 'Other income', account: 'other_income', direction: 'in' },
};

export interface EntryInput {
  kind: EntryKind;
  mode: EntryMode;
  amount: Paise | null;
  note: string;
  /** YYYY-MM-DD, only for an older day than today. */
  day?: string;
}

const REVERSED = 'rev:';
const SORTED = 'sort:';

function requireOwner(d: DataState, staffId: string): void {
  if (d.staff.find((s) => s.id === staffId)?.role !== 'owner') throw new Error('Only the owner can change the accounts');
}

/** What should be in the counter drawer now, or null when no shift is open. */
export function drawerCash(d: Pick<DataState, 'shifts' | 'bills' | 'cashMovements' | 'salesReturns'>): Paise | null {
  const shift = findOpenShift(d.shifts);
  return shift ? expectedCash(shiftFigures(shift, d.bills, d.cashMovements, d.salesReturns)) : null;
}

function requireDrawerCash(d: DataState, amount: Paise): void {
  const cash = drawerCash(d);
  if (cash === null) throw new Error('Open the shift first: this cash goes through the counter drawer');
  if (amount > cash) throw new Error(`The drawer should have only ${formatINR(cash)}`);
}

export function saveEntry(input: EntryInput, staffId: string): Voucher {
  const d = useData.getState();
  requireOwner(d, staffId);
  const kind = ENTRY_KINDS[input.kind];
  if (!input.amount || input.amount <= 0) throw new Error('Enter the amount');
  const note = input.note.trim();
  if ((input.kind === 'other_expense' || input.kind === 'other_income') && note.length < 3) throw new Error('Write what it was for');
  if (kind.cashOnly && input.mode === 'bank') throw new Error('Choose which cash went to or came from the bank');
  if (input.day && input.day > localDay()) throw new Error('The date is in the future');
  const at = input.day && input.day !== localDay() ? new Date(`${input.day}T12:00:00`).toISOString() : undefined;
  if (at && input.mode === 'drawer') throw new Error('Cash of the counter drawer moves today. For an older day choose another way of paying.');
  if (input.mode === 'drawer' && kind.direction === 'out') requireDrawerCash(d, input.amount);
  return d.recordMoney({
    direction: kind.direction,
    mode: input.mode === 'bank' ? 'upi' : 'cash',
    amount: input.amount,
    account: kind.account,
    text: note ? `${kind.label}: ${note}` : kind.label,
    staffId,
    ...(input.mode === 'outside' ? { outsideDrawer: true } : {}),
    ...(at ? { at } : {}),
  });
}

export type ReversalState = 'open' | 'reversed' | 'is_reversal' | 'not_here';

/** Only stored entries can be reversed here; a bill, lot or count is put right on its own page. */
export function reversalState(v: Voucher, stored: readonly Voucher[]): ReversalState {
  if (!stored.some((x) => x.id === v.id)) return 'not_here';
  if (v.refId?.startsWith(REVERSED)) return 'is_reversal';
  return stored.some((x) => x.refId === REVERSED + v.id) ? 'reversed' : 'open';
}

export function movedDrawerCash(v: Voucher, moves: readonly CashMovement[]): boolean {
  return moves.some((m) => m.voucherId === v.id);
}

/** Cancels a wrong entry with its opposite. The first entry stays in the books. */
export function reverseEntry(voucherId: string, reason: string, staffId: string): Voucher {
  const d = useData.getState();
  requireOwner(d, staffId);
  const v = d.vouchers.find((x) => x.id === voucherId);
  if (!v) throw new Error('This entry is corrected on its own page, not here');
  const state = reversalState(v, d.vouchers);
  if (state === 'reversed') throw new Error('This entry is already reversed');
  if (state === 'is_reversal') throw new Error('This is a reversal. Make the entry again instead.');
  // The Staff page remembers which month is paid, so only it can undo a salary or an advance.
  if (v.refId && v.lines.some((l) => l.account === 'salary' || l.account === 'staff_advance')) throw new Error('Undo a salary or a staff advance on the Staff page');
  // Transfers, material, commission and order advances are also kept by their own page, which would not see a change made here.
  if (v.refId && (v.kind === 'stock' || v.lines.some((l) => ['stock', 'karigar_advance', 'customer_advance', 'commission'].includes(l.account)))) {
    throw new Error('Correct this on the page it came from, not here');
  }
  const why = reason.trim();
  if (why.length < 3) throw new Error('Give a reason');
  const text = `Reversed "${v.text}": ${why}`;
  const refId = REVERSED + v.id;

  if (movedDrawerCash(v, d.cashMovements)) {
    const cash = v.lines.find((l) => l.account === 'cash');
    const other = v.lines.find((l) => l !== cash);
    if (!cash || !other || v.lines.length !== 2) throw new Error('This entry has several parts. Ask for help before changing it.');
    const amount = Math.abs(cash.amount);
    const direction = cash.amount > 0 ? 'out' : 'in';
    if (direction === 'out') requireDrawerCash(d, amount);
    return d.recordMoney({
      direction, mode: 'cash', amount, account: other.account, text, staffId, refId,
      ...(other.partyId ? { partyId: other.partyId } : {}),
    });
  }
  const saved = d.postVoucher({ kind: 'journal', text, staffId, refId, lines: v.lines.map((l) => ({ ...l, amount: -l.amount })) });
  d.log('money', text, staffId);
  return saved;
}

/** Counter cash in and out (tea, owner pickup) that nobody has put under a heading yet. */
export function unsortedCash(d: Pick<DataState, 'cashMovements' | 'vouchers'>): CashMovement[] {
  return d.cashMovements.filter((m) => !m.voucherId && !d.vouchers.some((v) => v.refId === SORTED + m.id && reversalState(v, d.vouchers) === 'open'));
}

export function sortCash(movementId: string, account: AccountId, staffId: string): Voucher {
  const d = useData.getState();
  requireOwner(d, staffId);
  const m = unsortedCash(d).find((x) => x.id === movementId);
  if (!m) throw new Error('This cash is already sorted');
  const amount = m.kind === 'out' ? m.amount : -m.amount;
  const text = `${ACCOUNTS[account].name}: ${m.reason}`;
  const saved = d.postVoucher({
    kind: 'journal', text, staffId, refId: SORTED + m.id,
    lines: [{ account, amount }, { account: 'counter_cash', amount: -amount }],
  });
  d.log('money', `Counter cash sorted. ${text}`, staffId);
  return saved;
}

// --------------------------------------------------------------------------- statements

export interface LedgerRow {
  voucher: Voucher;
  /** The accounts on the other side. */
  against: string;
  amount: Paise;
  balance: Paise;
}

export interface LedgerView {
  opening: Paise;
  rows: LedgerRow[];
  debit: Paise;
  credit: Paise;
  closing: Paise;
}

/** One account or one party, with the balance after every entry. */
export function ledgerView(vouchers: readonly Voucher[], p: Period, pick: (l: VoucherLine) => boolean): LedgerView {
  let opening = 0;
  let balance = 0;
  let debit = 0;
  let credit = 0;
  const rows: LedgerRow[] = [];
  for (const v of vouchers) {
    const day = dayOf(v.at);
    if (day > p.to) continue;
    const mine = v.lines.filter(pick);
    if (mine.length === 0) continue;
    const amount = mine.reduce((a, l) => a + l.amount, 0);
    balance += amount;
    if (day < p.from) {
      opening += amount;
      continue;
    }
    if (amount > 0) debit += amount;
    else credit -= amount;
    const against = [...new Set(v.lines.filter((l) => !pick(l)).map((l) => ACCOUNTS[l.account].name))].join(', ');
    rows.push({ voucher: v, against, amount, balance });
  }
  return { opening, rows, debit, credit, closing: balance };
}

export interface TrialRow {
  account: AccountId;
  opening: Paise;
  debit: Paise;
  credit: Paise;
  closing: Paise;
}

export function trialBalance(vouchers: readonly Voucher[], p: Period): TrialRow[] {
  const rows = new Map<AccountId, TrialRow>();
  for (const v of vouchers) {
    const day = dayOf(v.at);
    if (day > p.to) continue;
    for (const l of v.lines) {
      const row = rows.get(l.account) ?? { account: l.account, opening: 0, debit: 0, credit: 0, closing: 0 };
      if (day < p.from) row.opening += l.amount;
      else if (l.amount > 0) row.debit += l.amount;
      else row.credit -= l.amount;
      row.closing += l.amount;
      rows.set(l.account, row);
    }
  }
  return (Object.keys(ACCOUNTS) as AccountId[]).flatMap((a) => rows.get(a) ?? []);
}

export interface AmountRow {
  account: AccountId;
  amount: Paise;
}

export interface ProfitAndLoss {
  income: AmountRow[];
  costOfPairs: Paise;
  grossProfit: Paise;
  expenses: AmountRow[];
  netProfit: Paise;
}

/** Sales are without GST and less returns. */
export function profitAndLoss(vouchers: readonly Voucher[], p: Period): ProfitAndLoss {
  const moved = trialBalance(vouchers, p)
    .map((r) => ({ account: r.account, amount: r.debit - r.credit }))
    .filter((r) => r.amount !== 0);
  const income = moved.filter((r) => ACCOUNTS[r.account].type === 'income').map((r) => ({ ...r, amount: -r.amount }));
  const costOfPairs = moved.find((r) => r.account === 'cogs')?.amount ?? 0;
  const expenses = moved.filter((r) => ACCOUNTS[r.account].type === 'expense' && r.account !== 'cogs');
  const grossProfit = income.reduce((a, r) => a + r.amount, 0) - costOfPairs;
  return { income, costOfPairs, grossProfit, expenses, netProfit: grossProfit - expenses.reduce((a, r) => a + r.amount, 0) };
}

export interface BalanceSheet {
  assets: AmountRow[];
  liabilities: AmountRow[];
  /** Profit made before the period and in it. Both belong to the owner. */
  earlierProfit: Paise;
  periodProfit: Paise;
  totalAssets: Paise;
  totalLiabilities: Paise;
}

/** As on the last day of the period. */
export function balanceSheet(vouchers: readonly Voucher[], p: Period): BalanceSheet {
  const trial = trialBalance(vouchers, p);
  const of = (type: 'asset' | 'liability') => trial.filter((r) => ACCOUNTS[r.account].type === type && r.closing !== 0);
  const assets = of('asset').map((r) => ({ account: r.account, amount: r.closing }));
  const liabilities = of('liability').map((r) => ({ account: r.account, amount: -r.closing }));
  const result = trial.filter((r) => ['income', 'expense'].includes(ACCOUNTS[r.account].type));
  const earlierProfit = result.reduce((a, r) => a - r.opening, 0);
  const periodProfit = result.reduce((a, r) => a - r.debit + r.credit, 0);
  return {
    assets,
    liabilities,
    earlierProfit,
    periodProfit,
    totalAssets: assets.reduce((a, r) => a + r.amount, 0),
    totalLiabilities: liabilities.reduce((a, r) => a + r.amount, 0) + earlierProfit + periodProfit,
  };
}
