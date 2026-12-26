import type { Paise } from './money';

export interface Offer {
  id: string;
  name: string;
  /** percent off · flat rupees off · buy N get M free · every second pair at a percent off */
  type: 'percent' | 'flat' | 'buy_get' | 'second_pair';
  percent: number;
  amount: Paise;
  buy: number;
  get: number;
  /** Empty means every category. */
  categories: string[];
  minBill: Paise;
  /** Local days, both included. */
  from: string;
  to: string;
  active: boolean;
  /** The owner accepts selling below the floor price for this offer. */
  belowFloor: boolean;
  createdBy: string;
}

export interface OfferPair {
  category: string;
  qty: number;
  listPrice: Paise;
  unitPrice: Paise;
}

export function checkOffer(o: Offer): string | null {
  if (!o.name.trim()) return 'Give the offer a name';
  if (!/^\d{4}-\d\d-\d\d$/.test(o.from) || !/^\d{4}-\d\d-\d\d$/.test(o.to) || o.from > o.to) return 'Check the dates';
  if ((o.type === 'percent' || o.type === 'second_pair') && !(o.percent > 0 && o.percent <= 100)) return 'The percent must be 1 to 100';
  if (o.type === 'flat' && !(o.amount > 0 && o.minBill >= o.amount)) return 'Enter the amount off, and a minimum bill at least that large';
  if (o.type === 'buy_get' && !(Number.isInteger(o.buy) && Number.isInteger(o.get) && o.buy > 0 && o.get > 0)) return 'Enter how many to buy and how many are free';
  return null;
}

/** Rupees off for this bill. Pairs already sold below their list price do not get the offer too. */
export function offerDiscount(o: Offer, pairs: readonly OfferPair[], today: string): Paise {
  if (!o.active || today < o.from || today > o.to) return 0;
  const prices = pairs
    .filter((p) => p.unitPrice >= p.listPrice && (o.categories.length === 0 || o.categories.includes(p.category)))
    .flatMap((p) => Array.from({ length: p.qty }, () => p.unitPrice))
    .sort((a, b) => b - a);
  const total = prices.reduce((a, p) => a + p, 0);
  if (total === 0 || total < o.minBill) return 0;
  let off = 0;
  if (o.type === 'percent') off = (total * o.percent) / 100;
  if (o.type === 'flat') off = o.amount;
  if (o.type === 'buy_get') {
    // Dearest first: in every full group the cheapest pairs are free.
    const size = o.buy + o.get;
    for (let i = 0; i + size <= prices.length; i += size) off += prices.slice(i + o.buy, i + size).reduce((a, p) => a + p, 0);
  }
  if (o.type === 'second_pair') for (let i = 1; i < prices.length; i += 2) off += ((prices[i] ?? 0) * o.percent) / 100;
  // Whole rupees, so the bill is easy to explain.
  return Math.min(total, Math.floor(off / 100) * 100);
}
