import type { ReversalState } from '../data/accounts';
import type { Papers } from '../data/papers';
import { addDays, type Period } from '../data/period';
import type { DataState } from '../data/store';
import type { Party } from '../data/types';
import type { AccountId, Voucher } from '../domain/ledger';
import { readFound, toShift, type FoundBills, type Snapshot } from './snapshot';

/* The answers of shop_books() and shop_papers(), and how they become what the pages read. No React, no network. */

export interface EntryAnswer {
  id: string; at: string; kind: Voucher['kind']; text: string; ref_id: string | null;
  lines: { account: AccountId; amount: number; party_id: string | null }[];
}
export interface BooksAnswer {
  stamp: string;
  opening: EntryAnswer['lines'];
  entries: (EntryAnswer & { staff_id: string | null; state: ReversalState; drawer: boolean; references: string[] | null })[];
}
export interface PapersAnswer extends FoundBills {
  stamp: string;
  shifts: Snapshot['shifts'];
  money: { id: string; at: string; kind: Voucher['kind']; account: AccountId; amount: number; party_id: string | null }[];
  debts: { party_id: string; owed: number; days: number }[];
  drawers: { device_id: string; name: string; cash: number }[];
  erased: { id: string; kind: Party['kind']; name: string; state_code: string | null }[];
}

/** An entry of the server's books, with what "Reverse" and "Match bank" need to know. */
export interface BookEntry extends Voucher {
  state: ReversalState;
  /** It moved cash in a counter's drawer. */
  drawer: boolean;
  references: string[];
}

/** From the start of the first day to the start of the day after the last, as this device counts days. */
export const bounds = (p: Period) => ({
  p_from: new Date(`${p.from}T00:00:00`).toISOString(),
  p_until: new Date(`${addDays(p.to, 1)}T00:00:00`).toISOString(),
});

export function toVoucher(e: EntryAnswer): Voucher {
  return {
    id: e.id, at: new Date(e.at).toISOString(), kind: e.kind, text: e.text, ...(e.ref_id ? { refId: e.ref_id } : {}),
    lines: e.lines.map((l) => ({ account: l.account, amount: l.amount, ...(l.party_id ? { partyId: l.party_id } : {}) })),
  };
}

/** Just before the period, so that every page counts it as "at the start" and shows no row for it. */
const before = (p: Period) => new Date(Date.parse(bounds(p).p_from) - 1).toISOString();

/** The entries of the period, after one entry with everything that stood in the accounts before it. */
export function booksOf(a: BooksAnswer, p: Period): BookEntry[] {
  const entries = a.entries.map((e): BookEntry => ({
    ...toVoucher(e), ...(e.staff_id ? { staffId: e.staff_id } : {}), state: e.state, drawer: e.drawer, references: e.references ?? [],
  }));
  if (a.opening.length === 0) return entries;
  const opening = toVoucher({ id: 'opening', at: before(p), kind: 'journal', text: 'Balances at the start', ref_id: null, lines: a.opening });
  return [{ ...opening, state: 'not_here', drawer: false, references: [] }, ...entries];
}

/** False while a lot in the papers is newer than what this device knows of the shop. */
export function canShow(a: PapersAnswer, s: Snapshot): boolean {
  const known = new Set(s.batches.map((b) => b.id));
  return [...a.bills, ...a.returns].every((x) => x.lines.every((l) => known.has(l.batch_id)));
}

export function papersOf(a: PapersAnswer, p: Period, s: Snapshot, base: DataState): Papers {
  const { bills, returns } = readFound(a, s);
  const books: Voucher[] = [
    ...(a.debts.length ? [{
      id: 'debts', at: before(p), kind: 'journal' as const, text: 'Udhaar', lines: a.debts.map((d) => ({ account: 'debtors' as const, amount: d.owed, partyId: d.party_id })),
    }] : []),
    ...a.money.map((m, i) => toVoucher({ id: `${m.id}:${i}`, at: m.at, kind: m.kind, text: '', ref_id: m.id, lines: [m] })),
  ];
  return {
    ...base, bills, salesReturns: returns, shifts: a.shifts.map(toShift), books, vouchers: books,
    parties: [...base.parties, ...a.erased.map((x): Party => ({ id: x.id, kind: x.kind, name: x.name, ...(x.state_code ? { stateCode: x.state_code } : {}) }))],
    debts: new Map(a.debts.map((d) => [d.party_id, { owed: d.owed, days: d.days }])),
    drawers: a.drawers,
  };
}
