import { describe, expect, it } from 'vitest';
import { decodePriceCode, encodePriceCode, validateCodeWord } from './priceCode';
import { makeTagCode, parseTagCode } from './tagCode';
import { financialYear, formatBillNumber } from './billNumber';

describe('secret price code', () => {
  it('encodes ₹450 as CKE with BLACKHORSE and decodes it back', () => {
    expect(encodePriceCode(450, 'BLACKHORSE')).toBe('CKE');
    expect(decodePriceCode('CKE', 'blackhorse')).toBe(450);
    expect(encodePriceCode(1200, 'BLACKHORSE')).toBe('BLEE');
  });

  it('rejects words that are not 10 distinct letters', () => {
    expect(validateCodeWord('BLACKHORSE')).toBeNull();
    expect(validateCodeWord('BLACKHORSES')).not.toBeNull();
    expect(validateCodeWord('BLACKHORSB')).not.toBeNull();
    expect(() => encodePriceCode(10, 'SHORT')).toThrow();
  });

  it('rejects letters outside the word when decoding', () => {
    expect(() => decodePriceCode('CKZ', 'BLACKHORSE')).toThrow();
  });
});

describe('tag barcode', () => {
  it('builds a 12-digit code with a Luhn check digit', () => {
    expect(makeTagCode(1024, 17)).toBe('001024000174');
    expect(parseTagCode('001024000174')).toEqual({ variantNo: 1024, lotNo: 17 });
  });

  it('rejects a misread digit and malformed input', () => {
    expect(parseTagCode('001025000174')).toBeNull();
    expect(parseTagCode('00102400017')).toBeNull();
    expect(parseTagCode('abc')).toBeNull();
  });

  it('rejects numbers that do not fit', () => {
    expect(() => makeTagCode(0, 1)).toThrow();
    expect(() => makeTagCode(1, 100_000)).toThrow();
  });
});

describe('GST bill numbers', () => {
  it('uses the Indian financial year (April to March)', () => {
    expect(financialYear(new Date(2026, 11, 27))).toBe('2627');
    expect(financialYear(new Date(2027, 2, 31))).toBe('2627');
    expect(financialYear(new Date(2027, 3, 1))).toBe('2728');
    expect(financialYear(new Date(2026, 2, 31))).toBe('2526');
  });

  it('formats a 16-character number per device series', () => {
    const n = formatBillNumber('S1C2', '2627', 123);
    expect(n).toBe('S1C2/2627/000123');
    expect(n).toHaveLength(16);
    expect(formatBillNumber('abcde', '2627', 1)).toBe('ABCDE/2627/00001');
  });

  it('refuses numbers that would break the GST format', () => {
    expect(() => formatBillNumber('ABCDEF', '2627', 1)).toThrow();
    expect(() => formatBillNumber('S1-C2', '2627', 1)).toThrow();
    expect(() => formatBillNumber('S1C2', '2627', 0)).toThrow();
    expect(() => formatBillNumber('S1C2', '2627', 1_000_000)).toThrow();
  });
});
