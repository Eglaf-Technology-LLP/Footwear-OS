import { allocateFIFO } from '../domain/batches';
import { computeBill, type BillResult } from '../domain/bill';
import { FOOTWEAR_SLAB_2025, type TaxRule } from '../domain/gst';
import type { Paise } from '../domain/money';
import { decidePrice, type ApprovalReason } from '../domain/pricing';
import { parseTagCode } from '../domain/tagCode';
import { formatINR } from '../domain/money';
import { policyOf } from './selectors';
import { uid } from '../lib/util';
import type { Batch, CartLine, Design, LineApproval, Settings, Staff, Variant } from './types';

export interface Lookups {
  designs: Map<string, Design>;
  variants: Map<string, Variant>;
  batches: Map<string, Batch>;
  staff: Map<string, Staff>;
}

export function buildLookups(data: {
  designs: readonly Design[];
  variants: readonly Variant[];
  batches: readonly Batch[];
  staff: readonly Staff[];
}): Lookups {
  return {
    designs: new Map(data.designs.map((d) => [d.id, d])),
    variants: new Map(data.variants.map((v) => [v.id, v])),
    batches: new Map(data.batches.map((b) => [b.id, b])),
    staff: new Map(data.staff.map((s) => [s.id, s])),
  };
}

export function taxRuleFor(design: Design | undefined, settings: Settings): TaxRule {
  return (design && settings.taxClasses[design.taxClass]) ?? FOOTWEAR_SLAB_2025;
}

export function computeCart(
  lines: readonly CartLine[],
  lookups: Lookups,
  settings: Settings,
  billDiscount: Paise,
): BillResult {
  return computeBill(
    lines.map((l) => {
      const variant = lookups.variants.get(l.variantId);
      const design = variant ? lookups.designs.get(variant.designId) : undefined;
      return {
        key: l.key,
        qty: l.qty,
        listPrice: l.listPrice,
        unitPrice: l.unitPrice,
        floorPrice: l.floorPrice,
        landedCost: l.landedCost,
        taxRule: taxRuleFor(design, settings),
      };
    }),
    { billDiscount, mode: settings.priceMode, interState: false, composition: settings.composition },
  );
}

/**
 * A pair lists at the catalog price, but never above the MRP printed on its own lot: after a price
 * rise, older lots still sell at their old MRP. post_bill applies the same rule.
 */
export function listPriceOf(variant: Variant, batch: Batch): Paise {
  return Math.min(variant.listPrice, batch.mrp);
}

export function newLine(batch: Batch, variant: Variant, salespersonId: string, scanned: boolean): CartLine {
  const listPrice = listPriceOf(variant, batch);
  // After a price cut, an older lot's floor can be above today's price: the owner must approve.
  const belowFloor = listPrice < batch.floorPrice;
  return {
    key: uid(),
    variantId: variant.id,
    batchId: batch.id,
    qty: 1,
    listPrice,
    mrp: batch.mrp,
    floorPrice: batch.floorPrice,
    landedCost: batch.landedCost,
    unitPrice: listPrice,
    salespersonId,
    state: belowFloor ? 'needs_approval' : 'ok',
    ...(belowFloor ? { approval: { reason: 'below_floor', approver: 'owner', discountPercent: 0 } } : {}),
    scanned,
  };
}

/** Pairs still available per batch: stock minus what is already in the cart. */
export function availableByBatch(stock: Map<string, number>, inCart: Map<string, number>): Map<string, number> {
  const map = new Map<string, number>();
  for (const [batchId, qty] of stock) map.set(batchId, qty - (inCart.get(batchId) ?? 0));
  return map;
}

/** Oldest batch of this variant that still has a pair (untagged pair picked from photos). */
export function pickBatchForVariant(
  variantId: string,
  batches: readonly Batch[],
  available: Map<string, number>,
): Batch | null {
  const lots = batches
    .filter((b) => b.variantId === variantId)
    .map((b) => ({ batchId: b.id, receivedAt: b.receivedAt, available: available.get(b.id) ?? 0 }));
  const picked = allocateFIFO(lots, 1)?.[0];
  return picked ? (batches.find((b) => b.id === picked.batchId) ?? null) : null;
}

export function findByTag(
  code: string,
  variants: readonly Variant[],
  batches: readonly Batch[],
): { variant: Variant; batch: Batch } | null {
  const parsed = parseTagCode(code);
  if (!parsed) return null;
  const variant = variants.find((v) => v.variantNo === parsed.variantNo);
  if (!variant) return null;
  const batch = batches.find((b) => b.variantId === variant.id && b.lotNo === parsed.lotNo);
  return batch ? { variant, batch } : null;
}

export type PriceOutcome =
  | { kind: 'set'; patch: Partial<CartLine> }
  | { kind: 'needs_approval'; patch: Partial<CartLine>; approval: LineApproval }
  | { kind: 'blocked'; message: string };

/**
 * What happens when someone at the counter sets a price on a line. The rule is checked against
 * the line's salesperson, as the server does. Nothing is approved at the counter: a price that
 * needs approval waits for the owner's or a manager's phone.
 */
export function evaluatePrice(line: CartLine, finalPrice: Paise, salesperson: Staff): PriceOutcome {
  const decision = decidePrice(
    { listPrice: line.listPrice, mrp: line.mrp, floorPrice: line.floorPrice, finalPrice },
    policyOf(salesperson),
  );
  if (decision.status === 'blocked') {
    return {
      kind: 'blocked',
      message: decision.reason === 'above_mrp' ? `Price cannot be above MRP ${formatINR(line.mrp, true)}` : 'Enter a valid price',
    };
  }
  if (decision.status === 'ok') {
    return { kind: 'set', patch: { unitPrice: finalPrice, state: 'ok', approval: undefined } };
  }
  const approval: LineApproval = {
    reason: decision.reason,
    approver: decision.approver,
    discountPercent: decision.discountPercent,
  };
  return { kind: 'needs_approval', patch: { unitPrice: finalPrice, state: 'needs_approval', approval }, approval };
}

export type BillDiscountOutcome =
  | { kind: 'ok'; discountPercent: number }
  | { kind: 'needs_approval'; reason: ApprovalReason; approver: 'manager' | 'owner'; discountPercent: number }
  | { kind: 'blocked'; message: string };

export function evaluateBillDiscount(
  lines: readonly CartLine[],
  lookups: Lookups,
  settings: Settings,
  discount: Paise,
  billMaker: Staff,
): BillDiscountOutcome {
  if (!Number.isInteger(discount) || discount < 0) return { kind: 'blocked', message: 'Enter a valid amount' };
  let result: BillResult;
  try {
    result = computeCart(lines, lookups, settings, discount);
  } catch (e) {
    return { kind: 'blocked', message: e instanceof Error ? e.message : 'Invalid discount' };
  }
  const pct = result.listTotal > 0 ? Math.round(((result.lineDiscount + discount) * 10_000) / result.listTotal) / 100 : 0;
  // Same rule as post_bill: within the bill-maker's limit and above every floor price, or approved.
  const policy = policyOf(billMaker);
  const reason: ApprovalReason | null =
    result.linesBelowFloor.length > 0 ? 'below_floor' : pct > policy.maxDiscountPercent ? 'over_limit' : null;
  if (!reason) return { kind: 'ok', discountPercent: pct };
  return {
    kind: 'needs_approval',
    reason,
    approver: reason === 'below_floor' || billMaker.role === 'manager' || billMaker.role === 'owner' ? 'owner' : 'manager',
    discountPercent: pct,
  };
}
