import type { Paise } from './money';

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const below100 = (n: number): string => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);

/** 1234567 is "Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven". */
export function numberInWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Only whole numbers can be written in words');
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 10_000_000);
  const parts = [
    crore ? `${numberInWords(crore)} Crore` : '',
    ...([[100_000, 100, 'Lakh'], [1000, 100, 'Thousand'], [100, 10, 'Hundred']] as const).map(([size, wrap, name]) => {
      const part = Math.floor(n / size) % wrap;
      return part ? `${below100(part)} ${name}` : '';
    }),
    below100(n % 100),
  ];
  return parts.filter(Boolean).join(' ');
}

/** For a bill: "Rupees One Thousand Two Hundred and Fifty Paise Only". */
export function amountInWords(p: Paise): string {
  const paise = p % 100;
  return `Rupees ${numberInWords(Math.floor(p / 100))}${paise ? ` and ${below100(paise)} Paise` : ''} Only`;
}
