import { DesignImage } from '../../components/DesignImage';
import { Button } from '../../components/ui';
import { formatINR } from '../../domain/money';
import type { Design, Variant } from '../../data/types';

export const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'mojdi', label: 'Mojdi' },
  { id: 'juti', label: 'Juti' },
  { id: 'kolhapuri', label: 'Kolhapuri' },
  { id: 'sandal', label: 'Sandal' },
  { id: 'kids', label: 'Kids' },
  { id: 'accessory', label: 'Care' },
] as const;

export function ProductGrid({
  designs,
  variantsByDesign,
  pairsByDesign,
  onPick,
  onNone,
  big = false,
}: {
  designs: readonly Design[];
  variantsByDesign: Map<string, Variant[]>;
  pairsByDesign: Map<string, number>;
  onPick: (design: Design) => void;
  /** A pair was asked for that is not in the list at all. */
  onNone: () => void;
  /** Larger pictures for fingers. */
  big?: boolean;
}) {
  if (designs.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-slate-500">
        <p>Nothing matches. Try another word, a colour (kaali, laal) or a size.</p>
        <Button className="mt-3" onClick={onNone}>We do not have it: note it</Button>
      </div>
    );
  }
  return (
    <div className={`grid grid-cols-2 gap-3 ${big ? 'xl:grid-cols-3' : 'sm:grid-cols-3 xl:grid-cols-4'}`}>
      {designs.map((d) => {
        const vs = variantsByDesign.get(d.id) ?? [];
        const prices = vs.map((v) => v.listPrice);
        const min = Math.min(...prices);
        const max = Math.max(...prices);
        const mrp = Math.max(...vs.map((v) => v.mrp));
        const pairs = pairsByDesign.get(d.id) ?? 0;
        return (
          <button
            key={d.id}
            type="button"
            onClick={() => onPick(d)}
            className={`group flex flex-col rounded-2xl bg-white p-2.5 text-left ring-1 ring-slate-200 transition hover:-translate-y-0.5 hover:shadow-md hover:ring-brand-300 ${pairs <= 0 ? 'opacity-60' : ''}`}
          >
            <div className={`shoe-tint flex items-center justify-center rounded-xl ${big ? 'h-40' : 'h-28'}`} style={{ '--shoe': d.colourHex } as React.CSSProperties}>
              <DesignImage design={d} className={big ? 'h-32 w-52' : 'h-20 w-36'} />
            </div>
            <div className="mt-2 line-clamp-1 text-sm font-semibold text-slate-900">{d.name}</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
              <span>{d.designNo}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 capitalize">{d.occasion}</span>
            </div>
            <div className="mt-1.5 flex items-end justify-between">
              <div>
                <div className="num text-lg font-bold text-slate-900">
                  {formatINR(min, true)}
                  {max !== min ? `–${formatINR(max, true)}` : ''}
                </div>
                {mrp > max ? <div className="num text-[11px] text-slate-400 line-through">MRP {formatINR(mrp, true)}</div> : null}
              </div>
              <span
                className={`num rounded-full px-2 py-0.5 text-xs font-medium ${
                  pairs <= 0 ? 'bg-rose-50 text-rose-700' : pairs <= 3 ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {pairs <= 0 ? 'Sold out' : `${pairs} pairs`}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
