/**
 * GST invoice numbers (CGST Rule 46): at most 16 characters, letters, digits, '-' and '/',
 * consecutive, unique within a financial year. Each device gets its own series prefix
 * (for example S1C2 = store 1, counter 2), so bills made offline never clash after sync.
 *
 * Format: PREFIX/FY/SEQ, always exactly 16 characters, e.g. S1C2/2627/000123.
 */

/** Indian financial year label: 1 Apr 2026 – 31 Mar 2027 → "2627". */
export function financialYear(date: Date): string {
  const y = date.getFullYear();
  const start = date.getMonth() >= 3 ? y : y - 1;
  const two = (n: number) => String(n % 100).padStart(2, '0');
  return `${two(start)}${two(start + 1)}`;
}

export const MAX_INVOICE_NUMBER_LENGTH = 16;

export function sequenceDigits(prefix: string): number {
  return MAX_INVOICE_NUMBER_LENGTH - prefix.length - 2 - 4;
}

export function formatBillNumber(prefix: string, fy: string, seq: number): string {
  const p = prefix.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,5}$/.test(p)) {
    throw new Error('Series prefix must be 1-5 letters or digits, e.g. S1C2');
  }
  if (!/^\d{4}$/.test(fy)) throw new Error('Financial year must look like 2627');
  const digits = sequenceDigits(p);
  if (!Number.isInteger(seq) || seq < 1 || seq >= 10 ** digits) {
    throw new Error(`Sequence ${seq} does not fit in ${digits} digits for prefix ${p}`);
  }
  return `${p}/${fy}/${String(seq).padStart(digits, '0')}`;
}
