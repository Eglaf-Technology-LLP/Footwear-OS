import type { Voucher } from './ledger';
import type { Paise } from './money';

export interface StatementRow {
  id: string;
  at: string;
  text: string;
  debit: Paise;
  credit: Paise;
  balance: Paise;
}

/** One party's entries, oldest first, with a running balance (positive: they owe us). */
export function statement(vouchers: readonly Voucher[], partyId: string): StatementRow[] {
  let balance = 0;
  const rows: StatementRow[] = [];
  for (const v of [...vouchers].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const net = v.lines.filter((l) => l.partyId === partyId).reduce((a, l) => a + l.amount, 0);
    if (net === 0) continue;
    balance += net;
    rows.push({ id: v.id, at: v.at, text: v.text, debit: Math.max(0, net), credit: Math.max(0, -net), balance });
  }
  return rows;
}

/** What a customer owes by age. Money received clears the oldest dues first. */
export function ageing(rows: readonly StatementRow[], now = new Date()): { d30: Paise; d60: Paise; d90: Paise; older: Paise; oldestDays: number } {
  let paid = rows.reduce((a, r) => a + r.credit, 0);
  const out = { d30: 0, d60: 0, d90: 0, older: 0, oldestDays: 0 };
  for (const r of rows) {
    const cleared = Math.min(paid, r.debit);
    paid -= cleared;
    const due = r.debit - cleared;
    if (due === 0) continue;
    const days = Math.max(0, Math.floor((now.getTime() - Date.parse(r.at)) / 86_400_000));
    out.oldestDays = Math.max(out.oldestDays, days);
    out[days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'older'] += due;
  }
  return out;
}
