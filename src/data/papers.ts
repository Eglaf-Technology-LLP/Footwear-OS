import type { Voucher } from '../domain/ledger';
import type { Paise } from '../domain/money';
import type { DataState } from './store';

/**
 * What GST and reports are worked out from: the shop's data, with the papers of a period. In the demo
 * that is simply everything in the browser. Live, src/live/period.tsx puts the server's papers in, and
 * the fields below, which a device cannot add up from what it holds.
 */
export interface Papers extends DataState {
  books?: readonly Voucher[];
  /** What each buyer owes now, and how old the oldest part is. */
  debts?: ReadonlyMap<string, { owed: Paise; days: number }>;
  /** What each open counter drawer should have now. */
  drawers?: readonly { name: string; cash: Paise }[];
}
