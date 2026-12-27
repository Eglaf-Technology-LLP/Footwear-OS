import { useMemo, useState } from 'react';
import { ArrowLeft, TriangleAlert } from 'lucide-react';
import { useChange } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import { defaultReason, reviewCount, stockByVariant } from '../../data/count';
import { stockByBatch } from '../../data/selectors';
import { LIVE } from '../../data/mode';
import { useCounter, useData, useStockCount } from '../../data/store';
import type { CountReason, Variant } from '../../data/types';
import { formatINR } from '../../domain/money';
import { compareSizes } from '../../domain/sizes';
import { saveCount as saveCountLive } from '../../live/actions/stock';
import { inputClass } from '../stockin/Field';
import type { Notify } from './CountPage';

export const REASON_LABEL: Record<CountReason, string> = {
  not_found: 'Not found',
  damaged: 'Damaged',
  found: 'Found extra',
  entry_mistake: 'Entry mistake',
};

export function CountReview({
  staffId,
  isOwner,
  notify,
  onBack,
}: {
  staffId: string;
  isOwner: boolean;
  notify: Notify;
  onBack: () => void;
}) {
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const movements = useData((s) => s.movements);
  const locationId = useData((s) => s.settings.locationId);
  const saveCount = useData((s) => s.saveCount);
  const cartLines = useCounter((s) => s.lines);
  const rows = useStockCount((s) => s.rows);
  const countedBy = useStockCount((s) => s.countedBy);
  const setRow = useStockCount((s) => s.setRow);
  const clearCount = useStockCount((s) => s.clearCount);
  const [reasons, setReasons] = useState<Record<string, CountReason>>({});
  const [note, setNote] = useState('');
  const { busy, run } = useChange(notify);

  const stock = useMemo(() => stockByBatch(movements, locationId), [movements, locationId]);
  const review = useMemo(() => reviewCount(rows, batches, stock), [rows, batches, stock]);
  const system = useMemo(() => stockByVariant(batches, stock), [batches, stock]);
  const variantOf = new Map(variants.map((v) => [v.id, v]));
  const label = (v: Variant | undefined) => {
    const d = designs.find((x) => x.id === v?.designId);
    return { name: d?.name ?? 'Unknown', detail: `${d?.designNo ?? ''} · size ${v?.size ?? '?'}${v?.colour ? ` · ${v.colour}` : ''}` };
  };

  const different = review.filter((l) => l.diff !== 0 || l.stale).sort((a, b) => Number(b.stale) - Number(a.stale) || a.value - b.value);
  const matching = review.filter((l) => l.diff === 0 && !l.stale);
  const swapped = matching.filter((l) => l.moves.length > 0).length;
  const missing = review.reduce((a, l) => a + Math.max(0, -l.diff), 0);
  const extra = review.reduce((a, l) => a + Math.max(0, l.diff), 0);
  // Shown apart: an extra pair must not hide the cost of a missing one.
  const missingValue = review.filter((l) => l.diff < 0).reduce((a, l) => a + l.value, 0);
  const extraValue = review.filter((l) => l.diff > 0).reduce((a, l) => a + l.value, 0);

  // Sizes of a counted design that nobody counted, though the system has pairs of them.
  const countedDesigns = new Set(review.map((l) => variantOf.get(l.variantId)?.designId));
  const skipped = variants
    .filter((v) => countedDesigns.has(v.designId) && !rows[v.id] && (system.get(v.id) ?? 0) !== 0)
    .sort((a, b) => a.designId.localeCompare(b.designId) || compareSizes(a.size, b.size));

  const save = () => {
    if (LIVE) {
      const reasons = Object.fromEntries(different.map((l) => [l.variantId, reasonOf(l.variantId, l.diff)]));
      const message = different.length > 0 ? 'Count saved. The system now matches the shelf.' : 'Count saved. Everything matched.';
      void run(async () => {
        await saveCountLive({ rows, reasons, note, countedBy });
        return message;
      }).then((ok) => ok && onBack());
      return;
    }
    if (cartLines.length > 0) {
      notify('A bill is open at the counter. Save or clear it first, so its pairs are not counted twice.', 'warn');
      return;
    }
    try {
      // Keep only reasons that still fit: a recount can turn a missing pair into an extra one.
      const used = Object.fromEntries(different.map((l) => [l.variantId, reasonOf(l.variantId, l.diff)]));
      saveCount({ rows, reasons: used, note, countedBy }, staffId);
      clearCount();
      notify(different.length > 0 ? 'Count saved. The system now matches the shelf.' : 'Count saved. Everything matched.');
      onBack();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The count was not saved', 'error');
    }
  };

  const optionsFor = (diff: number): CountReason[] => (diff < 0 ? ['not_found', 'damaged', 'entry_mistake'] : ['found', 'entry_mistake']);
  function reasonOf(variantId: string, diff: number): CountReason {
    const chosen = reasons[variantId];
    return chosen && optionsFor(diff).includes(chosen) ? chosen : defaultReason(diff);
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-4 p-4">
        <div className="flex items-center gap-2">
          <Button tone="ghost" onClick={onBack}>
            <ArrowLeft size={16} /> Back to counting
          </Button>
          <h1 className="text-2xl font-bold tracking-tight">Review differences</h1>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Sizes counted" value={String(review.length)} hint={`${matching.length} match`} />
          <Stat label="Missing pairs" value={String(missing)} tone={missing ? 'bad' : undefined} />
          <Stat label="Missing at cost" value={isOwner ? formatINR(Math.abs(missingValue), true) : 'Owner only'} tone={isOwner && missingValue < 0 ? 'bad' : undefined} />
          <Stat label="Extra pairs" value={String(extra)} hint={isOwner && extra > 0 ? `${formatINR(extraValue, true)} at cost` : undefined} />
        </div>

        {different.length > 0 ? (
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Pair</th>
                  <th className="px-2 py-2 text-right font-medium">System</th>
                  <th className="px-2 py-2 text-right font-medium">Counted</th>
                  <th className="px-2 py-2 text-right font-medium">Difference</th>
                  <th className="px-3 py-2 text-left font-medium">Reason</th>
                </tr>
              </thead>
              <tbody>
                {different.map((l) => {
                  const text = label(variantOf.get(l.variantId));
                  return (
                    <tr key={l.variantId} className="border-t border-slate-100">
                      <td className="px-3 py-2">
                        <div className="font-medium">{text.name}</div>
                        <div className="text-xs text-slate-500">{text.detail}</div>
                      </td>
                      <td className="num px-2 py-2 text-right">{l.expected}</td>
                      <td className="num px-2 py-2 text-right font-semibold">{l.counted}</td>
                      <td className={`num px-2 py-2 text-right font-semibold ${l.diff < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                        {l.diff > 0 ? `+${l.diff}` : l.diff}
                      </td>
                      <td className="px-3 py-2">
                        {l.stale ? (
                          <div className="flex items-center gap-2 text-xs font-medium text-amber-800">
                            <TriangleAlert size={14} className="shrink-0" /> Sold or changed after counting
                            <Button className="py-1 text-xs" onClick={() => setRow(l.variantId, null, staffId)}>
                              Count again
                            </Button>
                          </div>
                        ) : (
                          <select
                            aria-label={`Reason for ${text.name}, ${text.detail}`}
                            className={inputClass}
                            value={reasonOf(l.variantId, l.diff)}
                            onChange={(e) => setReasons({ ...reasons, [l.variantId]: e.target.value as CountReason })}
                          >
                            {optionsFor(l.diff).map((r) => (
                              <option key={r} value={r}>
                                {REASON_LABEL[r]}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-2xl bg-emerald-50 p-4 text-sm font-medium text-emerald-900 ring-1 ring-emerald-200">
            Every counted size matches the system.
          </p>
        )}
        {swapped > 0 ? (
          <p className="text-sm text-slate-600">
            {swapped} matching size(s) have pairs from a different lot than the system thought. Their lots are corrected too.
          </p>
        ) : null}

        {skipped.length > 0 ? (
          <section aria-label="Not counted" className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
            <p className="text-sm font-medium text-amber-900">
              {skipped.length} size(s) of these designs were not counted, though the system has them. They stay as they are.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {skipped.map((v) => (
                <span key={v.id} className="flex items-center gap-2 rounded-lg bg-white px-2 py-1 text-xs ring-1 ring-amber-200">
                  {label(v).name}, size {v.size}
                  <button
                    type="button"
                    className="font-semibold text-brand-700 hover:underline"
                    onClick={() => setRow(v.id, { count: 0, scans: {}, expected: system.get(v.id) ?? 0 }, staffId)}
                  >
                    None on the shelf
                  </button>
                </span>
              ))}
            </div>
          </section>
        ) : null}

        <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <label className="min-w-60 flex-1">
            <span className="mb-1 block text-xs font-medium text-slate-600">Note (optional)</span>
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Monthly count, front shelf" />
          </label>
          <Button tone="primary" onClick={save} disabled={busy || review.length === 0 || review.some((l) => l.stale)}>
            {busy ? 'Saving…' : 'Save count and correct stock'}
          </Button>
        </div>
      </div>
    </div>
  );
}
