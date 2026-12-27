import type { Paise } from '../domain/money';
import { storageName } from './mode';
import type { Design } from './types';

/** What the customer may see: never a cost, a floor price, a name or a number of anybody. */
export interface DisplayState {
  at: number;
  shop: string;
  lines: { key: string; name: string; detail: string; qty: number; price: Paise; list: Paise; look: Pick<Design, 'style' | 'colourHex' | 'accentHex'> }[];
  total: Paise;
  saving: Paise;
  /** QR picture and its amount. */
  upi?: { amount: Paise; qr: string };
  thanks?: { at: number; total: Paise; saving: Paise };
}
const KEY = storageName('fos-display-v1');
export const THANKS_FOR = 20_000;

let thanks: DisplayState['thanks'];
export function sayThanks(total: Paise, saving: Paise): void {
  thanks = { at: Date.now(), total, saving };
}

/** The other window hears of it by itself. */
export function showCustomer(s: Omit<DisplayState, 'at' | 'thanks'>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, at: Date.now(), ...(s.lines.length === 0 && thanks ? { thanks } : {}) }));
  } catch {
    // no storage: the customer screen stays as it is
  }
}

export function readDisplay(): DisplayState | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as DisplayState | null;
    // Of an earlier day, or a counter that was closed in the middle of a bill.
    return s && Date.now() - s.at < 60 * 60_000 ? s : null;
  } catch {
    return null;
  }
}
export function onDisplay(heard: () => void): () => void {
  const f = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) heard();
  };
  window.addEventListener('storage', f);
  return () => window.removeEventListener('storage', f);
}
