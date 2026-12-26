import { inputClass } from '../features/stockin/Field';
import { QUICK_PERIODS, periodError, quickPeriod, type Period } from '../data/period';

/** Quick choices and two dates. A wrong pair of dates is shown, and the page keeps showing nothing for it. */
export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const error = periodError(value);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {QUICK_PERIODS.map((q) => {
          const p = quickPeriod(q.id);
          const on = p.from === value.from && p.to === value.to;
          return (
            <button key={q.id} type="button" aria-pressed={on} onClick={() => onChange(p)} className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${on ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'}`}>
              {q.label}
            </button>
          );
        })}
        <span className="flex items-center gap-1.5 text-xs text-slate-500">
          <input type="date" aria-label="From date" className={`${inputClass} !w-auto !py-1.5`} value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} />
          to
          <input type="date" aria-label="To date" className={`${inputClass} !w-auto !py-1.5`} value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </span>
      </div>
      {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
    </div>
  );
}
