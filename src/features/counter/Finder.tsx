import { useState } from 'react';
import { Flame, SlidersHorizontal, X } from 'lucide-react';
import { DesignImage } from '../../components/DesignImage';
import { isFiltered, NO_FILTERS, PRICE_BANDS, type Choices, type Filters } from '../../data/find';
import type { Design, Variant } from '../../data/types';
import { formatINR } from '../../domain/money';
import { inputClass } from '../stockin/Field';

/** One tap on a size shows only what is here in that size. Colour, price and occasion open beside it. */
export function FilterBar({ value: f, choices, onChange }: { value: Filters; choices: Choices; onChange: (f: Filters) => void }) {
  const [more, setMore] = useState(false);
  const open = more || f.colour !== '' || f.occasion !== '' || f.price >= 0;
  if (choices.sizes.length === 0 && !isFiltered(f)) return null;
  const select = `${inputClass} !w-auto !py-1.5 text-sm`;
  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center gap-1.5 overflow-x-auto p-0.5 pb-1 lg:flex-wrap lg:overflow-visible" role="group" aria-label="Find by size">
        <span className="shrink-0 text-xs font-medium text-slate-500">Size</span>
        {choices.sizes.map((s) => (
          <button
            key={s} type="button" aria-label={`Only size ${s}`} aria-pressed={f.size === s} onClick={() => onChange({ ...f, size: f.size === s ? '' : s })}
            className={`num min-w-10 shrink-0 rounded-lg px-2 py-1.5 text-sm font-semibold ${f.size === s ? 'bg-brand-700 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'}`}
          >
            {s}
          </button>
        ))}
        <button type="button" aria-expanded={open} onClick={() => setMore(!open)} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><SlidersHorizontal size={14} /> Colour, price</button>
        {isFiltered(f) ? <button type="button" onClick={() => { onChange(NO_FILTERS); setMore(false); }} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-rose-700 hover:bg-rose-50"><X size={14} /> Show all again</button> : null}
      </div>
      {open ? (
        <div className="flex flex-wrap gap-2">
          <select aria-label="Colour" className={select} value={f.colour} onChange={(e) => onChange({ ...f, colour: e.target.value })}>
            <option value="">Every colour</option>
            {choices.colours.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select aria-label="Price" className={select} value={f.price} onChange={(e) => onChange({ ...f, price: Number(e.target.value) })}>
            <option value={-1}>Every price</option>
            {PRICE_BANDS.map((b, i) => <option key={b.label} value={i}>{b.label}</option>)}
          </select>
          <select aria-label="Occasion" className={`${select} capitalize`} value={f.occasion} onChange={(e) => onChange({ ...f, occasion: e.target.value })}>
            <option value="">Every occasion</option>
            {choices.occasions.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
      ) : null}
    </div>
  );
}

/** What sells most here. One tap puts the pair on the bill. */
export function BestSellers({ best, designs, pairs, onPick }: { best: readonly Variant[]; designs: ReadonlyMap<string, Design>; pairs: ReadonlyMap<string, number>; onPick: (v: Variant) => void }) {
  if (best.length === 0) return null;
  return (
    <section aria-label="Sells most" className="mt-3">
      <h2 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-600"><Flame size={14} className="text-orange-600" /> Sells most, last 14 days: one tap puts it on the bill</h2>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {best.map((v) => {
          const d = designs.get(v.designId);
          if (!d) return null;
          return (
            <button key={v.id} type="button" onClick={() => onPick(v)} className="flex w-48 shrink-0 items-center gap-2 rounded-xl bg-white p-2 text-left ring-1 ring-slate-200 hover:bg-brand-50 hover:ring-brand-400">
              <DesignImage design={d} className="h-9 w-13 shrink-0" />
              <span className="min-w-0 text-xs">
                <span className="block truncate font-semibold">{d.name}</span>
                <span className="num block truncate text-slate-500">{[v.size === 'Free' ? '' : `Size ${v.size}`, v.colour, `${pairs.get(v.id) ?? 0} left`].filter(Boolean).join(' · ')}</span>
                <span className="num block font-semibold">{formatINR(v.listPrice, true)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
