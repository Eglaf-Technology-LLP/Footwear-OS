import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain script, also run by hand
import { texts } from '../../scripts/words.mjs';
import gu from './gu.json';
import hi from './hi.json';

const holes = (s: string): string[] => (s.match(/\{\d+\}/g) ?? []).sort();
const LETTERS = { hi: /[\u0900-\u097f]/, gu: /[\u0a80-\u0aff]/ };
/** Said the same in every language: names of files, keys and short forms. */
const SAME = /^[^a-z]*$|^(Excel|WhatsApp|Footwear OS)$|\{0\}$|^(Alt|Ctrl|Shift|Esc|Enter|Backspace|Space)\b/;

/** Names of goods, print rules, and messages that a customer reads. */
const ENGLISH = /^(Mojdi|Kolhapuri|Velvet wedding mojdi|Maroon)$|^size: |^(We have your order|Your (pairs are kept|order is)|The time to keep your|Thank you!|Namaste |your order of bill|To pay at the door)/;

describe('the Hindi and Gujarati words', () => {
  it('have the same texts', () => expect(Object.keys(gu).sort()).toEqual(Object.keys(hi).sort()));
  it.each([['hi', hi], ['gu', gu]] as const)('%s fills in every number and name, in its own letters', (id, words) => {
    const bad = Object.entries(words).filter(([en, to]) => {
      // A plural that English glues to a word may be left out: "pair{1}".
      const must = holes(en.replace(/(?<=[A-Za-z])\{\d+\}/g, ''));
      const got = holes(to);
      return new Set(got).size !== got.length || must.some((h) => !got.some((g) => g === h)) || got.some((h) => !en.includes(h)) || (!LETTERS[id].test(to) && en !== to && !/^\{0\}, \{1\}$/.test(to));
    });
    expect(bad).toEqual([]);
  });
  it('are there for every text of the counter and its staff', () => {
    const where = ['App.tsx', 'modules.ts', 'components', ...['counter', 'shift', 'bills', 'returns', 'missed', 'repairs', 'stock', 'count', 'stockin', 'tags', 'transfers', 'menu', 'orders', 'online', 'quotes', 'customers', 'vouchers', 'deliveries', 'watch', 'display'].map((f) => `features/${f}`)];
    const missing = [...(texts(where.map((f) => `src/${f}`)) as Map<string, string[]>).keys()].filter((t) => !(t in hi) && !SAME.test(t) && !ENGLISH.test(t));
    expect(missing).toEqual([]);
  });
});
