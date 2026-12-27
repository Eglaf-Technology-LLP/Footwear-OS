import type { Paise } from './money';

/** One point for every ₹100 paid; one point is worth ₹1. */
export const PAISE_PER_POINT_EARNED = 10_000;
export const POINT_VALUE: Paise = 100;

interface LoyaltyBill {
  id?: string;
  customerId?: string;
  status: string;
  channel?: string;
  total: Paise;
  payments: readonly { mode: string; amount: Paise }[];
}

/**
 * Live, a device holds only recent bills. The server then says what all bills it knows come to, and
 * only bills it does not know yet are added on top.
 */
export interface ServerPoints {
  /** Paise spent (less returns) and paise paid with points, per customer. */
  totals: ReadonlyMap<string, { spend: Paise; used: Paise }>;
  isNew: (billId: string) => boolean;
}
let server: ServerPoints | null = null;
export const setServerPoints = (points: ServerPoints | null): void => void (server = points);
export const hasServerPoints = (): boolean => server !== null;

/** Points come only from retail bills, and not from the part paid with points. Returns take them back. */
export function loyaltyPoints(
  bills: readonly LoyaltyBill[],
  returns: readonly { customerId?: string; total: Paise }[],
  customerId: string,
): { earned: number; used: number; balance: number } {
  const known = server?.totals.get(customerId);
  let spend = known?.spend ?? 0;
  let used = (known?.used ?? 0) / POINT_VALUE;
  for (const b of bills) {
    if (server && !server.isNew(b.id ?? '')) continue;
    if (b.customerId !== customerId || b.status === 'cancelled' || b.channel === 'wholesale') continue;
    const points = b.payments.filter((p) => p.mode === 'loyalty').reduce((a, p) => a + p.amount, 0);
    spend += b.total - points;
    used += points / POINT_VALUE;
  }
  if (!server) for (const r of returns) if (r.customerId === customerId) spend -= r.total;
  const earned = Math.max(0, Math.floor(spend / PAISE_PER_POINT_EARNED));
  return { earned, used, balance: Math.max(0, earned - used) };
}
