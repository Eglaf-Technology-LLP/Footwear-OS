import { createElement, isValidElement } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { say, setLanguage, setWords } from './say';
import { inLanguage } from './screen';

const kids = (type: string, props: Record<string, unknown>) => inLanguage(type, props, null).children;

beforeAll(async () => {
  await setLanguage('hi', false);
  setWords({
    Save: 'सेव करें', Cash: 'नकद', Return: 'वापसी',
    'Lot {0} saved: {1} pair{2}': 'लॉट {0} सेव हुआ, {1} जोड़ी',
    '{0} pairs': '{0} जोड़ी', '{0} by {1}': '{1} ने {0}', 'Give {0} to {1} now': '{1} को अभी {0} दें', 'Wrong PIN.': 'PIN गलत है.',
  });
});

describe('say', () => {
  it('fills numbers and names, and leaves out an English plural', () => {
    expect(say('Lot 12 saved: 3 pairs')).toBe('लॉट 12 सेव हुआ, 3 जोड़ी');
    expect(say(' Save ')).toBe(' सेव करें ');
    expect(say('pairs')).toBe('जोड़ी');
  });
  it('translates what is filled in when it is known', () => expect(say('Return by Asha')).toBe('Asha ने वापसी'));
  it('takes sentences and facts one at a time', () => expect(say('Wrong PIN. Something new. · Cash')).toBe('PIN गलत है. Something new. · नकद'));
  it('leaves everything it does not know, and never joins a long sentence by a short pattern', () => {
    expect(say('Mojdi Gold 7')).toBe('Mojdi Gold 7');
    const long = 'The goods which came yesterday were counted twice by somebody who was not on the list';
    expect(say(long)).toBe(long);
  });
});

describe('inLanguage', () => {
  it('puts elements and numbers where the words need them, with fixed keys', () => {
    const a = createElement('b', null, '₹5');
    const got = kids('p', { children: ['Give ', a, ' to ', 'Asha', ' now'] }) as unknown[];
    expect(got[0]).toBe('Asha को अभी ');
    expect(isValidElement(got[1]) && got[1].key).toBe('~1');
    expect(got[2]).toBe(' दें');
  });
  it('sees past an icon', () => {
    const got = kids('button', { children: [createElement('svg'), ' Save'] }) as unknown[];
    expect(got[1]).toBe(' सेव करें');
  });
  it('saves the English text of an option', () => expect(inLanguage('option', { children: 'Cash' }, null)).toEqual({ value: 'Cash', children: 'नकद' }));
  it('does not touch typed text, ready messages, or the input of a component', () => {
    expect(inLanguage('input', { value: 'Cash', placeholder: 'Cash' }, null)).toEqual({ value: 'Cash', placeholder: 'नकद' });
    expect(kids('pre', { children: 'Cash' })).toBe('Cash');
    const props = { children: 'Cash' };
    expect(inLanguage(() => null, props, null)).toBe(props);
  });
  it('gives English back untouched', async () => {
    await setLanguage('en', false);
    const props = { children: ['Lot ', 5] };
    expect(inLanguage('p', props, null)).toBe(props);
    await setLanguage('hi', false);
  });
});
