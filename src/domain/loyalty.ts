import type { Paise } from './money';

/** One point for every ₹100 paid; one point is worth ₹1. */
export const PAISE_PER_POINT_EARNED = 10_000;
export const POINT_VALUE: Paise = 100;

interface LoyaltyBill {
  customerId?: string;
  status: string;
  channel?: string;
  total: Paise;
  payments: readonly { mode: string; amount: Paise }[];
}

/** Points come only from retail bills, and not from the part paid with points. Returns take them back. */
export function loyaltyPoints(
  bills: readonly LoyaltyBill[],
  returns: readonly { customerId?: string; total: Paise }[],
  customerId: string,
): { earned: number; used: number; balance: number } {
  let spend = 0;
  let used = 0;
  for (const b of bills) {
    if (b.customerId !== customerId || b.status === 'cancelled' || b.channel === 'wholesale') continue;
    const points = b.payments.filter((p) => p.mode === 'loyalty').reduce((a, p) => a + p.amount, 0);
    spend += b.total - points;
    used += points / POINT_VALUE;
  }
  for (const r of returns) if (r.customerId === customerId) spend -= r.total;
  const earned = Math.max(0, Math.floor(spend / PAISE_PER_POINT_EARNED));
  return { earned, used, balance: Math.max(0, earned - used) };
}
