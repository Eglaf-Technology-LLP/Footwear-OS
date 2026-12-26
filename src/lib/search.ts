/**
 * Hinglish search: staff type "mojdi kaali 8" or "jutti laal" and find the right pairs.
 * Words are mapped to one canonical form; a number (or kids size like 12c) filters by size.
 */
const SYNONYMS: Record<string, string> = {
  kaala: 'black', kala: 'black', kaali: 'black', kali: 'black',
  laal: 'red', lal: 'red',
  safed: 'white', safaid: 'white',
  neela: 'blue', nila: 'blue', neeli: 'blue',
  hara: 'green', hari: 'green',
  peela: 'yellow', pila: 'yellow', peeli: 'yellow',
  sunehri: 'golden', sunehra: 'golden', gold: 'golden',
  mehroon: 'maroon', maroon: 'maroon',
  bhura: 'brown', bhuri: 'brown', bhoora: 'brown',
  gulabi: 'pink',
  mojari: 'mojdi', mojri: 'mojdi', mojadi: 'mojdi', mojdis: 'mojdi', mojaris: 'mojdi',
  jutti: 'juti', jooti: 'juti', juttis: 'juti', jootis: 'juti', jutis: 'juti',
  chappals: 'chappal', chapal: 'chappal',
  kolapuri: 'kolhapuri',
  sandle: 'sandal', sandals: 'sandal', sandles: 'sandal',
  bacche: 'kids', bachon: 'kids', bachche: 'kids', baccha: 'kids', children: 'kids',
  shaadi: 'wedding', shadi: 'wedding', dulha: 'wedding',
};

export function normaliseWord(word: string): string {
  const w = word.toLowerCase();
  return SYNONYMS[w] ?? w;
}

export interface SearchQuery {
  words: string[];
  size?: string;
}

export function parseQuery(query: string): SearchQuery {
  const tokens = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const words: string[] = [];
  let size: string | undefined;
  for (const t of tokens) {
    if (/^\d{1,2}c?$/.test(t)) size = t.toUpperCase();
    else words.push(normaliseWord(t));
  }
  return size ? { words, size } : { words };
}

/** Builds the text a design is matched against, with every word also in canonical form. */
export function searchText(parts: readonly string[]): string {
  const raw = parts.join(' ').toLowerCase();
  const canonical = raw.split(/[\s,()]+/).filter(Boolean).map(normaliseWord).join(' ');
  return `${raw} ${canonical}`;
}

export function matchesWords(query: SearchQuery, text: string): boolean {
  return query.words.every((w) => text.includes(w));
}
