import { describe, expect, it } from 'vitest';
import { toPostBillPayload } from './sync';
import type { Bill } from './types';

const bill = (extra: Partial<Bill>) => ({ id: 'b1', lines: [], payments: [{ mode: 'cash', amount: 60_000 }], ...extra }) as unknown as Bill;
const ctx = { businessId: 'biz', deviceId: 'dev' };

describe('toPostBillPayload', () => {
  it('sends udhaar as a credit bill, not as a payment', () => {
    const p = toPostBillPayload(bill({ customerId: 'c1', payments: [{ mode: 'cash', amount: 60_000 }, { mode: 'credit', amount: 40_000 }] }), ctx);
    expect(p).toMatchObject({ status: 'credit', customer_id: 'c1', payments: [{ mode: 'cash', amount: 60_000 }] });
    expect(toPostBillPayload(bill({}), ctx).status).toBe('paid');
  });

  it('turns the name of an offer into its id', () => {
    expect(toPostBillPayload(bill({ offerName: 'Diwali' }), { ...ctx, offerId: (name) => `id of ${name}` }).offer_id).toBe('id of Diwali');
    expect(toPostBillPayload(bill({}), ctx).offer_id).toBeNull();
  });
});
