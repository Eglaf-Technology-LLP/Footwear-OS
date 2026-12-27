import type { Paise } from './money';

export interface Offer {
  id: string;
  name: string;
  /** percent off · flat rupees off · buy N get M free · every second pair at a percent off · N pairs for one amount · one of each category for one amount */
  type: 'percent' | 'flat' | 'buy_get' | 'second_pair' | 'bundle' | 'set';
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
  /** Given only to a customer who says it. */
  code?: string;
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
  if (o.type === 'bundle' && !(Number.isInteger(o.buy) && o.buy > 1 && o.amount > 0)) return 'Enter how many pairs, 2 or more, and their price together';
  if (o.type === 'set' && !(o.categories.length >= 2 && o.categories.length <= 5 && o.amount > 0)) return 'Tick 2 to 5 kinds of goods, and enter their price together';
  if (o.code !== undefined && !/^[A-Z0-9]{3,12}$/.test(o.code)) return 'A coupon code has 3 to 12 letters or digits';
  return null;
}

/** The pairs that count, one by one, dearest first. */
const pairsFor = (o: Offer, pairs: readonly OfferPair[]): OfferPair[] =>
  pairs
    .filter((p) => p.unitPrice >= p.listPrice && (o.categories.length === 0 || o.categories.includes(p.category)))
    .flatMap((p) => Array.from({ length: p.qty }, () => p))
    .sort((a, b) => b.unitPrice - a.unitPrice);

/** What is still missing for the next combo: a number of pairs, or the kinds of goods. Null: nothing was begun. */
export function comboNeeds(o: Offer, pairs: readonly OfferPair[], today: string): { pairs: number } | { kinds: string[] } | null {
  if (!o.active || today < o.from || today > o.to) return null;
  const mine = pairsFor(o, pairs);
  if (o.type === 'bundle' && mine.length % o.buy > 0) return { pairs: o.buy - (mine.length % o.buy) };
  if (o.type === 'set' && mine.length > 0) {
    const have = o.categories.map((c) => mine.filter((p) => p.category === c).length);
    const next = Math.max(...have);
    const kinds = o.categories.filter((_, i) => have[i]! < next);
    return kinds.length > 0 ? { kinds } : null;
  }
  return null;
}

/** Rupees off for this bill. Pairs already sold below their list price do not get the offer too. */
export function offerDiscount(o: Offer, pairs: readonly OfferPair[], today: string): Paise {
  if (!o.active || today < o.from || today > o.to) return 0;
  const single = pairsFor(o, pairs);
  const prices = single.map((p) => p.unitPrice);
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
  // A combo that costs more than its pairs gives nothing. Dearest pairs first here too.
  const combo = (own: readonly Paise[]) => Math.max(0, own.reduce((a, p) => a + p, 0) - o.amount);
  if (o.type === 'bundle') for (let i = 0; i + o.buy <= prices.length; i += o.buy) off += combo(prices.slice(i, i + o.buy));
  if (o.type === 'set') {
    const kinds = o.categories.map((c) => single.filter((p) => p.category === c).map((p) => p.unitPrice));
    for (let n = 0; kinds.every((k) => n < k.length); n++) off += combo(kinds.map((k) => k[n]!));
  }
  // Whole rupees, so the bill is easy to explain.
  return Math.min(total, Math.floor(off / 100) * 100);
}
