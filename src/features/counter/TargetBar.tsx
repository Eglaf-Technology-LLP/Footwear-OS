import { Target } from 'lucide-react';
import type { Staff } from '../../data/types';
import { formatINR } from '../../domain/money';
import { useTarget } from '../../live/actions/counterWork';

/** The target of the person at the counter, and only theirs. */
export function TargetBar({ me }: { me: Staff }) {
  const t = useTarget(me.id);
  if (!t) return null;
  const left = t.target - t.sales;
  const part = Math.max(0, Math.min(100, Math.round((t.sales * 100) / t.target)));
  return (
    <section aria-label="Target of this month" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200">
      <span className="flex items-center gap-1.5 font-semibold"><Target size={14} className="text-brand-700" /> {me.name}</span>
      <span className="h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-slate-100"><span className={`block h-full rounded-full ${left <= 0 ? 'bg-emerald-600' : 'bg-brand-600'}`} style={{ width: `${part}%` }} /></span>
      <span className="num">Sold {formatINR(t.sales, true)} of {formatINR(t.target, true)}</span>
      <b className={`num ${left <= 0 ? 'text-emerald-700' : ''}`}>{left <= 0 ? 'Target done' : `${formatINR(left, true)} left`}</b>
    </section>
  );
}
