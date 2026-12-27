import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Page, type ModuleProps } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { offPercent, reasons, type WatchEvent, type WatchRow } from '../../data/counterWork';
import { quickPeriod, type Period } from '../../data/period';
import { useData } from '../../data/store';
import { formatDateTime } from '../../lib/util';
import { useWatch } from '../../live/actions/counterWork';
import { Loaded } from '../../live/period';

const KIND: Record<WatchEvent['kind'], string> = { line_removed: 'Taken off the bill', bill_cleared: 'Whole bill cleared', held_removed: 'Held bill removed', bill_cancelled: 'Saved bill cancelled' };

/** Where money can leave without a trace: pairs taken off, bills cancelled, discounts, returns and short cash, by person. */
export function WatchPage(_: ModuleProps) {
  const staff = useData((s) => s.staff);
  const [period, setPeriod] = useState<Period>(quickPeriod('week'));
  const view = useWatch(period);
  const name = (id: string) => staff.find((s) => s.id === id)?.name ?? '';
  const columns: ReportColumn<WatchRow>[] = [
    { head: 'Person', value: (r) => name(r.staffId) }, { head: 'Bills', kind: 'number', value: (r) => r.bills, total: true },
    { head: 'Pairs taken off', kind: 'number', value: (r) => r.removed, total: true }, { head: 'Their price', kind: 'money', value: (r) => r.removedValue, total: true },
    { head: 'Bills cancelled', kind: 'number', value: (r) => r.cancelled, total: true }, { head: 'Discount given', kind: 'percent', value: offPercent },
    { head: 'Returns', kind: 'number', value: (r) => r.returns, total: true }, { head: 'Cash short', kind: 'money', value: (r) => r.short, total: true },
  ];
  const events: ReportColumn<WatchEvent & { key: string }>[] = [
    { head: 'When', kind: 'date', value: (e) => e.at, show: (e) => formatDateTime(e.at) }, { head: 'Person', value: (e) => name(e.staffId) }, { head: 'What', value: (e) => KIND[e.kind] },
    { head: 'Pairs', kind: 'number', value: (e) => e.pairs }, { head: 'Amount', kind: 'money', value: (e) => e.value }, { head: 'Which', value: (e) => e.what },
  ];
  return (
    <Page icon={ShieldAlert} title="Unusual activity" hint="Pairs taken off before saving, cancelled bills, discounts, returns and short cash, for each person.">
      <PeriodPicker value={period} onChange={setPeriod} />
      <Loaded view={view}>
        {(w) => {
          const flagged = w.people.map((p) => ({ p, why: reasons(p) })).filter((x) => x.why.length > 0);
          return (
            <>
              {flagged.length > 0 ? (
                <section aria-label="Worth a question" className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
                  <h2 className="font-semibold">Worth a question</h2>
                  <ul className="mt-1 space-y-1">{flagged.map(({ p, why }) => <li key={p.staffId}><b>{name(p.staffId)}</b>: {why.map((x, i) => <span key={x}>{i > 0 ? ', ' : ''}{x}</span>)}</li>)}</ul>
                  <p className="mt-2 text-xs">This is a hint, not a proof. A customer who changes their mind, or a busy festival day, looks the same. Ask first.</p>
                </section>
              ) : <p className="rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-emerald-200">Nothing unusual in this period.</p>}
              <ReportTable title="By person" file={`activity-${period.from}-${period.to}`} rows={w.people} columns={columns} keyOf={(r) => r.staffId} empty="Nobody worked in this period." />
              <ReportTable title="One by one, the last 500" file={`activity-list-${period.from}-${period.to}`} rows={w.events.map((e, i) => ({ ...e, key: `${e.at}-${i}` }))} columns={events} keyOf={(e) => e.key} empty="Nothing was taken off or cancelled." />
              <p className="text-xs text-slate-500">Discounts of offers are not counted, because the owner decided them. A counter without internet sends its part when the internet is back.</p>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}
