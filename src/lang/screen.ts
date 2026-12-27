import { cloneElement, isValidElement } from 'react';
import { exactly, language, say } from './say';

/* Turns the texts of one element into the language of this device, just before React gets it. */

const ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt'] as const;
/** Ready messages and typed text: shown as they will be sent. */
const AS_IT_IS = new Set(['pre', 'textarea', 'script', 'style']);
/** Stands for an icon or a bold word inside a sentence while the sentence is translated. */
const MARK = 0xe000;
const MOST = 200;
const MARKS = /([\uE000-\uE0C7])/;
const OUTSIDE = /^([\uE000-\uE0C7\s]*)(.*?)([\uE000-\uE0C7\s]*)$/s;
const isText = (c: unknown): c is string | number => typeof c === 'string' || typeof c === 'number';

/** ["Lot ", 5, " saved"] is one sentence, and its words may stand in another order in the other language. */
function sentence(list: readonly unknown[]): unknown[] | null {
  const things: unknown[] = [];
  const joined = list.map((c) => {
    if (isText(c)) return String(c);
    if (c === null || c === undefined || typeof c === 'boolean') return '';
    things.push(c);
    return String.fromCharCode(MARK + things.length - 1);
  }).join('');
  // " Open the shift" beside an icon is a text of its own; "{0} shifts" is only tried after it.
  const [, before = '', core = '', after = ''] = OUTSIDE.exec(joined) ?? [];
  const alone = before + after !== '' ? exactly(core) : undefined;
  let said = alone === undefined ? say(joined) : before + alone + after;
  if (said === joined) said = before + say(core) + after;
  if (said === joined) return null;
  const parts = said.split(MARKS).filter((p) => p !== '').map((p) => (MARKS.test(p) ? things[p.charCodeAt(0) - MARK] : p));
  return parts.filter((p) => !isText(p)).length === things.length ? parts : null;
}

function children(list: readonly unknown[]): readonly unknown[] {
  // A fixed key, so that an input keeps its cursor when the words around it change places.
  const kept = list.map((c, i) => (isValidElement(c) && c.key === null ? cloneElement(c, { key: `~${i}` }) : c));
  const whole = kept.length <= MOST && kept.some((c) => typeof c === 'string') ? sentence(kept) : null;
  return whole ?? kept.map((c) => (typeof c === 'string' ? say(c) : c));
}

export function inLanguage(type: unknown, props: Record<string, unknown>, fragment: unknown): Record<string, unknown> {
  if (language() === 'en' || (typeof type !== 'string' && type !== fragment)) return props;
  const next = { ...props };
  // An option without a value is saved by its text, which must stay what it is.
  if (type === 'option' && next.value === undefined && isText(next.children)) next.value = next.children;
  for (const a of ATTRIBUTES) if (typeof next[a] === 'string') next[a] = say(next[a]);
  if (AS_IT_IS.has(String(type))) return next;
  if (typeof next.children === 'string') next.children = say(next.children);
  else if (Array.isArray(next.children)) next.children = children(next.children);
  return next;
}
