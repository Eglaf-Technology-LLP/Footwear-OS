/**
 * Barcode printed on our own tags: 12 digits = 6-digit variant number + 5-digit lot number +
 * a Luhn check digit. All digits, so Code 128 (set C) prints it small enough for a 50 × 25 mm
 * tag, and the check digit rejects a mistyped or misread code.
 *
 * The lot number belongs to the purchase (every pair received in one purchase shares it), and
 * variant + lot identify the batch, so its cost and floor price, exactly. Numbering lots per
 * purchase instead of per batch keeps 5 digits enough for decades of purchases.
 */
export function luhnCheckDigit(payload: string): number {
  if (!/^\d+$/.test(payload)) throw new Error('Luhn payload must be digits');
  let sum = 0;
  const digits = payload.split('').reverse();
  digits.forEach((ch, i) => {
    let d = Number(ch);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  });
  return (10 - (sum % 10)) % 10;
}

export function makeTagCode(variantNo: number, lotNo: number): string {
  if (!Number.isInteger(variantNo) || variantNo < 1 || variantNo > 999_999) {
    throw new Error('variantNo must be 1-999999');
  }
  if (!Number.isInteger(lotNo) || lotNo < 1 || lotNo > 99_999) {
    throw new Error('lotNo must be 1-99999');
  }
  const payload = String(variantNo).padStart(6, '0') + String(lotNo).padStart(5, '0');
  return payload + String(luhnCheckDigit(payload));
}

export function parseTagCode(raw: string): { variantNo: number; lotNo: number } | null {
  const code = raw.trim();
  if (!/^\d{12}$/.test(code)) return null;
  const payload = code.slice(0, 11);
  if (String(luhnCheckDigit(payload)) !== code.charAt(11)) return null;
  return { variantNo: Number(code.slice(0, 6)), lotNo: Number(code.slice(6, 11)) };
}
