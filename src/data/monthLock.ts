import { createModuleStore } from './moduleStore';
import { formatDate } from '../lib/util';

/*
 * A month the owner closed after filing. Closing one also closes everything before it. This is the demo's
 * copy; live, the server keeps the closed months and refuses (migration 20261227001600).
 */

export interface Closing {
  /** YYYY-MM */
  month: string;
  closedAt: string;
  by: string;
  reopenedAt?: string;
  reason?: string;
}

export const useMonthLock = createModuleStore<{ closings: Closing[] }>('months', () => ({ closings: [] }));

/** The last closed month, or null. */
export const closedMonth = (closings: readonly Closing[]): string | null =>
  closings.filter((c) => !c.reopenedAt).reduce<string | null>((a, c) => (a === null || c.month > a ? c.month : a), null);

const monthOf = (at: string) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export function isClosed(at: string): boolean {
  const last = closedMonth(useMonthLock.getState().closings);
  return last !== null && monthOf(at) <= last;
}

export function needOpen(at: string, what: string): void {
  if (isClosed(at)) throw new Error(`${what} is dated ${formatDate(at)}, and that month is closed. Use a later date, or let the owner open the month again in Accounts.`);
}
