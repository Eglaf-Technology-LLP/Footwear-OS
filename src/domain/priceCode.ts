/**
 * The traditional shop "price code": a 10-letter word with no repeated letter stands for the
 * digits 1,2,3,4,5,6,7,8,9,0. With BLACKHORSE, ₹450 prints as CKE, so senior staff can read the
 * floor price on the tag while customers cannot.
 */
export function validateCodeWord(word: string): string | null {
  const w = word.trim().toUpperCase();
  if (!/^[A-Z]{10}$/.test(w)) return 'Code word must be exactly 10 letters (A-Z).';
  if (new Set(w).size !== 10) return 'Code word letters must not repeat.';
  return null;
}

function normalised(word: string): string {
  const error = validateCodeWord(word);
  if (error) throw new Error(error);
  return word.trim().toUpperCase();
}

export function encodePriceCode(rupees: number, word: string): string {
  const w = normalised(word);
  if (!Number.isInteger(rupees) || rupees < 0) {
    throw new Error('Price code needs a whole, non-negative number of rupees');
  }
  return String(rupees)
    .split('')
    .map((d) => w.charAt(d === '0' ? 9 : Number(d) - 1))
    .join('');
}

export function decodePriceCode(code: string, word: string): number {
  const w = normalised(word);
  const letters = code.trim().toUpperCase();
  if (letters.length === 0) throw new Error('Empty price code');
  const digits = letters.split('').map((ch) => {
    const i = w.indexOf(ch);
    if (i < 0) throw new Error(`Letter ${ch} is not in the code word`);
    return i === 9 ? '0' : String(i + 1);
  });
  return Number(digits.join(''));
}
