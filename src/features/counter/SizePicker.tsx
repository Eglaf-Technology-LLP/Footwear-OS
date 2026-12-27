import { Button, Modal } from '../../components/ui';
import { DesignImage } from '../../components/DesignImage';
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
  onClose,
}: {
  design: Design;
  variants: readonly Variant[];
  pairsByVariant: Map<string, number>;
  highlightSize?: string | undefined;
  onPick: (variant: Variant) => void;
  /** A size with no pairs, or with nothing given: a size that is not in the list. */
  onMissing: (variant?: Variant) => void;
  onClose: () => void;
}) {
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
              onClick={() => (pairs > 0 ? onPick(v) : onMissing(v))}
              className={`flex flex-col items-center rounded-xl p-3 ring-1 transition ${
                pairs <= 0 ? `border border-dashed border-slate-300 bg-slate-50 text-slate-500 ring-0 hover:bg-amber-50 ${highlighted ? 'border-brand-500' : ''}` : highlighted ? 'bg-brand-50 ring-2 ring-brand-500' : 'bg-white ring-slate-300 hover:bg-brand-50 hover:ring-brand-400'
              }`}
            >
              <span className="num text-2xl font-bold">{v.size}</span>
              {colours.length > 1 ? <span className="text-xs font-medium text-slate-700">{v.colour || 'No colour'}</span> : null}
              <span className="num text-xs text-slate-500">{pairs <= 0 ? 'none: note it' : `${pairs} left`}</span>
              <span className="num text-[11px] text-slate-400">{formatINR(v.listPrice, true)}</span>
            </button>
          );
        })}
      </div>
      <Button className="mt-3" onClick={() => onMissing()}>Another size was asked for</Button>
      <p className="mt-4 text-xs text-slate-500">
        No tag on the pair? It is sold from the oldest lot of this size, so its cost and floor price are still exact.
      </p>
    </Modal>
  );
}
