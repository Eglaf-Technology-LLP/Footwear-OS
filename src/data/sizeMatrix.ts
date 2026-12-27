import { compareSizes } from '../domain/sizes';
import { matchesWords, parseQuery, searchText } from '../lib/search';
import { brandOf } from './brand';
import type { Batch, Design, Variant } from './types';

/* One design as colour by size, for one place, all together, or place by place. Pairs only, never a cost. */

export interface Cell {
  /** On the shelf, those kept for orders too. */
  pairs: number;
  kept: number;
  /** Sent to this place and not yet received. */
  coming: number;
}
export interface MatrixRow {
  key: string;
  label: string;
  cells: (Cell | null)[];
  total: number;
}
export interface Matrix {
  design: Design;
  sizes: string[];
  rows: MatrixRow[];
  pairs: number;
}
/** By lot, at one place. */
export interface PlaceStock {
  id: string;
  name: string;
  pairs: ReadonlyMap<string, number>;
  kept: ReadonlyMap<string, number>;
  coming: ReadonlyMap<string, number>;
}
export interface Gap {
  variant: Variant;
  /** Free pairs elsewhere. */
  at: { name: string; free: number }[];
}

export function sizeMatrix(design: Design, variants: readonly Variant[], lotsOf: ReadonlyMap<string, readonly Batch[]>, places: readonly PlaceStock[], apart: boolean): Matrix {
  const own = variants.filter((v) => v.designId === design.id);
  const sizes = [...new Set(own.map((v) => v.size))].sort(compareSizes);
  const colours = [...new Set(own.map((v) => v.colour))].sort();
  const cell = (v: Variant, at: readonly PlaceStock[]): Cell => {
    const c = { pairs: 0, kept: 0, coming: 0 };
    for (const b of lotsOf.get(v.id) ?? []) {
      for (const p of at) {
        c.pairs += p.pairs.get(b.id) ?? 0;
        c.kept += p.kept.get(b.id) ?? 0;
        c.coming += p.coming.get(b.id) ?? 0;
      }
    }
    return c;
  };
  const row = (colour: string, at: readonly PlaceStock[], place: string): MatrixRow => {
    const cells = sizes.map((s) => {
      const v = own.find((x) => x.colour === colour && x.size === s);
      return v ? cell(v, at) : null;
    });
    const label = [colours.length > 1 || !place ? colour || 'No colour' : '', place].filter(Boolean).join(', ');
    return { key: `${colour}|${place}`, label, cells, total: cells.reduce((a, c) => a + (c?.pairs ?? 0), 0) };
  };
  const rows = colours.flatMap((c) => (apart ? places.map((p) => row(c, [p], p.name)) : [row(c, places, '')]));
  return { design, sizes, rows, pairs: rows.reduce((a, r) => a + r.total, 0) };
}

/** Sizes with no free pair at this place, that another place can give. */
export function gapsAt(design: Design, variants: readonly Variant[], lotsOf: ReadonlyMap<string, readonly Batch[]>, places: readonly PlaceStock[], here: string, size?: string): Gap[] {
  const free = (v: Variant, p: PlaceStock) => (lotsOf.get(v.id) ?? []).reduce((a, b) => a + (p.pairs.get(b.id) ?? 0) - (p.kept.get(b.id) ?? 0), 0);
  const mine = places.find((p) => p.id === here);
  if (!mine) return [];
  return variants
    .filter((v) => v.designId === design.id && (!size || v.size.toUpperCase() === size) && free(v, mine) <= 0)
    .sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size))
    .flatMap((variant): Gap[] => {
      const at = places.filter((p) => p.id !== here).map((p) => ({ name: p.name, free: free(variant, p) })).filter((x) => x.free > 0);
      return at.length > 0 ? [{ variant, at }] : [];
    });
}

/** Words find the design and colour, a number the size. */
export function findDesigns(designs: readonly Design[], variants: readonly Variant[], query: string): { designs: Design[]; size?: string } {
  const q = parseQuery(query);
  const own = new Map<string, Variant[]>();
  for (const v of variants) own.set(v.designId, [...(own.get(v.designId) ?? []), v]);
  return {
    designs: designs.filter((d) => {
      const vs = own.get(d.id) ?? [];
      return vs.length > 0 && (!q.size || vs.some((v) => v.size.toUpperCase() === q.size))
        && matchesWords(q, searchText([d.name, d.designNo, d.category, d.occasion, d.searchTerms, brandOf(d), ...new Set(vs.map((v) => v.colour))]));
    }),
    ...(q.size ? { size: q.size } : {}),
  };
}
