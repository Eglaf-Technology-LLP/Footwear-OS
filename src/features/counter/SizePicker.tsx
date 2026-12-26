import { Modal } from '../../components/ui';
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
  onClose,
}: {
  design: Design;
  variants: readonly Variant[];
  pairsByVariant: Map<string, number>;
  highlightSize?: string | undefined;
  onPick: (variant: Variant) => void;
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
              disabled={pairs <= 0}
              onClick={() => onPick(v)}
              className={`flex flex-col items-center rounded-xl p-3 ring-1 transition disabled:cursor-not-allowed disabled:opacity-40 ${
                highlighted ? 'bg-indigo-50 ring-2 ring-indigo-500' : 'bg-white ring-slate-300 hover:bg-indigo-50 hover:ring-indigo-400'
              }`}
            >
              <span className="num text-2xl font-bold">{v.size}</span>
              {colours.length > 1 ? <span className="text-xs font-medium text-slate-700">{v.colour || 'No colour'}</span> : null}
              <span className="num text-xs text-slate-500">{pairs <= 0 ? 'none left' : `${pairs} left`}</span>
              <span className="num text-[11px] text-slate-400">{formatINR(v.listPrice, true)}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-4 text-xs text-slate-500">
        No tag on the pair? It is sold from the oldest lot of this size, so its cost and floor price are still exact.
      </p>
    </Modal>
  );
}
