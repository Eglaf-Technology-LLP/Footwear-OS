import { pickRate, taxForLine } from '../domain/gst';
import { rupees, type Paise } from '../domain/money';
import { normaliseSize } from '../domain/sizes';
import { uid } from '../lib/util';
import { taxRuleFor } from './cart';
import type { Batch, Design, Party, Purchase, Settings, StockMovement, Variant } from './types';

/*
 * Receiving stock: what the person typed (PurchaseDraft, all text) is checked into a ReceiveInput
 * (whole paise and pairs), and planPurchase() turns that into rows. No React and no storage here.
 */

export interface DraftLine {
  key: string;
  designId: string;
  colour: string;
  /** Sizes shown for this line, in order. */
  sizes: string[];
  /** Pairs per size, as typed. */
  qty: Record<string, string>;
  cost: string;
  list: string;
  mrp: string;
  floor: string;
}

export interface PurchaseDraft {
  kind: Purchase['kind'];
  vendorId: string;
  vendorBillNo: string;
  receivedOn: string;
  freight: string;
  packing: string;
  other: string;
  /** GST on the vendor's bill, when it is claimed back. */
  gst?: string;
  lines: DraftLine[];
}

export interface ReceiveLine {
  designId: string;
  size: string;
  colour: string;
  qty: number;
  /** What the vendor charges per pair, before freight and packing. */
  unitCost: Paise;
  listPrice: Paise;
  mrp: Paise;
  floorPrice: Paise;
}

export interface ReceiveInput {
  kind: Purchase['kind'];
  vendorId?: string;
  vendorBillNo?: string;
  receivedOn: string;
  freight: Paise;
  packing: Paise;
  otherCharges: Paise;
  gst?: Paise;
  lines: ReceiveLine[];
}

export interface StockData {
  designs: readonly Design[];
  variants: readonly Variant[];
  batches: readonly Batch[];
  purchases: readonly Purchase[];
  parties: readonly Party[];
}

/** The local calendar day, YYYY-MM-DD. toISOString() would give yesterday before 5:30 am in India. */
export function localDay(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function emptyDraft(): PurchaseDraft {
  return {
    kind: 'purchase',
    vendorId: '',
    vendorBillNo: '',
    receivedOn: '',
    freight: '',
    packing: '',
    other: '',
    lines: [],
  };
}

/** "1,250.50" → 125050. Null when it is not a plain amount of rupees. */
export function parseRupees(text: string): Paise | null {
  const t = text.replace(/[,\s₹]/g, '');
  return /^\d{1,8}(\.\d{1,2})?$/.test(t) ? rupees(Number(t)) : null;
}

function parsePairs(text: string | undefined): number | null {
  const t = (text ?? '').trim();
  if (t === '') return 0;
  return /^\d{1,4}$/.test(t) ? Number(t) : null;
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function findVariant(variants: readonly Variant[], designId: string, size: string, colour: string): Variant | undefined {
  return variants.find((v) => v.designId === designId && sameText(v.size, size) && sameText(v.colour, colour));
}

/** Freight, packing and other charges shared equally by every pair, to the nearest paisa. */
export function extraPerPair(charges: Paise, pairs: number): Paise {
  return pairs > 0 ? Math.round(charges / pairs) : 0;
}

export interface LineSummary {
  pairs: number;
  unitCost: Paise | null;
  landedCost: Paise | null;
  /** Profit per pair after GST, when the pair sells at the selling price or at the floor. */
  profitAtList: Paise | null;
  profitAtFloor: Paise | null;
  errors: string[];
  warnings: string[];
}

export interface DraftCheck {
  errors: string[];
  lines: Map<string, LineSummary>;
  pairs: number;
  goods: Paise;
  charges: Paise;
  /** Present only when there is nothing left to correct. */
  input?: ReceiveInput;
}

export function checkDraft(draft: PurchaseDraft, data: StockData, settings: Settings, today = localDay()): DraftCheck {
  const errors: string[] = [];
  const receivedOn = draft.receivedOn || today;
  const billNo = draft.vendorBillNo.trim();
  const vendor = data.parties.find((v) => v.id === draft.vendorId);

  if (draft.kind === 'purchase' && !vendor) errors.push('Choose the vendor or karigar');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || Number.isNaN(Date.parse(receivedOn))) errors.push('Enter the date received');
  else if (receivedOn > today) errors.push('The date received is in the future');
  if (
    vendor &&
    billNo &&
    data.purchases.some((p) => p.vendorId === vendor.id && sameText(p.vendorBillNo ?? '', billNo))
  ) {
    errors.push(`Bill ${billNo} from ${vendor.name} is already entered`);
  }

  const charge = (text: string, label: string): Paise => {
    if (text.trim() === '') return 0;
    const p = parseRupees(text);
    if (p === null) errors.push(`${label} is not a valid amount`);
    return p ?? 0;
  };
  const freight = charge(draft.freight, 'Freight');
  const packing = charge(draft.packing, 'Packing');
  const otherCharges = charge(draft.other, 'Other charges');
  const gst = settings.composition ? 0 : charge(draft.gst ?? '', 'GST');
  const charges = freight + packing + otherCharges;

  const pairsOf = (l: DraftLine) => l.sizes.reduce((a, s) => a + (parsePairs(l.qty[s]) ?? 0), 0);
  const pairs = draft.lines.reduce((a, l) => a + pairsOf(l), 0);
  const extra = extraPerPair(charges, pairs);
  if (draft.lines.length === 0) errors.push('Add at least one design');

  const lines = new Map<string, LineSummary>();
  const received: ReceiveLine[] = [];
  const seen = new Set<string>();
  let goods = 0;

  for (const l of draft.lines) {
    const lineErrors: string[] = [];
    const warnings: string[] = [];
    const design = data.designs.find((d) => d.id === l.designId);
    const linePairs = pairsOf(l);
    const unitCost = parseRupees(l.cost);
    const list = parseRupees(l.list);
    const mrp = parseRupees(l.mrp);
    const floor = parseRupees(l.floor);
    const landedCost = unitCost === null ? null : unitCost + extra;

    if (!design) lineErrors.push('This design no longer exists; remove the line');
    if (l.sizes.some((s) => parsePairs(l.qty[s]) === null)) lineErrors.push('Pairs must be whole numbers');
    else if (linePairs === 0) lineErrors.push('Enter the pairs received in each size');
    if (unitCost === null) lineErrors.push('Enter the cost per pair');
    if (!list) lineErrors.push('Enter the selling price');
    if (!mrp) lineErrors.push('Enter the MRP');
    if (floor === null) lineErrors.push('Enter the floor price');
    if (list && mrp && list > mrp) lineErrors.push('The selling price is above the MRP');
    if (floor !== null && list && floor > list) lineErrors.push('The floor price is above the selling price');

    const colour =
      data.variants.find((v) => v.designId === l.designId && sameText(v.colour, l.colour))?.colour ?? l.colour.trim();

    for (const size of l.sizes) {
      const qty = parsePairs(l.qty[size]) ?? 0;
      if (qty === 0) continue;
      const id = `${l.designId}|${size.toLowerCase()}|${colour.toLowerCase()}`;
      if (seen.has(id)) lineErrors.push(`Size ${size} of this colour is entered twice`);
      seen.add(id);
      if (unitCost !== null && list && mrp && floor !== null) {
        received.push({
          designId: l.designId, size: normaliseSize(size), colour, qty, unitCost, listPrice: list, mrp, floorPrice: floor,
        });
      }
    }

    // Profit as the bill works it out: the price without GST, less the landed cost.
    const profit = (price: Paise | null): Paise | null => {
      if (!price || landedCost === null) return null;
      if (settings.composition) return price - landedCost;
      const rate = pickRate(taxRuleFor(design, settings), price, 1, settings.priceMode);
      return taxForLine(price, rate, settings.priceMode).taxable - landedCost;
    };
    const profitAtList = profit(list);
    const profitAtFloor = profit(floor);
    if (profitAtList !== null && profitAtList < 0) warnings.push('Sells at a loss even at the full selling price');
    else if (profitAtFloor !== null && profitAtFloor < 0) warnings.push('At the floor price this pair sells at a loss');
    if (list) {
      const changed = data.variants.filter(
        (v) =>
          v.designId === l.designId &&
          sameText(v.colour, colour) &&
          v.listPrice !== list &&
          (parsePairs(l.qty[v.size]) ?? 0) > 0,
      );
      if (changed.length > 0) {
        warnings.push(`Selling price changes for size ${changed.map((v) => v.size).join(', ')}, older lots included (never above their own MRP)`);
      }
    }

    goods += (unitCost ?? 0) * linePairs;
    lines.set(l.key, { pairs: linePairs, unitCost, landedCost, profitAtList, profitAtFloor, errors: lineErrors, warnings });
  }

  const check: DraftCheck = { errors, lines, pairs, goods, charges };
  if (errors.length === 0 && [...lines.values()].every((s) => s.errors.length === 0)) {
    check.input = { kind: draft.kind, receivedOn, freight, packing, otherCharges, lines: received };
    if (gst) check.input.gst = gst;
    if (vendor) check.input.vendorId = vendor.id;
    if (billNo) check.input.vendorBillNo = billNo;
  }
  return check;
}

/**
 * The rows one delivery creates: a purchase with the next lot number, any new size or colour, one
 * batch per size, and one stock movement per batch. In the database, triggers number the lot and
 * the variants and write the movements.
 */
export function planPurchase(input: ReceiveInput, data: StockData, staffId: string, now = new Date()) {
  if (input.lines.length === 0) throw new Error('Nothing to receive');
  const lotNo = Math.max(0, ...data.purchases.map((p) => p.lotNo), ...data.batches.map((b) => b.lotNo)) + 1;
  let variantNo = Math.max(0, ...data.variants.map((v) => v.variantNo));
  const pairs = input.lines.reduce((a, l) => a + l.qty, 0);
  const extra = extraPerPair(input.freight + input.packing + input.otherCharges, pairs);
  const vendor = data.parties.find((v) => v.id === input.vendorId);
  const receivedAt = (input.receivedOn === localDay(now) ? now : new Date(`${input.receivedOn}T12:00:00`)).toISOString();

  const purchase: Purchase = {
    id: uid(),
    lotNo,
    kind: input.kind,
    receivedOn: input.receivedOn,
    freight: input.freight,
    packing: input.packing,
    otherCharges: input.otherCharges,
    createdBy: staffId,
    createdAt: now.toISOString(),
  };
  if (input.gst) purchase.gst = input.gst;
  if (vendor) purchase.vendorId = vendor.id;
  if (input.vendorBillNo) purchase.vendorBillNo = input.vendorBillNo;

  let variants = [...data.variants];
  const batches: Batch[] = [];
  const movements: StockMovement[] = [];
  for (const l of input.lines) {
    let variant = findVariant(variants, l.designId, l.size, l.colour);
    if (variant) {
      const updated: Variant = { ...variant, listPrice: l.listPrice, mrp: l.mrp };
      variants = variants.map((v) => (v.id === updated.id ? updated : v));
      variant = updated;
    } else {
      variantNo += 1;
      variant = { id: uid(), designId: l.designId, variantNo, size: l.size, colour: l.colour, listPrice: l.listPrice, mrp: l.mrp };
      variants.push(variant);
    }
    const variantId = variant.id;
    if (batches.some((b) => b.variantId === variantId)) throw new Error(`Size ${l.size} is entered twice`);
    const batch: Batch = {
      id: uid(),
      variantId,
      lotNo,
      receivedAt,
      landedCost: l.unitCost + extra,
      mrp: l.mrp,
      floorPrice: l.floorPrice,
      qtyReceived: l.qty,
      vendor: vendor?.name ?? 'Opening stock',
    };
    batches.push(batch);
    movements.push({
      id: uid(),
      batchId: batch.id,
      qty: l.qty,
      reason: input.kind === 'opening' ? 'opening' : 'purchase',
      refId: purchase.id,
      at: receivedAt,
    });
  }
  return { purchase, variants, batches, movements };
}

/** Rebuilds purchases and vendors from lots saved before purchases existed (and for the demo data). */
export function purchasesFromBatches(batches: readonly Batch[]): { parties: Party[]; purchases: Purchase[] } {
  const vendors = new Map<string, Party>();
  const purchases = new Map<string, Purchase>();
  for (const b of batches) {
    let vendor = vendors.get(b.vendor);
    if (!vendor) {
      vendor = { id: `vn-${vendors.size + 1}`, kind: /^karigar\b/i.test(b.vendor) ? 'karigar' : 'vendor', name: b.vendor };
      vendors.set(b.vendor, vendor);
    }
    const key = `${b.lotNo}|${b.vendor}`;
    if (!purchases.has(key)) {
      purchases.set(key, {
        id: `p-${b.lotNo}-${vendor.id}`,
        lotNo: b.lotNo,
        kind: 'purchase',
        vendorId: vendor.id,
        receivedOn: localDay(new Date(b.receivedAt)),
        freight: 0,
        packing: 0,
        otherCharges: 0,
        settled: true,
        createdAt: b.receivedAt,
      });
    }
  }
  return {
    parties: [...vendors.values()],
    purchases: [...purchases.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}
