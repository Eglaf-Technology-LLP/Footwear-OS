import { roundToRupee, type Paise } from './money';

export const RETURN_DAYS = 7;
export const CREDIT_NOTE_DAYS = 180;

export interface ReturnableLine {
  qty: number;
  taxable: Paise;
  tax: Paise;
  gross: Paise;
}

/**
 * What a customer gets back for some pairs of a bill line: the share actually paid after every
 * discount. Returning the pairs one by one never adds up to more than the line.
 */
export function returnAmount(line: ReturnableLine, alreadyReturned: number, qty: number): { taxable: Paise; tax: Paise; gross: Paise } {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Enter the pairs coming back');
  if (alreadyReturned + qty > line.qty) throw new Error('More pairs than the bill has left to return');
  const upTo = (total: Paise, n: number) => Math.round((total * n) / line.qty);
  const share = (total: Paise) => upTo(total, alreadyReturned + qty) - upTo(total, alreadyReturned);
  const gross = share(line.gross);
  const taxable = share(line.taxable);
  return { gross, taxable, tax: gross - taxable };
}

export function refundTotal(gross: Paise): Paise {
  return roundToRupee(gross).rounded;
}

export function withinReturnDays(billedAt: string, now = new Date()): boolean {
  return now.getTime() - Date.parse(billedAt) <= RETURN_DAYS * 86_400_000;
}
