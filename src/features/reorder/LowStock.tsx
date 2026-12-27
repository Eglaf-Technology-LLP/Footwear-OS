import { ReportTable } from '../../components/ReportTable';
import { brandOf, brandsOf } from '../../data/brand';
import { localDay } from '../../data/purchase';
import type { Suggestion } from '../../data/reorder';
import { useData } from '../../data/store';
import type { Batch } from '../../data/types';

/** Sizes with fewer pairs than their minimum, in all places together. */
export function LowStock({ all }: { all: ReadonlyMap<string, Suggestion> }) {
  const { designs, variants, batches } = useData();
  const newest = new Map<string, Batch>();
  for (const b of batches) if (b.lotNo > (newest.get(b.variantId)?.lotNo ?? 0)) newest.set(b.variantId, b);
  const rows = variants.flatMap((v) => {
    const s = all.get(v.id);
    const design = designs.find((d) => d.id === v.designId);
    return s && design && s.min > 0 && s.inStock < s.min ? [{ v, s, design, short: s.min - s.inStock, vendor: newest.get(v.id)?.vendor ?? '' }] : [];
  }).sort((a, b) => b.short - a.short);
  const some = [...all.values()].some((s) => s.min > 0);
  return (
    <ReportTable
      title="Low stock" file={`low-stock-${localDay()}`} rows={rows} keyOf={(r) => r.v.id} subtitle="All places together"
      empty={some ? 'No size is below its minimum.' : 'No minimum is set yet. Set it in What to buy, for every size or one by one.'}
      columns={[
        { head: 'Design', value: (r) => r.design.name }, { head: 'Design no.', value: (r) => r.design.designNo }, ...(brandsOf(designs).length > 0 ? [{ head: 'Brand', value: (r: (typeof rows)[number]) => brandOf(r.design) }] : []), { head: 'Colour', value: (r) => r.v.colour }, { head: 'Size', value: (r) => r.v.size },
        { head: 'In stock', kind: 'number', value: (r) => r.s.inStock, total: true }, { head: 'Minimum', kind: 'number', value: (r) => r.s.min, total: true }, { head: 'Short', kind: 'number', value: (r) => r.short, total: true },
        { head: 'Between places', kind: 'number', value: (r) => r.s.onWay, total: true }, { head: 'Ordered', kind: 'number', value: (r) => r.s.ordered, total: true }, { head: 'Last vendor', value: (r) => r.vendor },
      ]}
    />
  );
}
