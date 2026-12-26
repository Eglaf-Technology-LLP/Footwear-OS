/**
 * Money is always a whole number of paise (₹1 = 100 paise).
 * Never calculate with floating rupees: ₹0.1 + ₹0.2 must not become ₹0.30000000000000004.
 */
export type Paise = number;

/** Converts rupees typed by a person (may have decimals) into paise. */
export function rupees(amount: number): Paise {
  return Math.round(amount * 100);
}

export function assertPaise(value: number, label = 'amount'): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a whole number of paise, got ${value}`);
  }
}

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const inrWhole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** ₹12,34,567.00 style (Indian digit grouping). */
export function formatINR(p: Paise, whole = false): string {
  return (whole ? inrWhole : inr).format(p / 100);
}

/** Rounds a bill total to the nearest rupee, half up (₹0.50 goes up). */
export function roundToRupee(p: Paise): { rounded: Paise; roundOff: Paise } {
  const rounded = Math.floor((p + 50) / 100) * 100;
  return { rounded, roundOff: rounded - p };
}

/**
 * Splits `total` paise across items in proportion to `weights` so the parts always add
 * up to exactly `total` (largest-remainder method). Used to spread a bill-level discount.
 */
export function allocate(total: Paise, weights: readonly number[]): Paise[] {
  assertPaise(total, 'total');
  if (weights.length === 0) return [];
  if (weights.some((w) => w < 0 || !Number.isFinite(w))) {
    throw new Error('weights must be finite and non-negative');
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  const effective = sum > 0 ? weights : weights.map(() => 1);
  const effectiveSum = sum > 0 ? sum : weights.length;

  const raw = effective.map((w) => (total * w) / effectiveSum);
  const parts = raw.map((r) => Math.floor(r));
  let remainder = total - parts.reduce((a, b) => a + b, 0);

  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (remainder <= 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
    remainder -= 1;
  }
  return parts;
}
