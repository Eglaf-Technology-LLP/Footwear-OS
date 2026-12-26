import type { Paise } from './money';

/** Notes counted one by one at shift close; coins are entered as one total. */
export const NOTE_DENOMINATIONS: readonly Paise[] = [50_000, 20_000, 10_000, 5_000, 2_000, 1_000];

export interface ShiftFigures {
  openingFloat: Paise;
  cashSales: Paise;
  cashRefunds: Paise;
  /** Cash put into the drawer that is not a sale (change brought from the bank, etc.). */
  cashIn: Paise;
  /** Cash taken out with a reason: tea, transport, owner pickup, vendor payment. */
  cashOut: Paise;
}

export function expectedCash(f: ShiftFigures): Paise {
  return f.openingFloat + f.cashSales - f.cashRefunds + f.cashIn - f.cashOut;
}

/** denomination in paise → number of notes */
export type NoteCounts = Partial<Record<number, number>>;

export function countCash(notes: NoteCounts, coins: Paise): Paise {
  if (!Number.isInteger(coins) || coins < 0) throw new Error('Coins must be a non-negative amount');
  let total = coins;
  for (const [denomination, count] of Object.entries(notes)) {
    if (count === undefined) continue;
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`Count for ₹${Number(denomination) / 100} must be a whole number`);
    }
    total += Number(denomination) * count;
  }
  return total;
}

export interface ShiftCloseResult {
  expected: Paise;
  counted: Paise;
  /** counted − expected; negative means cash is short. */
  difference: Paise;
  status: 'match' | 'short' | 'excess';
}

export function closeShift(f: ShiftFigures, notes: NoteCounts, coins: Paise): ShiftCloseResult {
  const expected = expectedCash(f);
  const counted = countCash(notes, coins);
  const difference = counted - expected;
  const status = difference === 0 ? 'match' : difference < 0 ? 'short' : 'excess';
  return { expected, counted, difference, status };
}
