import type { Paise } from './money';

export type StaffRole = 'owner' | 'manager' | 'cashier' | 'salesperson';

export interface StaffPolicy {
  role: StaffRole;
  /** Highest discount this person may give on their own, as a percent of the list price. */
  maxDiscountPercent: number;
}

export interface PriceInput {
  /** The store's selling price per pair before any discount. */
  listPrice: Paise;
  mrp: Paise;
  /** Lowest price per pair for this batch; below it only the owner can approve. */
  floorPrice: Paise;
  /** The price per pair the salesperson typed. */
  finalPrice: Paise;
}

export type ApprovalReason = 'over_limit' | 'below_floor';

export type PriceDecision =
  | { status: 'ok'; discountPerPair: Paise; discountPercent: number }
  | {
      status: 'needs_approval';
      approver: 'manager' | 'owner';
      reason: ApprovalReason;
      discountPerPair: Paise;
      discountPercent: number;
    }
  | { status: 'blocked'; reason: 'above_mrp' | 'negative_price' };

/** Discount as a percent of the list price, to 2 decimals. */
export function discountPercent(listPrice: Paise, finalPrice: Paise): number {
  if (listPrice <= 0) return 0;
  return Math.round(((listPrice - finalPrice) * 10_000) / listPrice) / 100;
}

/**
 * Decides whether a price typed at the counter can be saved without approval.
 *  - Above MRP: never (Legal Metrology).
 *  - Below the batch floor price: the owner must approve.
 *  - Discount above the salesperson's limit: a manager (or the owner, if a manager is selling).
 * Nobody is exempt at a counter, the owner included: a PIN on a shared counter only says who is
 * selling, so approvals always come from the owner's or a manager's own phone (decide_approval).
 */
export function decidePrice(input: PriceInput, policy: StaffPolicy): PriceDecision {
  const { listPrice, mrp, floorPrice, finalPrice } = input;
  if (finalPrice < 0) return { status: 'blocked', reason: 'negative_price' };
  if (finalPrice > mrp) return { status: 'blocked', reason: 'above_mrp' };

  const discountPerPair = Math.max(0, listPrice - finalPrice);
  const pct = Math.max(0, discountPercent(listPrice, finalPrice));

  if (finalPrice < floorPrice) {
    return {
      status: 'needs_approval',
      approver: 'owner',
      reason: 'below_floor',
      discountPerPair,
      discountPercent: pct,
    };
  }
  if (pct > policy.maxDiscountPercent) {
    return {
      status: 'needs_approval',
      approver: policy.role === 'manager' || policy.role === 'owner' ? 'owner' : 'manager',
      reason: 'over_limit',
      discountPerPair,
      discountPercent: pct,
    };
  }
  return { status: 'ok', discountPerPair, discountPercent: pct };
}

/**
 * Can this person approve that request from their phone? The owner approves anything; a manager
 * approves over-limit discounts up to their own limit. Anyone who may decide may also reject.
 */
export function canApprove(
  approver: StaffPolicy,
  request: { reason: ApprovalReason; discountPercent: number },
): boolean {
  if (approver.role === 'owner') return true;
  if (approver.role !== 'manager') return false;
  return request.reason === 'over_limit' && request.discountPercent <= approver.maxDiscountPercent;
}
