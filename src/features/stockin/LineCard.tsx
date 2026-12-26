import { useState } from 'react';
import { Plus, Trash2, TriangleAlert } from 'lucide-react';
import { DesignImage } from '../../components/DesignImage';
import { Button } from '../../components/ui';
import type { DraftLine, LineSummary } from '../../data/purchase';
import type { Design } from '../../data/types';
import { formatINR } from '../../domain/money';
import { SIZE_RUNS, compareSizes, normaliseSize } from '../../domain/sizes';
import { Field, RupeeInput, inputClass } from './Field';

/** One design and colour of the purchase: pairs per size, then one set of prices for them. */
export function LineCard({
  line,
  design,
  colours,
  isNew,
  summary,
  showErrors,
  onChange,
  onColour,
  onRemove,
}: {
  line: DraftLine;
  design: Design | undefined;
  colours: string[];
  /** True until this design has been received once: its size run can still be chosen. */
  isNew: boolean;
  summary: LineSummary | undefined;
  showErrors: boolean;
  onChange: (patch: Partial<DraftLine>) => void;
  onColour: (colour: string) => void;
  onRemove: () => void;
}) {
  const [newSize, setNewSize] = useState('');
  const label = design?.name ?? 'Unknown design';

  const addSize = () => {
    const size = normaliseSize(newSize);
    setNewSize('');
    if (!size || line.sizes.includes(size)) return;
    onChange({ sizes: [...line.sizes, size].sort(compareSizes) });
  };

  return (
    <section aria-label={label} className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-14 w-20 items-center justify-center rounded-lg bg-slate-50">
          {design ? <DesignImage design={design} className="h-12 w-18" /> : null}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{label}</div>
          <div className="text-xs text-slate-500">{design?.designNo}</div>
        </div>
        <Field label="Colour" className="w-36">
          <input className={inputClass} list={`colours-${line.key}`} value={line.colour} onChange={(e) => onColour(e.target.value)} />
          <datalist id={`colours-${line.key}`}>
            {colours.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Button tone="ghost" onClick={onRemove} aria-label={`Remove ${label}`}>
          <Trash2 size={16} />
        </Button>
      </div>

      {isNew ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-500">Size run:</span>
          {SIZE_RUNS.map((r) => {
            const on = r.sizes.join() === line.sizes.join();
            return (
              <button
                key={r.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ sizes: r.sizes, qty: {} })}
                className={`rounded-full px-2.5 py-1 font-medium ${on ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50'}`}
              >
                {r.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-end gap-2">
        {line.sizes.map((s) => (
          <label key={s} className="block w-14 text-center">
            <span className="num block text-xs font-semibold text-slate-600">{s}</span>
            <input
              aria-label={`Pairs of size ${s}`}
              inputMode="numeric"
              autoComplete="off"
              placeholder="0"
              className="num w-full rounded-lg px-1 py-2 text-center text-base font-semibold ring-1 ring-slate-300 outline-none placeholder:font-normal placeholder:text-slate-300 focus:ring-2 focus:ring-indigo-500"
              value={line.qty[s] ?? ''}
              onChange={(e) => onChange({ qty: { ...line.qty, [s]: e.target.value.replace(/\D/g, '').slice(0, 4) } })}
            />
          </label>
        ))}
        <span className="flex w-32 items-center gap-1">
          <input
            aria-label="Another size"
            className={`${inputClass} min-w-0`}
            placeholder="Size"
            maxLength={6}
            value={newSize}
            onChange={(e) => setNewSize(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addSize();
            }}
          />
          <Button onClick={addSize} aria-label="Add size">
            <Plus size={16} />
          </Button>
        </span>
        <span className="num ml-auto pb-2 text-sm font-semibold">{summary?.pairs ?? 0} pairs</span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Cost per pair">
          <RupeeInput value={line.cost} onChange={(e) => onChange({ cost: e.target.value })} />
        </Field>
        <Field label="Selling price">
          <RupeeInput value={line.list} onChange={(e) => onChange({ list: e.target.value })} />
        </Field>
        <Field label="MRP">
          <RupeeInput value={line.mrp} onChange={(e) => onChange({ mrp: e.target.value })} />
        </Field>
        <Field label="Floor price">
          <RupeeInput value={line.floor} onChange={(e) => onChange({ floor: e.target.value })} />
        </Field>
      </div>

      {summary?.landedCost != null ? (
        <p className="num mt-2 text-xs text-slate-600">
          Landed cost {formatINR(summary.landedCost)}
          {summary.profitAtList !== null ? ` · profit after GST ${formatINR(summary.profitAtList)} at the selling price` : ''}
          {summary.profitAtFloor !== null ? `, ${formatINR(summary.profitAtFloor)} at the floor` : ''}
        </p>
      ) : null}
      {summary?.warnings.map((w) => (
        <p key={w} className="mt-1 flex items-center gap-1.5 text-xs font-medium text-amber-800">
          <TriangleAlert size={13} className="shrink-0" /> {w}
        </p>
      ))}
      {showErrors && summary && summary.errors.length > 0 ? (
        <p role="alert" className="mt-1 text-xs font-medium text-rose-700">
          {summary.errors.join('. ')}
        </p>
      ) : null}
    </section>
  );
}
