import { describe, expect, it } from 'vitest';
import { canApprove, decidePrice, discountPercent, type StaffPolicy } from './pricing';

const salesperson: StaffPolicy = { role: 'salesperson', maxDiscountPercent: 10 };
const manager: StaffPolicy = { role: 'manager', maxDiscountPercent: 15 };
const owner: StaffPolicy = { role: 'owner', maxDiscountPercent: 15 };

// List ₹1,500, MRP ₹1,600, floor ₹1,200
const base = { listPrice: 150_000, mrp: 160_000, floorPrice: 120_000 };

describe('discountPercent', () => {
  it('rounds to two decimals', () => {
    expect(discountPercent(150_000, 140_000)).toBe(6.67);
    expect(discountPercent(150_000, 130_000)).toBe(13.33);
  });
});

describe('decidePrice', () => {
  it('saves a discount within the salesperson limit', () => {
    expect(decidePrice({ ...base, finalPrice: 140_000 }, salesperson)).toEqual({
      status: 'ok',
      discountPerPair: 10_000,
      discountPercent: 6.67,
    });
  });

  it('asks a manager when the discount is over the salesperson limit', () => {
    const d = decidePrice({ ...base, finalPrice: 130_000 }, salesperson);
    expect(d).toMatchObject({ status: 'needs_approval', approver: 'manager', reason: 'over_limit' });
  });

  it('asks the owner when the price is below the batch floor', () => {
    const d = decidePrice({ ...base, finalPrice: 110_000 }, salesperson);
    expect(d).toMatchObject({ status: 'needs_approval', approver: 'owner', reason: 'below_floor' });
  });

  it('sends a manager who goes over their own limit to the owner', () => {
    const d = decidePrice({ ...base, finalPrice: 125_000 }, manager);
    expect(d).toMatchObject({ status: 'needs_approval', approver: 'owner', reason: 'over_limit' });
  });

  it('never allows a price above MRP, even for the owner', () => {
    expect(decidePrice({ ...base, finalPrice: 165_000 }, owner)).toEqual({ status: 'blocked', reason: 'above_mrp' });
  });

  it('allows selling between list price and MRP with no discount', () => {
    expect(decidePrice({ ...base, finalPrice: 155_000 }, salesperson)).toEqual({
      status: 'ok',
      discountPerPair: 0,
      discountPercent: 0,
    });
  });

  it('gives the owner no exemption at the counter: below the floor still needs approval', () => {
    expect(decidePrice({ ...base, finalPrice: 100_000 }, owner)).toMatchObject({
      status: 'needs_approval',
      approver: 'owner',
      reason: 'below_floor',
    });
    expect(decidePrice({ ...base, finalPrice: 125_000 }, owner)).toMatchObject({ approver: 'owner', reason: 'over_limit' });
  });

  it('blocks a negative price', () => {
    expect(decidePrice({ ...base, finalPrice: -1 }, owner)).toEqual({ status: 'blocked', reason: 'negative_price' });
  });
});

describe('canApprove', () => {
  it('lets a manager approve over-limit discounts up to their own limit', () => {
    expect(canApprove(manager, { reason: 'over_limit', discountPercent: 13.33 })).toBe(true);
    expect(canApprove(manager, { reason: 'over_limit', discountPercent: 16.67 })).toBe(false);
  });

  it('keeps below-floor approvals for the owner', () => {
    expect(canApprove(manager, { reason: 'below_floor', discountPercent: 5 })).toBe(false);
    expect(canApprove(owner, { reason: 'below_floor', discountPercent: 40 })).toBe(true);
  });

  it('never lets a salesperson approve', () => {
    expect(canApprove(salesperson, { reason: 'over_limit', discountPercent: 1 })).toBe(false);
  });
});
