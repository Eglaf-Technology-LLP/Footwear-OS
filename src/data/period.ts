import { localDay } from './purchase';

/** Local calendar days, YYYY-MM-DD, both included. */
export interface Period {
  from: string;
  to: string;
}

export type QuickPeriod = 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'year';

export const QUICK_PERIODS: readonly { id: QuickPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'year', label: 'This year (Apr to Mar)' },
];

/** Noon avoids any slip at midnight when days are added. */
const asDate = (day: string) => new Date(`${day}T12:00:00`);

export function addDays(day: string, n: number): string {
  const d = asDate(day);
  d.setDate(d.getDate() + n);
  return localDay(d);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000);
}

export function monthPeriod(month: string): Period {
  const [y = 2000, m = 1] = month.split('-').map(Number);
  return { from: `${month}-01`, to: localDay(new Date(y, m, 0, 12)) };
}

export function shiftMonth(month: string, n: number): string {
  const [y = 2000, m = 1] = month.split('-').map(Number);
  return localDay(new Date(y, m - 1 + n, 1, 12)).slice(0, 7);
}

export function quickPeriod(id: QuickPeriod, today = localDay()): Period {
  const month = today.slice(0, 7);
  switch (id) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week':
      return { from: addDays(today, -6), to: today };
    case 'month':
      return { from: `${month}-01`, to: today };
    case 'last_month':
      return monthPeriod(shiftMonth(month, -1));
    case 'year': {
      const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0);
      return { from: `${y}-04-01`, to: today };
    }
  }
}

/**
 * What to compare with. From the 1st of a month: the same days of the month before (a full month
 * against the full month). Anything else: as many days just before it.
 */
export function previousPeriod(p: Period): Period {
  const month = p.from.slice(0, 7);
  if (p.from.endsWith('-01') && p.to.slice(0, 7) === month) {
    const before = monthPeriod(shiftMonth(month, -1));
    if (p.to === monthPeriod(month).to) return before;
    const sameDay = `${before.from.slice(0, 7)}${p.to.slice(7)}`;
    return { from: before.from, to: sameDay < before.to ? sameDay : before.to };
  }
  const days = daysBetween(p.from, p.to) + 1;
  return { from: addDays(p.from, -days), to: addDays(p.from, -1) };
}

export function periodError(p: Period): string | null {
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
  if (!ok(p.from) || !ok(p.to)) return 'Choose both dates';
  return p.from > p.to ? 'The first date is after the last date' : null;
}

export const dayOf = (iso: string): string => localDay(new Date(iso));

export function inPeriod(iso: string, p: Period): boolean {
  const d = dayOf(iso);
  return d >= p.from && d <= p.to;
}

export function eachDay(p: Period): string[] {
  const out: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) out.push(d);
  return out;
}
