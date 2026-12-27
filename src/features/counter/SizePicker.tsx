import { useState } from 'react';
import { Button, Modal } from '../../components/ui';
import { DesignImage } from '../../components/DesignImage';
import type { Place } from '../../data/care';
import { useTrials } from '../../data/counterWork';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import type { Design, Variant } from '../../data/types';

/** Second tap of the untagged sale: pick the size; the oldest lot is taken automatically. */
export function SizePicker({
  design,
  variants,
  pairsByVariant,
  highlightSize,
  onPick,
  onMissing,
  onShow,
  elsewhere,
  similar,
  onClose,
}: {
  design: Design;
  variants: readonly Variant[];
  pairsByVariant: Map<string, number>;
  highlightSize?: string | undefined;
  onPick: (variant: Variant) => void;
  /** A size with no pairs, or with nothing given: a size that is not in the list. */
  onMissing: (variant?: Variant) => void;
  /** Taken out of its box to show, not billed yet. */
  onShow: (variant: Variant) => void;
  /** Where else this size is free. */
  elsewhere: (variantId: string) => Place[];
  /** Other designs that have the wanted size here, when this one has not. */
  similar: readonly Variant[];
  onClose: () => void;
}) {
  const designs = useData((s) => s.designs);
  const locations = useData((s) => s.locations);
  const out = useTrials((s) => s.items);
  const [showing, setShowing] = useState(false);
  const colours = [...new Set(variants.map((v) => v.colour))].filter(Boolean);
  return (
    <Modal title="Pick the size" onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-16 w-24 items-center justify-center rounded-xl bg-slate-50">
          <DesignImage design={design} className="h-14 w-24" />
        </div>
        <div>
          <div className="font-semibold">{design.name}</div>
          <div className="text-sm text-slate-500">
            {[design.designNo, ...colours].join(' · ')}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {variants.map((v) => {
          const pairs = pairsByVariant.get(v.id) ?? 0;
          const highlighted = highlightSize && v.size.toUpperCase() === highlightSize;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => (pairs > 0 ? (showing ? onShow(v) : onPick(v)) : onMissing(v))}
              className={`flex flex-col items-center rounded-xl p-3 ring-1 transition ${
                pairs <= 0 ? `border border-dashed border-slate-300 bg-slate-50 text-slate-500 ring-0 hover:bg-amber-50 ${highlighted ? 'border-brand-500' : ''}` : highlighted ? 'bg-brand-50 ring-2 ring-brand-500' : 'bg-white ring-slate-300 hover:bg-brand-50 hover:ring-brand-400'
              }`}
            >
              <span className="num text-2xl font-bold">{v.size}</span>
              {colours.length > 1 ? <span className="text-xs font-medium text-slate-700">{v.colour || 'No colour'}</span> : null}
              <span className="num text-xs text-slate-500">{pairs <= 0 ? 'none: note it' : `${pairs} left`}</span>
              <span className="num text-[11px] text-slate-400">{formatINR(v.listPrice, true)}</span>
              {elsewhere(v.id).slice(0, 2).map((p) => <span key={p.locationId} className="num text-[11px] font-medium text-emerald-700">{locations.find((l) => l.id === p.locationId)?.name}: {p.pairs}</span>)}
              {out.some((t) => t.variantId === v.id) ? <span className="num text-[11px] font-medium text-amber-700">{out.filter((t) => t.variantId === v.id).length} out to show</span> : null}
            </button>
          );
        })}
      </div>
      {similar.length > 0 ? (
        <section aria-label="Like it, in this size" className="mt-4">
          <h3 className="mb-1.5 text-sm font-semibold">Size {highlightSize} is not here. Like it, and here:</h3>
          <div className="grid grid-cols-2 gap-2">
            {similar.map((v) => {
              const d = designs.find((x) => x.id === v.designId)!;
              return (
                <button key={v.id} type="button" onClick={() => onPick(v)} className="flex items-center gap-2 rounded-xl p-2 text-left ring-1 ring-slate-200 hover:bg-brand-50 hover:ring-brand-400">
                  <DesignImage design={d} className="h-9 w-14 shrink-0" />
                  <span className="min-w-0 text-xs"><span className="block truncate font-semibold">{d.name}</span><span className="num block text-slate-500">{[v.colour, formatINR(v.listPrice, true)].filter(Boolean).join(' · ')}</span></span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => onMissing()}>Another size was asked for</Button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showing} onChange={(e) => setShowing(e.target.checked)} /> Only take out to show</label>
      </div>
      <p className="mt-4 text-xs text-slate-500">
        No tag on the pair? It is sold from the oldest lot of this size, so its cost and floor price are still exact.
      </p>
    </Modal>
  );
}
