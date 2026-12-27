import { formatINR, type Paise } from '../domain/money';
import { normaliseSize } from '../domain/sizes';
import { uid } from '../lib/util';
import { parseRupees, type ReceiveLine, type StockData } from './purchase';
import { sameBrand } from './brands';
import type { Design, Settings, ShoeStyle, Variant } from './types';

/*
 * Stock from an Excel or CSV file. The file is read as text; every row is checked in plain words before
 * anything is saved, and the chosen rows become one lot. No React and no storage here.
 */

export type Column = 'designNo' | 'name' | 'category' | 'colour' | 'size' | 'pairs' | 'cost' | 'list' | 'mrp' | 'floor' | 'hsn' | 'brand';
/** The first name is the one in the template. The others are how people write it. */
const HEADS: Record<Column, readonly string[]> = {
  designNo: ['Design no.', 'design no', 'design number', 'article', 'article no', 'art no', 'style no', 'sku', 'item code', 'code'],
  name: ['Design name', 'name', 'design', 'item', 'item name', 'product', 'product name', 'description'],
  category: ['Category', 'type', 'group'],
  colour: ['Colour', 'color', 'shade'],
  size: ['Size', 'uk size'],
  pairs: ['Pairs', 'qty', 'quantity', 'stock', 'opening stock', 'pcs', 'nos'],
  cost: ['Cost', 'cost price', 'purchase price', 'purchase rate', 'rate', 'cp', 'cost per pair'],
  list: ['Selling price', 'sale price', 'sales price', 'price', 'sp', 'retail price', 'sale rate'],
  mrp: ['MRP', 'm r p'],
  floor: ['Floor price', 'floor', 'lowest price', 'minimum price', 'min price'],
  hsn: ['HSN', 'hsn code'],
  brand: ['Brand', 'brand name', 'company', 'make'],
};
const NEEDED: readonly Column[] = ['designNo', 'size', 'pairs', 'cost', 'list', 'mrp'];
export const headOf = (c: Column): string => HEADS[c][0]!;
export const MAX_ROWS = 3000;

export const TEMPLATE: string[][] = [
  (Object.keys(HEADS) as Column[]).map(headOf),
  ['MJ-201', 'Velvet mojdi', 'Mojdi', 'Maroon', '8', '5', '600', '1000', '1200', '800', '6405', ''],
  ['MJ-201', 'Velvet mojdi', 'Mojdi', 'Maroon', '9', '4', '600', '1000', '1200', '800', '6405', ''],
];

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Finds the row with the headings in the first 10 rows. Null when there is none. */
export function findColumns<C extends string>(rows: readonly (readonly string[])[], heads: Record<C, readonly string[]>, needed: readonly C[]): { row: number; at: Partial<Record<C, number>>; missing: C[] } | null {
  let best: { row: number; at: Partial<Record<C, number>>; missing: C[] } | null = null;
  let most = 1;
  for (const [row, cells] of rows.slice(0, 10).entries()) {
    const words = cells.map(plain);
    const at: Partial<Record<C, number>> = {};
    let n = 0;
    for (const c of Object.keys(heads) as C[]) {
      // The first name that is there wins, so "Design no." is not taken for "Design".
      const i = heads[c].map((h) => words.indexOf(plain(h))).find((x) => x >= 0);
      if (i === undefined || Object.values(at).includes(i)) continue;
      at[c] = i;
      n += 1;
    }
    if (n > most) {
      most = n;
      best = { row, at, missing: needed.filter((c) => at[c] === undefined) };
    }
  }
  return best;
}

export interface ImportRow {
  /** Row number as Excel shows it. */
  row: number;
  designNo: string;
  name: string;
  brand: string;
  colour: string;
  size: string;
  pairs: number;
  cost: Paise | null;
  list: Paise | null;
  mrp: Paise | null;
  floor: Paise | null;
  isNew: boolean;
  errors: string[];
  warnings: string[];
}
export interface ImportCheck {
  /** Something about the whole file. */
  error: string | null;
  rows: ImportRow[];
}
/** What a new design starts with in its category; from features/stockin/catalog.ts. */
export interface CategoryStart { id: ShoeStyle; label: string; hsn: string; taxClass: string }

interface Read extends ImportRow {
  category: string;
  hsn: string;
}

/** left: row numbers that are left out; they are not compared with the others. */
export function checkImport(rows: readonly (readonly string[])[], data: Pick<StockData, 'designs' | 'variants'>, categories: readonly CategoryStart[], left: ReadonlySet<number> = new Set()): ImportCheck {
  const found = findColumns(rows, HEADS, NEEDED);
  if (!found) return { error: 'No headings were found. Use the template: the first row must have Design no., Size, Pairs, Cost, Selling price and MRP.', rows: [] };
  if (found.missing.length > 0) return { error: `These columns are missing: ${found.missing.map(headOf).join(', ')}`, rows: [] };
  const cell = (r: readonly string[], c: Column) => (found.at[c] === undefined ? '' : (r[found.at[c]] ?? '').trim());
  const filled = rows.map((r, i) => ({ r, row: i + 1 })).slice(found.row + 1).filter((x) => x.r.some((c) => c.trim() !== ''));
  if (filled.length === 0) return { error: 'There are no rows under the headings', rows: [] };
  if (filled.length > MAX_ROWS) return { error: `The file has ${filled.length} rows. Bring in at most ${MAX_ROWS} at a time.`, rows: [] };

  const designs = new Map(data.designs.map((d) => [d.designNo.toLowerCase(), d]));
  const variants = new Map<string, Variant>();
  const colours = new Map<string, string>();
  for (const v of data.variants) {
    variants.set(`${v.designId}|${v.size.toLowerCase()}|${v.colour.toLowerCase()}`, v);
    colours.set(`${v.designId}|${v.colour.toLowerCase()}`, v.colour);
  }
  const fresh = new Map<string, { row: number; name: string; category: string; brand: string }>();
  const seen = new Map<string, number>();
  // One spelling of a brand: the one in the shop, else the first in the file.
  const spelled = new Map<string, string>();
  const spelling = (typed: string): string => {
    const key = typed.toLowerCase().replace(/\s+/g, ' ');
    if (!spelled.has(key)) spelled.set(key, sameBrand(typed, data.designs));
    return spelled.get(key)!;
  };
  const out = filled.map(({ r, row }): Read => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const designNo = cell(r, 'designNo').toUpperCase();
    const design = designs.get(designNo.toLowerCase());
    const size = normaliseSize(cell(r, 'size'));
    const typed = cell(r, 'colour').replace(/\s+/g, ' ');
    const colour = (design && colours.get(`${design.id}|${typed.toLowerCase()}`)) ?? typed;
    const name = cell(r, 'name').replace(/\s+/g, ' ');
    const word = plain(cell(r, 'category'));
    const category = categories.find((c) => plain(c.id) === word || plain(c.label) === word || (word !== '' && plain(c.label).split(' ')[0] === word));
    const hsn = cell(r, 'hsn');
    const brand = spelling(cell(r, 'brand'));
    const amount = (c: Column, label: string): Paise | null => {
      const text = cell(r, c);
      const n = parseRupees(text);
      if (n === null) errors.push(text === '' ? `${label} is empty` : `${label} "${text}" is not an amount`);
      return n;
    };

    if (!designNo) errors.push('Design no. is empty');
    if (!size) errors.push('Size is empty');
    else if (size.length > 10) errors.push(`Size "${size}" is too long`);
    const text = cell(r, 'pairs').replace(/\.0+$/, '');
    const pairs = /^\d{1,4}$/.test(text) ? Number(text) : 0;
    if (text === '') errors.push('Pairs is empty');
    else if (pairs === 0) errors.push(/^0+$/.test(text) ? 'Pairs is 0. Leave this row out.' : `Pairs "${text}" is not a whole number up to 9999`);
    const cost = amount('cost', 'Cost');
    const list = amount('list', 'Selling price');
    const mrp = amount('mrp', 'MRP');
    // Not typed: nobody may sell below the selling price without asking.
    const floor = cell(r, 'floor') === '' ? list : amount('floor', 'Floor price');
    if (list === 0) errors.push('Selling price is 0');
    if (list && mrp !== null && list > mrp) errors.push(`Selling price ${formatINR(list)} is above the MRP ${formatINR(mrp)}`);
    if (list && floor !== null && floor > list) errors.push(`Floor price ${formatINR(floor)} is above the selling price`);
    if (cost !== null && list && cost >= list) warnings.push('The cost is not below the selling price');

    if (design) {
      if (name && plain(name) !== plain(design.name)) warnings.push(`${designNo} is "${design.name}" in the shop; that name stays`);
      if (brand && plain(brand) !== plain(design.brand ?? '')) warnings.push(design.brand?.trim() ? `${designNo} is of the brand "${design.brand.trim()}" in the shop; that brand stays` : `${designNo} has no brand in the shop. Add it in Stock, under Change.`);
      const v = variants.get(`${design.id}|${size.toLowerCase()}|${colour.toLowerCase()}`);
      if (v && list && v.listPrice !== list) warnings.push(`Selling price changes from ${formatINR(v.listPrice)}, for older lots too`);
    } else if (designNo && !left.has(row)) {
      const first = fresh.get(designNo);
      if (!first) {
        if (!name) errors.push('A new design needs its name');
        if (!category) errors.push(word ? `Category "${cell(r, 'category')}" is not known. Use ${categories.map((c) => c.label).join(', ')}.` : `A new design needs its category: ${categories.map((c) => c.label).join(', ')}`);
        if (hsn && !/^\d{4,8}$/.test(hsn)) errors.push('HSN must be 4 to 8 digits');
        fresh.set(designNo, { row, name, category: category?.id ?? '', brand });
      } else {
        if (name && plain(name) !== plain(first.name)) errors.push(`${designNo} has another name in row ${first.row}`);
        if (category && category.id !== first.category) errors.push(`${designNo} has another category in row ${first.row}`);
        if (brand && first.brand && plain(brand) !== plain(first.brand)) errors.push(`${designNo} has another brand in row ${first.row}`);
        first.brand ||= brand;
      }
    }
    if (designNo && size && !left.has(row)) {
      const key = `${designNo}|${size}|${colour}`.toLowerCase();
      const before = seen.get(key);
      if (before) errors.push(`The same design, colour and size is in row ${before}`);
      else seen.set(key, row);
    }
    return { row, designNo, name: design?.name ?? (name || (fresh.get(designNo)?.name ?? '')), brand: design ? design.brand?.trim() || '' : brand, colour, size, pairs, cost, list, mrp, floor, isNew: !design, errors, warnings, category: category?.id ?? '', hsn };
  });
  return { error: null, rows: out };
}

/** The new designs and the lines of the lot. Throws when a chosen row is not right. */
export function planImport(rows: readonly ImportRow[], left: ReadonlySet<number>, data: Pick<StockData, 'designs'>, categories: readonly CategoryStart[], settings: Settings, colourHex: (name: string) => string): { designs: Design[]; lines: ReceiveLine[] } {
  const chosen = (rows as readonly Read[]).filter((r) => !left.has(r.row));
  if (chosen.length === 0) throw new Error('No row is chosen');
  const wrong = chosen.filter((r) => r.errors.length > 0);
  if (wrong.length > 0) throw new Error(`Correct ${wrong.length === 1 ? `row ${wrong[0]!.row}` : `${wrong.length} rows`} in the file, or leave ${wrong.length === 1 ? 'it' : 'them'} out`);
  const ids = new Map(data.designs.map((d) => [d.designNo.toLowerCase(), d.id]));
  const designs: Design[] = [];
  // Typed in one row of the design, it counts for the design.
  const brands = new Map<string, string>();
  for (const r of chosen) if (r.brand && !brands.has(r.designNo)) brands.set(r.designNo, r.brand);
  const lines = chosen.map((r): ReceiveLine => {
    let designId = ids.get(r.designNo.toLowerCase());
    if (!designId) {
      const c = categories.find((x) => x.id === r.category);
      if (!c || !r.name) throw new Error(`Row ${r.row}: a new design needs its name and category`);
      designId = uid();
      ids.set(r.designNo.toLowerCase(), designId);
      const brand = brands.get(r.designNo);
      const design: Design = {
        id: designId, designNo: r.designNo, name: r.name, category: c.id, occasion: 'daily', style: c.id, colourHex: colourHex(r.colour), accentHex: '#fde68a',
        taxClass: settings.taxClasses[c.taxClass] ? c.taxClass : 'footwear', hsn: r.hsn || c.hsn, searchTerms: '', ...(brand ? { brand } : {}),
      };
      designs.push(design);
    }
    return { designId, size: r.size, colour: r.colour, qty: r.pairs, unitCost: r.cost!, listPrice: r.list!, mrp: r.mrp!, floorPrice: r.floor! };
  });
  return { designs, lines };
}
