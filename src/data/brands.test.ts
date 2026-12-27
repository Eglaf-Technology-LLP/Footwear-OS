import { expect, it } from 'vitest';
import { brandsOf, sameBrand } from './brands';

it('keeps one spelling of a brand', () => {
  const designs = [{ brand: 'Red Chief' }, { brand: 'Bata' }, { brand: ' ' }, {}, { brand: 'Bata' }];
  expect(brandsOf(designs)).toEqual(['Bata', 'Red Chief']);
  expect(sameBrand('  red   CHIEF ', designs)).toBe('Red Chief');
  expect(sameBrand('Paragon', designs)).toBe('Paragon');
  expect(sameBrand('  ', designs)).toBe('');
});
