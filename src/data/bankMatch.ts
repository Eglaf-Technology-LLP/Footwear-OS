import type { Voucher } from '../domain/ledger';
import type { Paise } from '../domain/money';
import { parseCsv } from '../lib/csv';
import { addDays, dayOf, daysBetween } from './period';
import type { Bill } from './types';

export interface StatementLine {
  id: string;
  day: string;
  text: string;
  /** In = positive, out = negative. */
  amount: Paise;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** 27/12/2026, 27-12-26, 27 Dec 2026, 2026-12-27. Indian banks always write the day first. */
export function parseBankDate(raw: string): string | null {
  const t = raw.trim().split(/\s+\d{1,2}:/)[0]!.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  const parts = iso ? [iso[3], iso[2], iso[1]] : t.split(/[/\-.\s]+/);
  if (parts.length !== 3) return null;
  const [d = '', m = '', y = ''] = parts;
  const month = /^\d{1,2}$/.test(m) ? Number(m) : MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
  const year = /^\d{2}$/.test(y) ? 2000 + Number(y) : Number(y);
  const day = Number(d);
  if (!Number.isInteger(day) || month < 1 || month > 12 || !(year >= 2000 && year < 2100)) return null;
  const date = new Date(year, month - 1, day);
  if (date.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** "1,234.50 Cr" → 123450. Zero for an empty cell, null for text that is not an amount. */
export function parseBankAmount(raw: string): Paise | null {
  const t = raw.replace(/[,\s₹]|INR|Rs\.?/gi, '');
  if (t === '' || t === '-') return 0;
  const m = /^([-+(]?)(\d+)(?:\.(\d{1,2}))?\)?(cr|dr)?\.?$/i.exec(t);
  if (!m) return null;
  const paise = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] === '-' || m[1] === '(' || m[4]?.toLowerCase() === 'dr' ? -paise : paise;
}

export interface ParsedStatement {
  lines: StatementLine[];
  /** Rows after the heading that could not be read. */
  skipped: number;
}

export function parseStatement(text: string): ParsedStatement {
  const rows = parseCsv(text);
  const find = (row: string[], re: RegExp, not?: RegExp) => row.findIndex((c) => re.test(c.trim()) && !(not?.test(c)));
  let head = -1;
  const col = { date: -1, text: -1, credit: -1, debit: -1, amount: -1, type: -1 };
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const row = rows[i]!;
    col.date = find(row, /date/i, /value/i);
    if (col.date < 0) col.date = find(row, /date/i);
    col.credit = find(row, /credit|deposit|\bcr\b/i, /debit/i);
    col.debit = find(row, /debit|withdraw|\bdr\b/i, /credit/i);
    col.amount = find(row, /amount/i, /balance|credit|debit|deposit|withdraw/i);
    col.type = find(row, /^(dr\s*\/\s*cr|cr\s*\/\s*dr|type|txn type|transaction type)$/i);
    col.text = find(row, /narration|description|particular|remark|detail/i);
    if (col.date >= 0 && ((col.credit >= 0 && col.debit >= 0) || col.amount >= 0)) {
      head = i;
      break;
    }
  }
  if (head < 0) throw new Error('No heading row found. The file needs a date column, and credit and debit columns or an amount column.');

  const lines: StatementLine[] = [];
  const seen = new Map<string, number>();
  let skipped = 0;
  for (const row of rows.slice(head + 1)) {
    if (row.every((c) => c.trim() === '')) continue;
    const day = parseBankDate(row[col.date] ?? '');
    const money = (i: number) => (i >= 0 ? parseBankAmount(row[i] ?? '') : 0);
    let amount: Paise | null;
    if (col.credit >= 0 && col.debit >= 0) {
      const [cr, dr] = [money(col.credit), money(col.debit)];
      amount = cr === null || dr === null ? null : Math.abs(cr) - Math.abs(dr);
    } else {
      amount = money(col.amount);
      if (amount !== null && col.type >= 0 && /^(dr|debit)/i.test((row[col.type] ?? '').trim())) amount = -Math.abs(amount);
    }
    if (!day || !amount) {
      skipped += 1;
      continue;
    }
    const narration = (row[col.text] ?? '').trim();
    // The same line in two overlapping files gets the same id; twins inside one file do not.
    const key = `${day}|${amount}|${narration}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    lines.push({ id: `${key}|${n}`, day, text: narration, amount });
  }
  if (lines.length === 0) throw new Error('No money lines could be read from this statement');
  return { lines, skipped };
}

export interface BookLine {
  id: string;
  day: string;
  text: string;
  amount: Paise;
  references: string[];
}

export function bankBookLines(vouchers: readonly Voucher[], bills: readonly { id: string; payments: readonly Pick<Bill['payments'][number], 'reference'>[] }[]): BookLine[] {
  const byId = new Map(bills.map((b) => [b.id, b]));
  return vouchers.flatMap((v) => {
    const amount = v.lines.filter((l) => l.account === 'bank').reduce((a, l) => a + l.amount, 0);
    if (amount === 0) return [];
    // "UPI-QR" is not a bank reference; a real one has a long number in it.
    const references = (byId.get(v.refId ?? '')?.payments ?? []).map((p) => p.reference ?? '').filter((r) => /\d{6,}/.test(r));
    return [{ id: v.id, day: dayOf(v.at), text: v.text, amount, references }];
  });
}

export interface BankMatch {
  bank: StatementLine;
  /** Several when the bank paid one day's UPI and card money in one amount. */
  books: BookLine[];
  how: 'reference' | 'amount' | 'day_total';
}

export interface MatchResult {
  matched: BankMatch[];
  /** Money that came with no bill or receipt. */
  noBill: StatementLine[];
  /** Money that left the bank with no entry in the accounts. */
  noEntry: StatementLine[];
  /** In the accounts, but the bank did not show it. */
  notInBank: BookLine[];
  /** Too close to the end of the statement to say. */
  mayComeLater: BookLine[];
}

export const MATCH_DAYS = 3;

/** Same amount within three days; the bank never shows money before the customer paid it, bar one day. */
export function matchBank(statement: readonly StatementLine[], book: readonly BookLine[]): MatchResult {
  const matched: BankMatch[] = [];
  const bankLeft = new Map(statement.map((s) => [s.id, s]));
  const bookLeft = new Map(book.map((b) => [b.id, b]));
  const take = (bank: StatementLine, books: BookLine[], how: BankMatch['how']) => {
    matched.push({ bank, books, how });
    bankLeft.delete(bank.id);
    for (const b of books) bookLeft.delete(b.id);
  };
  const near = (bank: StatementLine, day: string) => {
    const gap = daysBetween(day, bank.day);
    return gap >= -1 && gap <= MATCH_DAYS;
  };

  for (const s of statement) {
    const b = [...bookLeft.values()].find((x) => x.amount === s.amount && near(s, x.day) && x.references.some((r) => s.text.includes(r)));
    if (b) take(s, [b], 'reference');
  }
  const pairs = [...bankLeft.values()]
    .flatMap((s) => [...bookLeft.values()].filter((b) => b.amount === s.amount && near(s, b.day)).map((b) => ({ s, b, gap: Math.abs(daysBetween(b.day, s.day)) })))
    .sort((x, y) => x.gap - y.gap || x.s.day.localeCompare(y.s.day) || x.b.day.localeCompare(y.b.day));
  for (const { s, b } of pairs) if (bankLeft.has(s.id) && bookLeft.has(b.id)) take(s, [b], 'amount');

  for (const s of [...bankLeft.values()].filter((x) => x.amount > 0)) {
    for (const back of [0, 1, 2, 3]) {
      const day = addDays(s.day, -back);
      const books = [...bookLeft.values()].filter((b) => b.day === day && b.amount > 0);
      if (books.length > 1 && books.reduce((a, b) => a + b.amount, 0) === s.amount) {
        take(s, books, 'day_total');
        break;
      }
    }
  }

  const days = statement.map((s) => s.day).sort();
  const [first, last] = [days[0] ?? '', days.at(-1) ?? ''];
  const inside = [...bookLeft.values()].filter((b) => b.day >= first && b.day <= last);
  const later = (b: BookLine) => daysBetween(b.day, last) < MATCH_DAYS;
  return {
    matched: matched.sort((a, b) => a.bank.day.localeCompare(b.bank.day)),
    noBill: [...bankLeft.values()].filter((s) => s.amount > 0),
    noEntry: [...bankLeft.values()].filter((s) => s.amount < 0),
    notInBank: inside.filter((b) => !later(b)),
    mayComeLater: inside.filter(later),
  };
}
