import { describe, expect, it } from 'vitest';
import { FOOTWEAR_SLAB_2025, pickRate, splitTax, summarizeByRate, taxForLine } from './gst';

const slab = FOOTWEAR_SLAB_2025;

describe('footwear GST slab (₹2,500 per pair)', () => {
  it('uses 5% up to ₹2,500 per pair and 18% above, for exclusive prices', () => {
    expect(pickRate(slab, 250_000, 1, 'exclusive')).toBe(5);
    expect(pickRate(slab, 250_001, 1, 'exclusive')).toBe(18);
  });

  it('tests tax-inclusive prices at the low rate first: up to ₹2,625 stays 5%', () => {
    expect(pickRate(slab, 262_500, 1, 'inclusive')).toBe(5);
    expect(pickRate(slab, 262_501, 1, 'inclusive')).toBe(18);
  });

  it('tests per pair, not per line', () => {
    expect(pickRate(slab, 525_000, 2, 'inclusive')).toBe(5);
    expect(pickRate(slab, 525_001, 2, 'inclusive')).toBe(18);
  });

  it('applies the slab after an invoice discount (₹3,000 pair with ₹500 off is 5%)', () => {
    expect(pickRate(slab, 300_000 - 50_000, 1, 'exclusive')).toBe(5);
  });

  it('returns the fixed rate for non-footwear items', () => {
    expect(pickRate({ kind: 'fixed', rate: 12 }, 999_999, 1, 'inclusive')).toBe(12);
  });

  it('rejects a non-positive quantity', () => {
    expect(() => pickRate(slab, 1000, 0, 'inclusive')).toThrow();
  });
});

describe('line tax', () => {
  it('backs tax out of an inclusive price', () => {
    expect(taxForLine(105_000, 5, 'inclusive')).toEqual({ rate: 5, taxable: 100_000, tax: 5_000, gross: 105_000 });
  });

  it('adds tax on top of an exclusive price', () => {
    expect(taxForLine(100_000, 18, 'exclusive')).toEqual({ rate: 18, taxable: 100_000, tax: 18_000, gross: 118_000 });
  });
});

describe('tax split and summary', () => {
  it('splits intra-state tax into CGST and SGST that add back to the total', () => {
    expect(splitTax(5_001, false)).toEqual({ cgst: 2_501, sgst: 2_500, igst: 0 });
  });

  it('charges IGST on inter-state supply', () => {
    expect(splitTax(5_001, true)).toEqual({ cgst: 0, sgst: 0, igst: 5_001 });
  });

  it('groups lines by rate for the bill summary', () => {
    const summary = summarizeByRate(
      [
        { rate: 18, taxable: 1000, tax: 180, gross: 1180 },
        { rate: 5, taxable: 2000, tax: 100, gross: 2100 },
        { rate: 5, taxable: 1000, tax: 50, gross: 1050 },
      ],
      false,
    );
    expect(summary).toEqual([
      { rate: 5, taxable: 3000, tax: 150, cgst: 75, sgst: 75, igst: 0 },
      { rate: 18, taxable: 1000, tax: 180, cgst: 90, sgst: 90, igst: 0 },
    ]);
  });
});
