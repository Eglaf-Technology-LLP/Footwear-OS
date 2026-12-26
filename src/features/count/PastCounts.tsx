import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { formatDateTime } from '../../lib/util';
import { REASON_LABEL } from './CountReview';

export function PastCounts({ isOwner }: { isOwner: boolean }) {
  const counts = useData((s) => s.stockCounts);
  const staff = useData((s) => s.staff);
  const variants = useData((s) => s.variants);
  const designs = useData((s) => s.designs);
  if (counts.length === 0) return null;
  const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? 'Unknown';

  return (
    <section aria-label="Past counts">
      <h2 className="mt-4 mb-2 text-sm font-semibold text-slate-700">Past counts</h2>
      <div className="space-y-2">
        {counts.map((c) => {
          const wrong = c.lines.filter((l) => l.counted !== l.expected);
          const lost = -wrong.filter((l) => l.counted < l.expected).reduce((a, l) => a + l.value, 0);
          return (
            <details key={c.id} className="rounded-2xl bg-white p-3 text-sm ring-1 ring-slate-200">
              <summary className="cursor-pointer">
                <span className="font-medium">{formatDateTime(c.at)}</span> · {c.lines.length} sizes, {wrong.length} different · counted by{' '}
                {c.countedBy.map(nameOf).join(', ')}, saved by {nameOf(c.approvedBy)}
                {isOwner && lost > 0 ? ` · ${formatINR(lost, true)} missing at cost` : ''}
              </summary>
              {c.note ? <p className="mt-2 text-slate-600">{c.note}</p> : null}
              <ul className="num mt-2 space-y-1 text-slate-600">
                {wrong.map((l) => {
                  const v = variants.find((x) => x.id === l.variantId);
                  return (
                    <li key={l.variantId}>
                      {designs.find((d) => d.id === v?.designId)?.name}, size {v?.size}
                      {v?.colour ? ` ${v.colour}` : ''}: {l.expected} → {l.counted}
                      {l.reason ? ` (${REASON_LABEL[l.reason]})` : ''}
                    </li>
                  );
                })}
                {wrong.length === 0 ? <li>Everything matched.</li> : null}
              </ul>
            </details>
          );
        })}
      </div>
    </section>
  );
}
