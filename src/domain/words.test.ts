import { expect, it } from 'vitest';
import { amountInWords, numberInWords } from './words';

it('writes whole numbers the Indian way', () => {
  expect(numberInWords(0)).toBe('Zero');
  expect(numberInWords(15)).toBe('Fifteen');
  expect(numberInWords(40)).toBe('Forty');
  expect(numberInWords(100)).toBe('One Hundred');
  expect(numberInWords(1_005)).toBe('One Thousand Five');
  expect(numberInWords(1_00_000)).toBe('One Lakh');
  expect(numberInWords(12_34_567)).toBe('Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven');
  expect(numberInWords(1_00_00_000)).toBe('One Crore');
  expect(numberInWords(123_45_67_890)).toBe('One Hundred Twenty Three Crore Forty Five Lakh Sixty Seven Thousand Eight Hundred Ninety');
  expect(() => numberInWords(1.5)).toThrow();
});
it('writes the amount of a bill, with paise only when there are any', () => {
  expect(amountInWords(2_800_00)).toBe('Rupees Two Thousand Eight Hundred Only');
  expect(amountInWords(1_200_50)).toBe('Rupees One Thousand Two Hundred and Fifty Paise Only');
  expect(amountInWords(99)).toBe('Rupees Zero and Ninety Nine Paise Only');
});
