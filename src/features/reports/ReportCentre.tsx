import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { PeriodPicker } from '../../components/PeriodPicker';
import { Button } from '../../components/ui';
import { allVouchers } from '../../data/books';
import { unlinkedBills, useCustomers } from '../../data/customersStore';
import { LIVE } from '../../data/mode';
import { daysBetween, periodError, quickPeriod, type Period } from '../../data/period';
import { localDay } from '../../data/purchase';
import { against, dayRows, moneyRows } from '../../data/reportCentre';
import { approvalsOf, buyerHistory, closedShifts, dueRows } from '../../data/reportCentrePeople';
import { lotStates } from '../../data/reportCentreStock';
import { saleFacts } from '../../data/reports';
import { useApprovals, useData } from '../../data/store';
import { formatTime } from '../../lib/util';
import { theEngine } from '../../live/account';
import { OLD_DATABASE, useLive } from '../../live/engine';
import { bounds } from '../../live/papers';
import { Loaded, type View } from '../../live/period';
import {
  readBuyers, readDays, readDues, readPeople, readStock, useLongPapers, useQuestion, withZone, type BuyersAnswer, type DaysAnswer, type DuesAnswer, type Loading, type PeopleAnswer,
  type StockAnswer,
} from '../../live/reportCentre';
import type { MoneyRow } from '../../data/reportCentre';
import { useVendorBooks } from '../payables/useVendorBooks';
import { Field, inputClass } from '../stockin/Field';
import { BillDialog } from './BillDialog';
import { dayText, reportsFor } from './catalog';
import { Ctx, REPORT_GROUPS, days90, type Asked, type Report, type SourceName, type Sources } from './reportKit';

/** Bills of more days than this are too much for one page. The day and month reports go further. */
export const MAX_BILL_DAYS = 400;
const MAX_DAYS = 3700;

export function ReportCentre({ isOwner }: { isOwner: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const all = reportsFor(isOwner);
  const report = all.find((r) => r.id === open);
  if (report) return <OpenReport key={report.id} report={report} isOwner={isOwner} onBack={() => setOpen(null)} />;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = all.filter((r) => words.every((w) => `${r.title} ${r.group} ${r.about}`.toLowerCase().includes(w)));
  return (
    <>
      <input type="search" aria-label="Find a report" placeholder="Find a report, for example udhaar" className={`${inputClass} max-w-md`} value={query} onChange={(e) => setQuery(e.target.value)} />
      {found.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No report has these words.</p> : null}
      {REPORT_GROUPS.map((g) => {
        const mine = found.filter((r) => r.group === g);
        return mine.length === 0 ? null : (
          <section key={g} aria-label={g}>
            <h2 className="mb-2 text-sm font-semibold text-slate-700">{g}</h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {mine.map((r) => (
                <li key={r.id}>
                  <button type="button" aria-label={r.title} onClick={() => setOpen(r.id)} className="flex h-full w-full items-start gap-2 rounded-xl bg-white p-3 text-left ring-1 ring-slate-200 hover:bg-slate-50">
                    <span className="flex-1"><span className="block text-sm font-semibold">{r.title}</span><span className="block text-xs text-slate-500">{r.about}</span></span>
                    <ChevronRight size={16} className="mt-0.5 shrink-0 text-slate-400" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function OpenReport({ report, isOwner, onBack }: { report: Report; isOwner: boolean; onBack: () => void }) {
  const locations = useData((s) => s.locations);
  const today = localDay();
  const [period, setPeriod] = useState<Period>(() => (report.start === 'days90' ? days90(today) : quickPeriod(report.start ?? 'today', today)));
  const [store, setStore] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [bill, setBill] = useState<string | null>(null);
  const asked = useMemo<Asked>(() => ({ period, store, today, isOwner, picked }), [period, store, today, isOwner, picked]);

  const length = daysBetween(period.from, period.to) + 1;
  const most = report.needs.includes('papers') ? MAX_BILL_DAYS : MAX_DAYS;
  const wrong = !report.start ? null
    : periodError(period) ? '' // the picker says what is wrong
    : length > most ? `Choose at most ${most} days for this report.${report.needs.includes('papers') ? ' Day-wise and Month-wise sales can show more.' : ''}`
    : report.minDays && length < report.minDays ? `Choose at least ${report.minDays} days. Fewer days do not show how fast something sells.`
    : null;
  const { view, long } = useSources(report, asked, wrong === null);

  const filters = report.filters ?? [];
  const subtitle = wrong !== null ? '' : [
    report.start ? (period.from === period.to ? dayText(period.from) : `${dayText(period.from)} to ${dayText(period.to)}`) : `As of ${dayText(today)}`,
    report.store ? (locations.find((l) => l.id === store)?.name ?? (locations.length > 1 ? 'All stores' : '')) : '',
    ...filters.map((f) => `${f.label}: ${(f.options.find((o) => o.id === (picked[f.id] ?? '')) ?? f.options[0]!).label}`),
  ].filter(Boolean).join(' · ');
  const file = `${report.id}-${report.start ? `${period.from}-to-${period.to}` : today}`;

  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <Button onClick={onBack}><ArrowLeft size={16} /> All reports</Button>
        <div className="min-w-60 flex-1">
          <h2 className="text-lg font-semibold">{report.title}</h2>
          <p className="text-sm text-slate-500">{report.about}</p>
        </div>
      </div>
      {report.start ? <PeriodPicker value={period} onChange={setPeriod} /> : null}
      <div className="flex flex-wrap gap-3">
        {report.store && locations.length > 1 ? (
          <Field label="Store" className="w-52">
            <select className={inputClass} value={store} onChange={(e) => setStore(e.target.value)}>
              <option value="">All stores</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        ) : null}
        {filters.map((f) => (
          <Field key={f.id} label={f.label} className="w-52">
            <select className={inputClass} value={picked[f.id] ?? f.options[0]!.id} onChange={(e) => setPicked({ ...picked, [f.id]: e.target.value })}>
              {f.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </Field>
        ))}
      </div>
      {wrong !== null ? (wrong ? <p role="alert" className="text-sm text-rose-700">{wrong}</p> : null) : (
        <>
          {view.progress ? <p role="status" className="text-xs text-slate-500">Month {view.progress.done + 1} of {view.progress.of} is loading…</p> : null}
          {long && view.data && view.at ? (
            <p className="flex items-center gap-2 text-xs text-slate-500">These figures are from {formatTime(view.at)}. A long period is not loaded again by itself. <Button onClick={view.again}>Load again</Button></p>
          ) : null}
          <Loaded view={view}>
            {(c) => (
              <>
                {report.view(c, { subtitle, file, openBill: setBill })}
                {bill ? <BillDialog data={c.get('papers')} billId={bill} isOwner={isOwner} onClose={() => setBill(null)} /> : null}
              </>
            )}
          </Loaded>
        </>
      )}
    </>
  );
}

/** Loads what the report needs, live from the server and in the demo from the browser. */
function useSources(report: Report, asked: Asked, ok: boolean): { view: Loading<Ctx>; long: boolean } {
  const base = useData();
  const requests = useApprovals((s) => s.requests);
  const deletions = useCustomers((s) => s.deletions);
  const { period, store } = asked;
  const needs = (n: SourceName) => ok && report.needs.includes(n);
  const ask = <T,>(n: SourceName, args: () => T): T | null => (LIVE && needs(n) ? args() : null);
  // The day reports also need the days they compare with.
  const wide = ok ? { from: [period.from, against(period, 'before').from, against(period, 'year').from].sort()[0]!, to: period.to } : period;

  const papers = useLongPapers(ask('papers', () => period));
  const live = {
    papers,
    days: useQuestion<DaysAnswer, Sources['days']>('report_days', ask('days', () => withZone(wide)), readDays),
    stock: useQuestion<StockAnswer, Sources['stock']>('report_stock', ask('stock', () => ({})), readStock),
    buyers: useQuestion<BuyersAnswer, Sources['buyers']>('report_buyers', ask('buyers', () => ({})), readBuyers),
    people: useQuestion<PeopleAnswer, Sources['people']>('report_people', ask('people', () => bounds(period)), readPeople),
    dues: useQuestion<DuesAnswer, Sources['dues']>('report_dues', ask('dues', () => ({})), readDues),
    money: useQuestion<{ stamp: string; rows: MoneyRow[] }, Sources['money']>('report_money', ask('money', () => withZone(period)), (a) => a.rows),
    vendors: useVendors(needs('vendors')),
  } satisfies { [K in SourceName]: Loading<Sources[K]> };

  const demo = useMemo<Partial<Sources> | null>(() => {
    if (LIVE || !ok) return null;
    const has = (n: SourceName) => report.needs.includes(n);
    return {
      ...(has('papers') ? { papers: base } : {}),
      ...(has('days') ? { days: dayRows(saleFacts(base, wide)) } : {}),
      ...(has('stock') ? { stock: lotStates(base) } : {}),
      ...(has('buyers') ? { buyers: buyerHistory(base, unlinkedBills({ deletions })) } : {}),
      ...(has('people') ? { people: { approvals: approvalsOf(requests, base.bills, base.settings.locationId, period), shifts: closedShifts(base.shifts, base.settings.locationId, period) } } : {}),
      ...(has('dues') ? { dues: dueRows(allVouchers(base)) } : {}),
      ...(has('money') ? { money: moneyRows(allVouchers(base), period) } : {}),
    };
  }, [base, requests, deletions, report, period, ok]);

  const mine = report.needs.map((n) => live[n] as Loading<unknown>);
  const whole = LIVE ? mine.every((v) => v.data !== null) : true;
  const sources: Partial<Sources> = LIVE ? Object.fromEntries(report.needs.map((n) => [n, live[n].data])) : { ...demo, ...(report.needs.includes('vendors') ? { vendors: live.vendors.data ?? [] } : {}) };
  const from = sources.papers ?? base;
  const facts = useMemo(() => (ok && whole && sources.papers ? saleFacts(sources.papers, period, store) : []), [ok, whole, sources.papers, period, store]);
  const data = useMemo(() => (ok && whole ? new Ctx(asked, from, sources, facts) : null), [ok, whole, asked, from, facts, demo, ...report.needs.map((n) => live[n].data), report]);

  const all: View<Ctx> = {
    data, refreshing: LIVE && mine.some((v) => v.refreshing), error: LIVE ? (mine.find((v) => v.error)?.error ?? null) : null,
    at: LIVE ? (mine.map((v) => v.at).filter((x): x is string => x !== null).sort()[0] ?? null) : null, again: () => mine.forEach((v) => v.again()),
  };
  return { view: { ...all, progress: papers.progress ?? null }, long: papers.long };
}

/** Vendor accounts come with the module of "Vendor payments", so that both pages have the same bills. */
function useVendors(wanted: boolean): Loading<Sources['vendors']> {
  const { joined } = useVendorBooks();
  const state = useLive((s) => s.modules.payables);
  useEffect(() => {
    if (LIVE && wanted) void theEngine().want('payables');
  }, [wanted]);
  const error = !LIVE || !wanted || state === 'ready' || state === 'loading' || !state ? null : state === 'old' ? OLD_DATABASE : 'These papers are on the server, and it did not answer. Check the internet.';
  return { data: !LIVE || (wanted && state === 'ready') ? joined : null, refreshing: false, error, at: null, again: () => void theEngine().want('payables') };
}
