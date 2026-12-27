import { useMemo } from 'react';
import { Lightbulb, Plus } from 'lucide-react';
import { suggestFor } from '../../data/find';
import { useData } from '../../data/store';
import type { CartLine } from '../../data/types';
import { formatINR } from '../../domain/money';

/** Polish, insoles and what others bought with these pairs. */
export function ShowToo({ lines, pairs, onAdd }: { lines: readonly CartLine[]; pairs: ReadonlyMap<string, number>; onAdd: (variantId: string) => void }) {
  const bills = useData((s) => s.bills);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const key = lines.map((l) => l.variantId).join(',');
  const show = useMemo(() => suggestFor(key ? key.split(',') : [], bills, designs, variants, pairs), [key, bills, designs, variants, pairs]);
  if (show.length === 0) return null;
  return (
    <section aria-label="Show this too" className="rounded-xl bg-sky-50 p-2.5 text-xs ring-1 ring-sky-200">
      <h3 className="mb-1.5 flex items-center gap-1.5 font-semibold text-sky-950"><Lightbulb size={14} /> Show this too</h3>
      <div className="flex flex-wrap gap-1.5">
        {show.map((v) => (
          <button key={v.id} type="button" onClick={() => onAdd(v.id)} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1.5 text-left font-medium ring-1 ring-sky-200 hover:bg-sky-100">
            <Plus size={13} className="shrink-0" /><span>{designs.find((d) => d.id === v.designId)?.name}{v.size === 'Free' ? '' : ` ${v.size}`}</span> <span className="num">{formatINR(v.listPrice, true)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
