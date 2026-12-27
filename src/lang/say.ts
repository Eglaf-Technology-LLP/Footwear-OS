import { useSyncExternalStore } from 'react';

/*
 * The language of this device. The app is written in English; src/lang/jsx-runtime.ts passes every text of a
 * screen through say() at the moment it is drawn. Data, sums, saved papers and messages to customers are never
 * touched. A text without a translation stays English, so nothing can be missing from a screen.
 */

export const LANGUAGES = [
  { id: 'en', name: 'English' },
  { id: 'hi', name: 'हिन्दी' },
  { id: 'gu', name: 'ગુજરાતી' },
] as const;
export type LangId = (typeof LANGUAGES)[number]['id'];
/** English text to its translation. {0}, {1} … stand for what is filled in: "Lot {0} saved". */
export type Words = Record<string, string>;

const KEY = 'fos-lang';
const listeners = new Set<() => void>();
let current: LangId = 'en';
const loaders: Record<Exclude<LangId, 'en'>, () => Promise<{ default: Words }>> = {
  hi: () => import('./hi.json'),
  gu: () => import('./gu.json'),
};

/** loose: only words like "to" and "size" of its own, so it may join names and known words, never a sentence we do not know. */
interface Template { key: string; test: RegExp; order: number[]; sure: string; to: string; loose: boolean }
let exact = new Map<string, string>();
let templates: Template[] = [];
let known = new Map<string, string>();

const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HOLE = /\{(\d+)\}/;
const SMALL = new Set('a an and are at by for from if in is it its not of off on or per the then to up with'.split(' '));
/** A name, a number or a date: no word that starts with a small letter. */
const isName = (s: string) => s.length < 40 && !/(^|[\s(])[a-z]{2}/.test(s);

export function setWords(words: Words): void {
  exact = new Map();
  templates = [];
  known = new Map();
  // "{0} pairs" also teaches "pairs", for a screen that shows the number in a box of its own.
  for (const [key, to] of Object.entries(words)) {
    for (const [edge, other] of [[/^\{\d+\} /, /^\{\d+\} ?/], [/ \{\d+\}$/, / ?\{\d+\}$/]] as const) {
      const rest = key.replace(edge, '');
      if (rest !== key && !HOLE.test(rest) && other.test(to) && !HOLE.test(to.replace(other, ''))) exact.set(rest, to.replace(other, ''));
    }
  }
  for (const [key, to] of Object.entries(words)) {
    const parts = key.split(HOLE); // text, number, text, number, text
    if (parts.length === 1) {
      exact.set(key, to);
      continue;
    }
    const texts = parts.filter((_, i) => i % 2 === 0);
    templates.push({
      key, to, order: parts.filter((_, i) => i % 2 === 1).map(Number),
      test: new RegExp(`^${texts.map((t, i) => (i === 0 ? '' : /^(%| days?\b)/.test(t) ? '([\\d.,\uE000-\uE0C7]+)' : '(.*?)') + plain(t)).join('')}$`, 's'), sure: [...texts].sort((a, b) => b.length - a.length)[0]!,
      loose: texts.join(' ').split(/[^A-Za-z]+/).every((w) => w.length < 5 || SMALL.has(w.toLowerCase())),
    });
  }
  // "Lot {0} saved: {1} pairs" before "{0} pairs".
  const weight = (t: Template) => t.key.replace(/\{\d+\}/g, '').length;
  templates.sort((a, b) => weight(b) - weight(a));
}

/** Null when nothing in it is known. */
function find(text: string, depth: number): string | null {
  // "vendor" inside a sentence is the "Vendor" of a heading.
  const whole = exact.get(text) ?? (/^[a-z]/.test(text) ? exact.get(text[0]!.toUpperCase() + text.slice(1)) : undefined);
  if (whole !== undefined) return whole;
  for (const t of templates) {
    if (!text.includes(t.sure)) continue;
    const m = t.test.exec(text);
    if (!m || m.slice(1).some((x) => /[.?!] [A-Z]|·/.test(x)) || (t.loose && m.slice(1).some((x) => !isName(x) && find(x.trim(), depth + 1) === null))) continue;
    const filled = new Map(t.order.map((n, i) => [n, depth < 3 ? say(m[i + 1]!, depth + 1) : m[i + 1]!]));
    return t.to.replace(/\{(\d+)\}/g, (all, n: string) => filled.get(Number(n)) ?? all);
  }
  // A few facts with dots between, several sentences, or a name before a colon: one at a time.
  for (const between of [/( · |\n)/, /((?<=[.?!]) )/, /((?<=[^\d]): |, )/]) {
    const pieces = text.split(between);
    if (pieces.length < 3) continue;
    let any = false;
    const done = pieces.map((p, i) => {
      const to = i % 2 === 1 ? null : find(p, depth + 1);
      any ||= to !== null;
      return to ?? p;
    });
    return any ? done.join('') : null;
  }
  return null;
}

/** Only when this very text is known. */
export const exactly = (text: string): string | undefined => (language() === 'en' ? undefined : exact.get(text.replace(/\s+/g, ' ').trim()));

export function say(text: string, depth = 0): string {
  if (language() === 'en' || !/[A-Za-z]/.test(text)) return text;
  const before = known.get(text);
  if (before !== undefined) return before;
  const core = text.replace(/\s+/g, ' ').trim();
  const to = exact.get(core) ?? find(text.trim(), depth) ?? find(core, depth);
  const said = to === null ? text : `${/^\s/.test(text) ? ' ' : ''}${to}${/\s$/.test(text) ? ' ' : ''}`;
  if (known.size > 5000) known.clear();
  known.set(text, said);
  return said;
}

export const language = (): LangId => (english ? 'en' : current);

let english = 0;
/** For a paper inside a screen: what is built in here stays English. */
export function inEnglish<T>(build: () => T): T {
  english++;
  try {
    return build();
  } finally {
    english--;
  }
}

export async function setLanguage(id: LangId, keep = true): Promise<void> {
  if (id !== 'en') setWords((await loaders[id]()).default);
  current = id;
  known.clear();
  if (typeof document !== 'undefined') document.documentElement.lang = id;
  try {
    if (keep) localStorage.setItem(KEY, id);
  } catch {
    // Private window: it lasts until the page is closed.
  }
  listeners.forEach((f) => f());
}

/** Before the first screen. Without its words (no internet on the first day) the app opens in English. */
export async function startLanguage(): Promise<void> {
  let id: string | null = null;
  try {
    id = localStorage.getItem(KEY);
  } catch {
    // no storage
  }
  const lang = LANGUAGES.find((l) => l.id === id)?.id ?? 'en';
  const ask = window.confirm.bind(window);
  window.confirm = (message) => ask(say(String(message ?? '')));
  if (lang !== 'en') await setLanguage(lang, false).catch(() => undefined);
}

export const useLanguage = (): LangId => useSyncExternalStore((f) => {
  listeners.add(f);
  return () => listeners.delete(f);
}, language);
