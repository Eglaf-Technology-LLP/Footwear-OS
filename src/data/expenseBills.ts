import { splitTax } from '../domain/gst';
import { isGstin } from '../domain/gstin';
import { ACCOUNTS, type VoucherLine } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { nowIso, uid } from '../lib/util';
import { financialYear } from '../domain/billNumber';
import { partyState } from './gst';
import { useMonthLock, needOpen, isClosed } from './monthLock';
import { createModuleStore } from './moduleStore';
import { checkPay, commitModule, payFields, payText, type Pay } from './moneyRules';
import { localDay } from './purchase';
import { useData } from './store';
import type { Party } from './types';

/*
 * Bills for rent, power, freight and other expenses, with their GST. The rules here are the ones of
 * save_expense_bill() in migration 20261227001600; the live shop is checked there.
 */

export const EXPENSE_ACCOUNTS = ['rent', 'electricity', 'transport', 'other_expense'] as const;
export type ExpenseAccount = (typeof EXPENSE_ACCOUNTS)[number];
export const EXPENSE_VENDORS = ['vendor', 'transporter', 'broker', 'karigar'] as const;

export interface ExpenseInput {
  partyId: string;
  billNo: string;
  billDate: string;
  /** When it goes into the books, and its credit into GSTR-3B. */
  day: string;
  account: ExpenseAccount;
  note: string;
  taxable: Paise;
  /** Null: several rates on one bill, so the tax is typed. */
  rate: number | null;
  tax: Paise;
  /** The bill has IGST and not CGST with SGST. */
  interState: boolean;
  roundOff: Paise;
  claim: boolean;
  reverseCharge: boolean;
}

export interface ExpenseBill extends ExpenseInput {
  id: string;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  by: string;
}

export const useExpenses = createModuleStore<{ bills: ExpenseBill[] }>('expenses', () => ({ bills: [] }));

/** Capitals, no signs and no zeros in front of a number: INV/0012 and inv-12 are the same bill. */
export const plainNo = (no: string | null | undefined): string =>
  (no ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/(^|[^0-9])0+(?=[0-9])/g, '$1').replaceAll(' ', '');

export const taxAt = (taxable: Paise, rate: number): Paise => Math.round((taxable * rate) / 100);

/** What the vendor gets. Under reverse charge the GST goes to the government. */
export const owedOn = (x: Pick<ExpenseInput, 'taxable' | 'tax' | 'roundOff' | 'reverseCharge'>): Paise => x.taxable + x.roundOff + (x.reverseCharge ? 0 : x.tax);

export const isInterState = (vendor: Party | undefined, home: string): boolean => (partyState(vendor) ?? home) !== home;

/** Why this bill cannot be saved, or null. */
export function expenseError(x: ExpenseInput, vendor: Party | undefined, shop: { composition: boolean; stateCode: string }, today = localDay()): string | null {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!vendor) return 'Choose who the bill is from';
  if (!day.test(x.billDate) || !day.test(x.day)) return 'Enter the bill date';
  if (x.day > today) return 'The date is in the future';
  if (x.day < x.billDate) return 'The bill is dated after the day it goes into the books';
  if (x.account === 'other_expense' && x.note.trim().length < 3) return 'Write what it was for';
  if (!Number.isSafeInteger(x.taxable) || x.taxable <= 0 || !Number.isSafeInteger(x.tax) || x.tax < 0) return 'Enter the amount without GST, and the GST';
  if (!Number.isSafeInteger(x.roundOff) || Math.abs(x.roundOff) > 100) return 'The round off can be at most 1 rupee';
  if ((x.rate !== null && Math.abs(x.tax - taxAt(x.taxable, x.rate)) > 100) || x.tax > x.taxable * 0.4 + 100) return 'The GST does not fit the amount and the rate';
  if (!x.billNo.trim() && (x.claim || x.reverseCharge || x.tax > 0)) return 'Enter the bill number';
  if (x.reverseCharge && x.tax === 0) return 'Enter the GST to be paid to the government';
  if (x.claim && x.tax === 0) return 'There is no GST on this bill to claim';
  if (x.claim && shop.composition) return 'A composition shop cannot claim GST back';
  if (x.claim && !x.reverseCharge && !isGstin(vendor.gstin)) return 'GST can be claimed only on the bill of a vendor with a GSTIN';
  if (x.claim && !x.interState && isInterState(vendor, shop.stateCode)) return 'CGST and SGST of another state cannot be claimed';
  return null;
}

export function expenseLines(x: ExpenseInput): VoucherLine[] {
  const lines: VoucherLine[] = [
    { account: x.account, amount: x.taxable + (x.claim ? 0 : x.tax) },
    { account: 'gst_input', amount: x.claim ? x.tax : 0 },
    { account: 'round_off', amount: x.roundOff },
    { account: 'gst_output', amount: x.reverseCharge ? -x.tax : 0 },
    { account: 'creditors', amount: -owedOn(x), partyId: x.partyId },
  ];
  return lines.filter((l) => l.amount !== 0);
}

/** Noon, so that the day is the same in every time zone near India. Today keeps its time. */
export const atOf = (day: string): string | undefined => (day === localDay() ? undefined : new Date(`${day}T12:00:00`).toISOString());

const requireOwner = (staffId: string) => {
  if (useData.getState().staff.find((s) => s.id === staffId)?.role !== 'owner') throw new Error('Only the owner can change the accounts');
};

const reversedIds = () => new Set(useData.getState().vouchers.flatMap((v) => (v.refId?.startsWith('rev:') ? [v.refId.slice(4)] : [])));

/** The demo. pay: null when it is paid later. */
export function saveExpenseBill(x: ExpenseInput, pay: Pay | null, staffId: string): ExpenseBill {
  requireOwner(staffId);
  const s = useData.getState();
  const vendor = s.parties.find((p) => p.id === x.partyId);
  const error = expenseError(x, vendor, s.settings);
  if (error) throw new Error(error);
  const { bills } = useExpenses.getState();
  const gone = reversedIds();
  const year = (d: string) => financialYear(new Date(`${d}T12:00:00`));
  if (x.billNo.trim() && bills.some((b) => b.partyId === x.partyId && plainNo(b.billNo) === plainNo(x.billNo) && year(b.billDate) === year(x.billDate) && !gone.has(b.id))) {
    throw new Error(`Bill ${x.billNo.trim()} of ${vendor!.name} is already entered`);
  }
  const at = atOf(x.day);
  needOpen(at ?? nowIso(), 'This entry');
  if (pay?.how === 'cash' && at) throw new Error('Cash of the counter drawer moves today. For an older day choose another way of paying.');
  if (pay) checkPay(pay, 'out', owedOn(x));
  const bill: ExpenseBill = { ...x, billNo: x.billNo.trim(), note: x.note.trim(), id: uid(), by: staffId, ...splitTax(x.tax, x.interState) };
  const name = `Expense bill${bill.billNo ? ` ${bill.billNo}` : ''} of ${vendor!.name}${bill.note ? `: ${bill.note}` : ''}`;
  commitModule(useExpenses, { bills: [bill, ...bills] });
  s.postVoucher({ id: bill.id, kind: 'journal', text: name, staffId, lines: expenseLines(x), ...(at ? { at } : {}) });
  if (pay) {
    s.recordMoney({
      direction: 'out', ...payFields(pay), amount: owedOn(x), account: 'creditors', partyId: x.partyId, staffId, refId: bill.id,
      text: `Paid to ${vendor!.name}${bill.billNo ? ` for bill ${bill.billNo}` : ''} (${payText(pay)})`, ...(at ? { at } : {}),
    });
  }
  s.log('money', `${name}, ${ACCOUNTS[x.account].name}, ${formatINR(owedOn(x))}`, staffId);
  return bill;
}

/** The opposite entry, on the same day, or today when that month is closed. */
export function cancelExpenseBill(id: string, reason: string, staffId: string): void {
  requireOwner(staffId);
  const s = useData.getState();
  const v = s.vouchers.find((x) => x.id === id);
  if (!v) throw new Error('Expense bill not found');
  if (reversedIds().has(id)) throw new Error('This bill is already reversed');
  if (reason.trim().length < 3) throw new Error('Give a reason');
  const text = `Reversed "${v.text}": ${reason.trim()}`;
  s.postVoucher({ kind: 'journal', text, staffId, refId: `rev:${id}`, lines: v.lines.map((l) => ({ ...l, amount: -l.amount })), ...(isClosed(v.at) ? {} : { at: v.at }) });
  s.log('money', text, staffId);
}

export function closeMonth(month: string, staffId: string): void {
  requireOwner(staffId);
  if (month >= localDay().slice(0, 7)) throw new Error('A month can be closed only when it is over');
  if (isClosed(`${month}-15T12:00:00`)) throw new Error('This month is already closed');
  commitModule(useMonthLock, { closings: [{ month, closedAt: nowIso(), by: staffId }, ...useMonthLock.getState().closings] });
}

export function reopenMonth(month: string, reason: string, staffId: string): void {
  requireOwner(staffId);
  if (reason.trim().length < 3) throw new Error('Give a reason');
  commitModule(useMonthLock, {
    closings: useMonthLock.getState().closings.map((c) => (c.month === month && !c.reopenedAt ? { ...c, reopenedAt: nowIso(), reason: reason.trim() } : c)),
  });
}
