import type { LiveModule } from './types';

/** Always here: brand is searched at the counter too, also without internet. */
export const brands: LiveModule<{ id: string; brand: string }[]> = {
  name: 'brands', counter: [], office: [], fn: 'live_brands', always: true,
  fill(rows, _snapshot, state) {
    const of = new Map(rows.map((r) => [r.id, r.brand]));
    // A design saved here and not sent yet has its own, newer brand.
    return { designs: state.designs.map((d) => (d.brand !== undefined || !of.has(d.id) ? d : { ...d, brand: of.get(d.id)! })) };
  },
};
