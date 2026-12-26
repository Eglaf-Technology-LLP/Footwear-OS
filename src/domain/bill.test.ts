import { describe, expect, it } from 'vitest';
import { computeBill, type BillLineInput } from './bill';
import { FOOTWEAR_SLAB_2025 } from './gst';

const weddingMojdi: BillLineInput = {
  key: 'L1',
  qty: 1,
  listPrice: 320_000, // ₹3,200
  unitPrice: 320_000,
  floorPrice: 260_000,
  landedCost: 180_000,
  taxRule: FOOTWEAR_SLAB_2025,
};

const retail = { billDiscount: 0, mode: 'inclusive' as const, interState: false, composition: false };

describe('computeBill', () => {
  it('charges 18% on a ₹3,200 pair and shows the real margin from the batch cost', () => {
    const bill = computeBill([weddingMojdi], retail);
    expect(bill.lines[0]).toMatchObject({ rate: 18, taxable: 271_186, tax: 48_814, gross: 320_000 });
    expect(bill.total).toBe(320_000);
    expect(bill.roundOff).toBe(0);
    expect(bill.profit).toBe(91_186);
    expect(bill.cgst + bill.sgst).toBe(48_814);
  });

  it('drops the pair to 5% when a bill discount brings it to ₹2,600 inclusive', () => {
    const bill = computeBill([weddingMojdi], { ...retail, billDiscount: 60_000 });
    expect(bill.lines[0]).toMatchObject({ rate: 5, lineNet: 260_000, taxable: 247_619, tax: 12_381 });
    expect(bill.linesBelowFloor).toEqual([]);
  });

  it('flags a line that the bill discount pushes below its floor price', () => {
    const line = { ...weddingMojdi, unitPrice: 270_000 };
    const bill = computeBill([line], { ...retail, billDiscount: 20_000 });
    expect(bill.linesBelowFloor).toEqual(['L1']);
  });

  it('spreads a bill discount across lines so the shares add up exactly', () => {
    const a = { ...weddingMojdi, key: 'A', listPrice: 100_000, unitPrice: 100_000, floorPrice: 0, landedCost: 0 };
    const b = { ...weddingMojdi, key: 'B', listPrice: 300_000, unitPrice: 300_000, floorPrice: 0, landedCost: 0 };
    const bill = computeBill([a, b], { ...retail, billDiscount: 10_001 });
    expect(bill.lines.map((l) => l.billDiscountShare)).toEqual([2_500, 7_501]);
  });

  it('rounds the total to the nearest rupee and shows the round-off', () => {
    const polish: BillLineInput = {
      key: 'P',
      qty: 1,
      listPrice: 84_700,
      unitPrice: 84_700,
      floorPrice: 0,
      landedCost: 0,
      taxRule: { kind: 'fixed', rate: 18 },
    };
    const bill = computeBill([polish], { ...retail, mode: 'exclusive' });
    expect(bill.grossBeforeRound).toBe(99_946);
    expect(bill.total).toBe(99_900);
    expect(bill.roundOff).toBe(-46);
  });

  it('charges IGST for an inter-state wholesale bill', () => {
    const bill = computeBill([weddingMojdi], { ...retail, interState: true });
    expect(bill.igst).toBe(bill.tax);
    expect(bill.cgst).toBe(0);
  });

  it('issues a bill of supply with no tax for a composition firm', () => {
    const bill = computeBill([weddingMojdi], { ...retail, composition: true });
    expect(bill.docType).toBe('bill_of_supply');
    expect(bill.tax).toBe(0);
    expect(bill.taxable).toBe(320_000);
    expect(bill.byRate).toEqual([]);
  });

  it('refuses a bill discount larger than the bill', () => {
    expect(() => computeBill([weddingMojdi], { ...retail, billDiscount: 320_001 })).toThrow();
  });
});
