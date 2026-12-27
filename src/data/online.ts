import { allocateFIFO } from '../domain/batches';
import { computeBill, type BillResult } from '../domain/bill';
import { pickRate, taxForLine } from '../domain/gst';
import type { Paise } from '../domain/money';
import { compareSizes } from '../domain/sizes';
import { buildLookups, computeCart, listPriceOf, newLine, taxRuleFor } from './cart';
import { isMadeToOrder, keptByBatch, stockByBatch, type KeptOptions } from './selectors';
import type { Batch, CartLine, Design, Location, SavedLine, Settings, ShoeStyle, Staff, StockMovement, Variant } from './types';

/*
 * The public catalog and its orders. Everything a customer can see is built by publicCatalog and
 * trackOrder, which copy only safe fields: never cost, floor price, pair counts or other people.
 */

export const MAX_PAIRS_PER_SIZE = 5;
export const MAX_WAITING_ORDERS = 3;

export type OrderStatus = 'new' | 'accepted' | 'out' | 'billed' | 'rejected' | 'cancelled';

export interface OnlineOrder {
  id: string;
  no: string;
  at: string;
  name: string;
  mobile: string;
  method: 'store' | 'delivery';
  address?: string;
  note?: string;
  /** Ticked "send me offers" on the order form. */
  consent: boolean;
  /** price: per pair, as agreed when the order was placed (same price mode as the bill). */
  lines: { variantId: string; qty: number; price: Paise }[];
  total: Paise;
  status: OrderStatus;
  history: { at: string; status: OrderStatus; staffId?: string; text?: string }[];
  /** Pairs kept aside while accepted (until holdUntil) or out for delivery. */
  hold?: { locationId: string; until: string; lots: { batchId: string; qty: number }[] };
  billId?: string;
  billNo?: string;
  /** Live: this device may not hold the bill itself. */
  billCancelled?: boolean;
}

export interface OnlineConfig {
  /** Off: the catalog can be seen, but takes no orders. */
  takingOrders: boolean;
  delivery: boolean;
  deliveryNote: string;
  holdHours: number;
}

export interface ShopData {
  settings: Settings;
  designs: readonly Design[];
  variants: readonly Variant[];
  batches: readonly Batch[];
  movements: readonly StockMovement[];
  locations: readonly Location[];
  staff: readonly Staff[];
}

export type ShownStatus = OrderStatus | 'expired';

export function statusOf(o: OnlineOrder, now: number): ShownStatus {
  return o.status === 'accepted' && o.hold && Date.parse(o.hold.until) <= now ? 'expired' : o.status;
}

/** Pairs kept aside for online orders at one place, by lot. */
export function reservedByBatch(orders: readonly OnlineOrder[], locationId: string, now: number, exceptId?: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const o of orders) {
    const s = statusOf(o, now);
    if (o.id === exceptId || !o.hold || o.hold.locationId !== locationId || (s !== 'accepted' && s !== 'out')) continue;
    for (const l of o.hold.lots) map.set(l.batchId, (map.get(l.batchId) ?? 0) + l.qty);
  }
  return map;
}

/** Stock of one place less the pairs kept aside for online and wedding orders. */
export function freeByBatch(movements: readonly StockMovement[], orders: readonly OnlineOrder[], locationId: string, now: number, exceptId?: string, kept: KeptOptions = {}) {
  const free = stockByBatch(movements, locationId);
  for (const [id, qty] of [...reservedByBatch(orders, locationId, now, exceptId), ...keptByBatch(locationId, kept)]) free.set(id, (free.get(id) ?? 0) - qty);
  return free;
}

/** What one pair costs the customer, tax included whatever way the shop types its prices. */
export function shownPrice(price: Paise, design: Design, settings: Settings): Paise {
  if (settings.composition || settings.priceMode === 'inclusive') return price;
  return taxForLine(price, pickRate(taxRuleFor(design, settings), price, 1, 'exclusive'), 'exclusive').gross;
}

export interface PublicSize {
  variantId: string;
  size: string;
  colour: string;
  /** Per pair, to pay. */
  price: Paise;
  mrp: Paise;
  /** Stores that have it now. Empty: sold out. */
  stores: string[];
}
export interface PublicDesign {
  id: string;
  name: string;
  category: string;
  occasion: string;
  style: ShoeStyle;
  colourHex: string;
  accentHex: string;
  photos: string[];
  sizes: PublicSize[];
}

interface Offer {
  price: Paise;
  mrp: Paise;
  free: number;
  stores: string[];
}

/** The internal view of one size: may hold numbers a customer must not see. */
function offersOf(d: ShopData, orders: readonly OnlineOrder[], now: number): (v: Variant) => Offer {
  const places = d.locations.filter((l) => l.kind === 'store').map((l) => ({ name: l.name, free: freeByBatch(d.movements, orders, l.id, now) }));
  const lots = new Map<string, Batch[]>();
  for (const b of d.batches) lots.set(b.variantId, [...(lots.get(b.variantId) ?? []), b]);
  return (v) => {
    // A lot whose floor is above today's price needs the owner's approval, so it is not offered here.
    const own = (lots.get(v.id) ?? []).filter((b) => listPriceOf(v, b) >= b.floorPrice);
    const offer: Offer = { price: 0, mrp: 0, free: 0, stores: [] };
    for (const p of places) {
      let here = 0;
      for (const b of own) {
        const n = Math.max(0, p.free.get(b.id) ?? 0);
        if (n === 0) continue;
        here += n;
        // The dearest lot sets the price, so the bill is never more than what was shown.
        if (listPriceOf(v, b) > offer.price) Object.assign(offer, { price: listPriceOf(v, b), mrp: b.mrp });
      }
      if (here > 0) offer.stores.push(p.name);
      offer.free += here;
    }
    return offer.free > 0 ? offer : { ...offer, price: v.listPrice, mrp: v.mrp };
  };
}

export function publicCatalog(d: ShopData, published: readonly string[], orders: readonly OnlineOrder[], now: number): PublicDesign[] {
  const offer = offersOf(d, orders, now);
  return d.designs
    .filter((x) => published.includes(x.id))
    .map((x) => ({
      id: x.id, name: x.name, category: x.category, occasion: x.occasion, style: x.style,
      colourHex: x.colourHex, accentHex: x.accentHex, photos: [...(x.photos ?? [])],
      sizes: d.variants
        .filter((v) => v.designId === x.id && !isMadeToOrder(v))
        .sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size))
        .map((v) => {
          const o = offer(v);
          return { variantId: v.id, size: v.size, colour: v.colour, price: shownPrice(o.price, x, d.settings), mrp: o.mrp, stores: o.stores };
        }),
    }))
    .filter((x) => x.sizes.length > 0);
}

export interface WebCartLine {
  variantId: string;
  qty: number;
  /** The price the customer saw, tax included. */
  seen: Paise;
}

export function itemLabel(d: Pick<ShopData, 'designs' | 'variants'>, variantId: string): string {
  const v = d.variants.find((x) => x.id === variantId);
  const design = d.designs.find((x) => x.id === v?.designId);
  return [design?.name ?? 'Item', v && v.size !== 'Free' ? `size ${v.size}` : '', v?.colour ?? ''].filter(Boolean).join(', ');
}

/** Reads price and stock again. `cart` is what can still be ordered at today's price. */
export function checkCart(d: ShopData, published: readonly string[], orders: readonly OnlineOrder[], cart: readonly WebCartLine[], now: number) {
  const offer = offersOf(d, orders, now);
  const problems: string[] = [];
  const fresh: WebCartLine[] = [];
  const lines: OnlineOrder['lines'] = [];
  for (const c of cart) {
    if (!Number.isInteger(c.qty) || c.qty < 1 || c.qty > MAX_PAIRS_PER_SIZE) throw new Error(`Choose 1 to ${MAX_PAIRS_PER_SIZE} pairs of a size`);
    if (lines.some((l) => l.variantId === c.variantId)) throw new Error('A size is in the bag twice');
    const v = d.variants.find((x) => x.id === c.variantId);
    const design = d.designs.find((x) => x.id === v?.designId);
    const label = itemLabel(d, c.variantId);
    const o = v ? offer(v) : null;
    if (!v || !design || !o || !published.includes(design.id) || o.free === 0) {
      problems.push(`${label} is sold out, so we took it out of your bag`);
      continue;
    }
    let qty = c.qty;
    if (o.free < qty) {
      qty = 1;
      problems.push(`We do not have ${c.qty} pairs of ${label}. Now 1 in your bag.`);
    }
    const price = shownPrice(o.price, design, d.settings);
    if (price !== c.seen) problems.push(`The price of ${label} has changed`);
    fresh.push({ variantId: v.id, qty, seen: price });
    lines.push({ variantId: v.id, qty, price: o.price });
  }
  return { cart: fresh, lines, problems };
}

export function orderTotal(d: ShopData, lines: OnlineOrder['lines']): Paise {
  if (lines.length === 0) return 0;
  return computeBill(
    lines.map((l) => {
      const v = d.variants.find((x) => x.id === l.variantId);
      return {
        key: l.variantId, qty: l.qty, listPrice: l.price, unitPrice: l.price, floorPrice: 0, landedCost: 0,
        taxRule: taxRuleFor(d.designs.find((x) => x.id === v?.designId), d.settings),
      };
    }),
    { billDiscount: 0, mode: d.settings.priceMode, interState: false, composition: d.settings.composition },
  ).total;
}

/** Oldest lots at this device's store for every line, leaving other orders' pairs alone. */
export function planLots(d: ShopData, orders: readonly OnlineOrder[], order: OnlineOrder, now: number): { batch: Batch; variant: Variant; qty: number; price: Paise }[] {
  const here = d.settings.locationId;
  const free = freeByBatch(d.movements, orders, here, now, order.id);
  return order.lines.flatMap((l) => {
    const variant = d.variants.find((v) => v.id === l.variantId);
    if (!variant) throw new Error('An ordered size no longer exists');
    // The customer pays the agreed price, or less when the pair's own price is lower now.
    const priceOf = (b: Batch) => Math.min(l.price, listPriceOf(variant, b));
    const own = d.batches.filter((b) => b.variantId === l.variantId);
    const able = own.filter((b) => priceOf(b) >= b.floorPrice);
    const lots = (from: readonly Batch[]) => from.map((b) => ({ batchId: b.id, receivedAt: b.receivedAt, available: free.get(b.id) ?? 0 }));
    const picked = allocateFIFO(lots(able), l.qty);
    if (!picked) {
      const label = itemLabel(d, l.variantId);
      if (allocateFIFO(lots(own), l.qty)) throw new Error(`${label}: the agreed price now needs the owner's approval. Sell it at the counter instead.`);
      const others = d.locations.filter((p) => {
        if (p.id === here) return false;
        const f = freeByBatch(d.movements, orders, p.id, now, order.id);
        return own.reduce((a, b) => a + Math.max(0, f.get(b.id) ?? 0), 0) >= l.qty;
      });
      throw new Error(`${label}: not enough pairs in this store.${others.length ? ` ${others.map((p) => p.name).join(' and ')} has it: bring it here first, or accept it there.` : ''}`);
    }
    return picked.map((p) => {
      const batch = own.find((b) => b.id === p.batchId)!;
      return { batch, variant, qty: p.qty, price: priceOf(batch) };
    });
  });
}

/** The bill an order turns into. */
export function buildOrderBill(d: ShopData, orders: readonly OnlineOrder[], order: OnlineOrder, staffId: string, now: number): { result: BillResult; lines: SavedLine[] } {
  const cart: CartLine[] = planLots(d, orders, order, now).map((p) => ({ ...newLine(p.batch, p.variant, staffId, false), qty: p.qty, unitPrice: p.price }));
  const result = computeCart(cart, buildLookups(d), d.settings, 0);
  const lines = cart.map((l, i): SavedLine => {
    const r = result.lines[i]!;
    return {
      variantId: l.variantId, batchId: l.batchId, qty: l.qty, listPrice: l.listPrice, unitPrice: l.unitPrice, mrp: l.mrp,
      landedCost: l.landedCost, floorPrice: l.floorPrice, billDiscountShare: 0, rate: r.rate, taxable: r.taxable, tax: r.tax,
      gross: r.gross, salespersonId: staffId,
    };
  });
  return { result, lines };
}

/** What an accepted order comes to with the very pairs kept for it. bill_online_order() works it out the same way. */
export function heldTotal(d: ShopData, order: OnlineOrder, staffId: string): Paise {
  const cart = (order.hold?.lots ?? []).map((l): CartLine => {
    const batch = d.batches.find((b) => b.id === l.batchId);
    const variant = d.variants.find((v) => v.id === batch?.variantId);
    const line = order.lines.find((x) => x.variantId === variant?.id);
    if (!batch || !variant || !line) throw new Error('An ordered size no longer exists');
    return { ...newLine(batch, variant, staffId, false), qty: l.qty, unitPrice: Math.min(line.price, listPriceOf(variant, batch)) };
  });
  return computeCart(cart, buildLookups(d), d.settings, 0).total;
}

export interface TrackedOrder {
  no: string;
  at: string;
  status: ShownStatus;
  method: OnlineOrder['method'];
  items: { label: string; qty: number }[];
  total: Paise;
  holdUntil?: string;
  reason?: string;
}

/** Needs both the number and the mobile, and says nothing about which one was wrong. */
export function trackOrder(d: Pick<ShopData, 'designs' | 'variants'>, orders: readonly OnlineOrder[], no: string, mobile: string, now: number): TrackedOrder | null {
  const o = orders.find((x) => x.no === no.trim().toUpperCase() && x.mobile !== '' && x.mobile === mobile);
  if (!o) return null;
  const status = statusOf(o, now);
  const reason = o.status === 'rejected' ? o.history.find((h) => h.status === 'rejected')?.text : undefined;
  return {
    no: o.no, at: o.at, status, method: o.method, total: o.total,
    items: o.lines.map((l) => ({ label: itemLabel(d, l.variantId), qty: l.qty })),
    ...(status === 'accepted' && o.hold ? { holdUntil: o.hold.until } : {}),
    ...(reason ? { reason } : {}),
  };
}
