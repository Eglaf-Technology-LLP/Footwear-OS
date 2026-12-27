import { ageing, statement, type StatementRow } from '../domain/ageing';
import type { Voucher } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { formatDate } from '../lib/util';
import { upiLink } from './invoice';
import { addDays, dayOf, daysBetween } from './period';
import type { Party } from './types';

/* Who owes what on which bill, what they promised, and the words of a reminder. No React and no storage here. */

export interface OpenEntry {
  id: string;
  text: string;
  at: string;
  dueOn: string;
  amount: Paise;
  left: Paise;
}

export type NoteKind = 'note' | 'reminded' | 'promise' | 'mute' | 'unmute';
export interface CollectionNote {
  id: string;
  partyId: string;
  at: string;
  by: string;
  kind: NoteKind;
  note?: string;
  promisedOn?: string;
  amount?: Paise;
}

export interface Debt {
  partyId: string;
  open: OpenEntry[];
  lastPaid?: { at: string; amount: Paise };
  /** Newest first. */
  notes: CollectionNote[];
}

/** The udhaar of everyone, bill by bill. Money received clears the oldest first, as in ageing(). */
export function debtsOf(vouchers: readonly Voucher[], parties: readonly Party[], notes: readonly CollectionNote[]): Debt[] {
  const udhaar = vouchers.map((v) => ({ ...v, lines: v.lines.filter((l) => l.account === 'debtors' && l.partyId) })).filter((v) => v.lines.length > 0);
  return parties.flatMap((p): Debt[] => {
    const rows = statement(udhaar, p.id);
    let paid = rows.reduce((a, r) => a + r.credit, 0);
    const open = rows.flatMap((r): OpenEntry[] => {
      const cleared = Math.min(paid, r.debit);
      paid -= cleared;
      return r.debit > cleared ? [{ id: r.id, text: r.text, at: r.at, dueOn: addDays(dayOf(r.at), p.creditDays ?? 0), amount: r.debit, left: r.debit - cleared }] : [];
    });
    if (open.length === 0) return [];
    const kinds = new Map(vouchers.map((v) => [v.id, v.kind]));
    const last = rows.filter((r) => r.credit > 0 && kinds.get(r.id) === 'receipt').at(-1);
    return [{
      partyId: p.id, open, notes: notes.filter((n) => n.partyId === p.id).sort((a, b) => b.at.localeCompare(a.at)),
      ...(last ? { lastPaid: { at: last.at, amount: last.credit } } : {}),
    }];
  });
}

export interface DebtRow extends Debt {
  owed: Paise;
  overdue: Paise;
  /** Days since the oldest open part was due; 0 when nothing is late. */
  lateDays: number;
  age: ReturnType<typeof ageing>;
  promise?: CollectionNote;
  muted: boolean;
  /** When a reminder was last sent. */
  reminded?: string;
}

export function debtRow(d: Debt, today: string, now = new Date()): DebtRow {
  const sum = (list: readonly OpenEntry[]) => list.reduce((a, o) => a + o.left, 0);
  const late = d.open.filter((o) => o.dueOn < today);
  // A promise is over when money came after it: the rest needs a new promise.
  const promise = d.notes.find((n) => n.kind === 'promise');
  const kept = promise && d.lastPaid && Date.parse(d.lastPaid.at) > Date.parse(promise.at);
  const mark = d.notes.find((n) => n.kind === 'mute' || n.kind === 'unmute');
  const reminded = d.notes.find((n) => n.kind === 'reminded')?.at;
  return {
    ...d, owed: sum(d.open), overdue: sum(late), lateDays: Math.max(0, ...late.map((o) => daysBetween(o.dueOn, today))),
    age: ageing(d.open.map((o) => ({ id: o.id, at: o.at, text: o.text, debit: o.left, credit: 0, balance: 0 })), now),
    muted: mark?.kind === 'mute', ...(promise && !kept ? { promise } : {}), ...(reminded ? { reminded } : {}),
  };
}

export type CallList = 'today' | 'late' | 'all';
/** today: the promised day has come or is over. The most money comes first, promises by their day. */
export function callList(rows: readonly DebtRow[], list: CallList, today: string): DebtRow[] {
  const due = (r: DebtRow) => r.promise?.promisedOn !== undefined && r.promise.promisedOn <= today;
  const shown = rows.filter((r) => list === 'all' || (list === 'today' ? due(r) : r.overdue > 0));
  return shown.sort((a, b) => (list === 'today' ? a.promise!.promisedOn!.localeCompare(b.promise!.promisedOn!) : 0) || b.overdue - a.overdue || b.owed - a.owed);
}

export type Language = 'hinglish' | 'english';
/** About a debt, not marketing. Only the oldest five bills are named, so the message stays short. */
export function reminderText(r: Pick<DebtRow, 'open' | 'owed'>, name: string, shop: { businessName: string; phone: string; upiVpa: string }, language: Language, today: string): string {
  const hi = language === 'hinglish';
  const lines = r.open.slice(0, 5).map((o) => `${o.text}, ${formatDate(o.at)}: ${formatINR(o.left)}${o.dueOn < today ? (hi ? ' (date nikal gayi)' : ' (overdue)') : ''}`);
  const more = r.open.length - lines.length;
  return [
    hi ? `Namaste ${name}, ${shop.businessName} mein aapka ${formatINR(r.owed)} baaki hai.` : `Hello ${name}, ${formatINR(r.owed)} is open on your account with ${shop.businessName}.`,
    ...lines,
    more > 0 ? (hi ? `aur ${more} bill` : `and ${more} more`) : '',
    ...(shop.upiVpa ? [`${hi ? 'UPI se bhejein' : 'Pay by UPI'}: ${shop.upiVpa}`, upiLink(shop.upiVpa, shop.businessName, r.owed, 'Udhaar')] : []),
    hi ? `Agar bhej diya hai to is message ko chhod dein. Dhanyavaad.${shop.phone ? ` ${shop.phone}` : ''}` : `If you have already paid, please ignore this. Thank you.${shop.phone ? ` ${shop.phone}` : ''}`,
  ].filter(Boolean).join('\n');
}

// ------------------------------------------------------------------------------- statement

export interface PeriodStatement {
  opening: Paise;
  closing: Paise;
  /** Money taken for orders that is inside the balance. */
  advance: Paise;
  rows: StatementRow[];
}

/** Everything of one party in a period, with the balance before it and after it. */
export function statementOf(vouchers: readonly Voucher[], partyId: string, from: string, to: string): PeriodStatement {
  const all = statement(vouchers, partyId).filter((r) => dayOf(r.at) <= to);
  const rows = all.filter((r) => dayOf(r.at) >= from);
  const opening = all.filter((r) => dayOf(r.at) < from).at(-1)?.balance ?? 0;
  const advance = -vouchers.filter((v) => dayOf(v.at) <= to).flatMap((v) => v.lines).filter((l) => l.partyId === partyId && l.account === 'customer_advance').reduce((a, l) => a + l.amount, 0);
  return { opening, closing: all.at(-1)?.balance ?? 0, advance: advance || 0, rows };
}

export const owes = (balance: Paise): string => (balance === 0 ? 'Nothing open' : balance > 0 ? `${formatINR(balance)} to pay` : `${formatINR(-balance)} in your favour`);

export function statementText(s: PeriodStatement, name: string, shop: string, from: string, to: string): string {
  const day = (d: string) => formatDate(`${d}T12:00:00`);
  const sum = (key: 'debit' | 'credit') => s.rows.reduce((a, r) => a + r[key], 0);
  return [
    `${shop}: account of ${name}`, `${day(from)} to ${day(to)}`, `Opening balance: ${owes(s.opening)}`, `Bills: ${formatINR(sum('debit'))}`,
    `Received and returned: ${formatINR(sum('credit'))}`, `Closing balance: ${owes(s.closing)}`,
  ].join('\n');
}
