import { useMemo, useState } from 'react';
import { ChartColumn } from 'lucide-react';
import { Button, Stat } from '../../components/ui';
import { Card, Page, Table, Tabs, downloadFile, toCsv, useMe, type Column, type ModuleProps } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { findAlerts } from '../../data/alerts';
import { LIVE } from '../../data/mode';
import type { Papers } from '../../data/papers';
import { eachDay, daysBetween, periodError, previousPeriod, quickPeriod, type Period } from '../../data/period';
import {
  MODE_NAMES, change, count, groupFacts, namesOf, paymentModes, percent, saleFacts, stockAge, totalFacts, type GroupBy, type GroupRow, type SaleFact,
} from '../../data/reports';
import { useData } from '../../data/store';
import { inTransitByBatch, inTransitValue, useTransfers } from '../../data/transfersStore';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { useOnTheWay } from '../../live/modules/money';
import { Loaded, usePapers } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';
import { AskBox } from './AskBox';
import { Columns, LyingBars } from './Charts';
import { ClosingCard } from './ClosingCard';
import { ReportCentre } from './ReportCentre';

type TabId = 'all' | 'sales' | 'profit' | 'people' | 'stock' | 'alerts' | 'ask' | 'closing';

const GROUPS: { id: GroupBy; label: string }[] = [
  { id: 'day', label: 'Day' }, { id: 'store', label: 'Store' }, { id: 'staff', label: 'Salesperson' }, { id: 'category', label: 'Category' }, { id: 'brand', label: 'Brand' },
  { id: 'design', label: 'Design' }, { id: 'size', label: 'Size' }, { id: 'colour', label: 'Colour' }, { id: 'vendor', label: 'Vendor' }, { id: 'hour', label: 'Hour' },
];
const PROFIT_GROUPS: { id: GroupBy; label: string }[] = [{ id: 'bill', label: 'Bill' }, { id: 'design', label: 'Item' }, { id: 'lot', label: 'Lot' }];

const money = (n: number) => formatINR(n, true);
const day = (d: string) => formatDate(`${d}T12:00:00`);
const span = (p: Period) => (p.from === p.to ? day(p.from) : `${day(p.from)} to ${day(p.to)}`);

function CsvButton({ name, rows }: { name: string; rows: () => (string | number)[][] }) {
  return <Button onClick={() => downloadFile(`${name}.csv`, toCsv(rows()))}>Download CSV</Button>;
}

function Choices({ value, options, onChange }: { value: GroupBy; options: readonly { id: GroupBy; label: string }[]; onChange: (id: GroupBy) => void }) {
  return (
    <Field label="Show by" className="w-40">
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value as GroupBy)}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </Field>
  );
}

export function ReportsPage({ notify }: ModuleProps) {
  const me = useMe();
  const isOwner = me.role === 'owner';
  const locations = useData((s) => s.locations);
  const [tab, setTab] = useState<TabId>('all');
  const [period, setPeriod] = useState(() => quickPeriod('month'));
  const [store, setStore] = useState('');
  const ok = periodError(period) === null;
  const dated = tab === 'sales' || tab === 'profit' || tab === 'people' || tab === 'alerts';
  const papers = usePapers(ok && dated ? { from: previousPeriod(period).from, to: period.to } : null);
  const alerts = useMemo(() => (ok && papers.data ? findAlerts(papers.data, period, me.role) : []), [papers.data, period, me.role, ok]);

  const tabs: { id: TabId; label: string }[] = [
    { id: 'all', label: 'All reports' },
    { id: 'sales', label: 'Sales' },
    ...(isOwner ? [{ id: 'profit' as const, label: 'Profit' }] : []),
    { id: 'people', label: 'Discount and returns' },
    { id: 'stock', label: 'Stock value and age' },
    { id: 'alerts', label: `Alerts${alerts.length ? ` (${alerts.length})` : ''}` },
    { id: 'ask', label: 'Ask a question' },
    { id: 'closing', label: 'Closing message' },
  ];
  const stored = dated && tab !== 'alerts';

  return (
    <Page icon={ChartColumn} title="Reports">
      <Tabs value={tab} options={tabs} onChange={setTab} />
      {tab === 'all' ? <ReportCentre isOwner={isOwner} /> : null}
      {dated ? <PeriodPicker value={period} onChange={setPeriod} /> : null}
      {(stored || tab === 'stock') && locations.length > 1 ? (
        <Field label="Store" className="max-w-60">
          <select className={inputClass} value={store} onChange={(e) => setStore(e.target.value)}>
            <option value="">All stores</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
      ) : null}
      {stored && ok ? <Loaded view={papers}>{(d) => <Sold papers={d} tab={tab} period={period} store={store} isOwner={isOwner} />}</Loaded> : null}
      {tab === 'stock' ? <StockTab store={store} showCost={isOwner} /> : null}
      {tab === 'alerts' && ok ? (
        <Loaded view={papers}>
          {() => (
            <>
              {alerts.length === 0 ? <Card><p className="py-4 text-center text-sm text-slate-500">Nothing unusual in this period.</p></Card> : null}
              <ul className="space-y-2">
                {alerts.map((a) => (
                  <li key={a.id} className={`rounded-xl border-l-4 bg-white p-3 ring-1 ring-slate-200 ${a.level === 'high' ? 'border-rose-500' : 'border-amber-400'}`}>
                    <div className="text-sm font-semibold">{a.title}<span className="ml-2 text-xs font-normal text-slate-500">{a.level === 'high' ? 'Check now' : 'Keep an eye on it'}</span></div>
                    <div className="text-sm text-slate-600">{a.why}</div>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-slate-500">
                A person is shown when their rate is at least twice that of the others and there are enough cases. It is a reason to ask, not proof. Stock, udhaar and credit notes are as they are now.
                {isOwner ? '' : ' Alerts about the owner, managers and cost are shown to the owner only.'}
                {LIVE ? ' Items taken off a bill before it was saved are known only on the counter, so they are not checked here.' : ''}
              </p>
            </>
          )}
        </Loaded>
      ) : null}
      {tab === 'ask' ? <AskBox role={me.role} /> : null}
      {tab === 'closing' ? <ClosingCard notify={notify} /> : null}
    </Page>
  );
}

function Sold({ papers, tab, period, store, isOwner }: { papers: Papers; tab: TabId; period: Period; store: string; isOwner: boolean }) {
  const view = useMemo(() => ({ now: saleFacts(papers, period, store), before: saleFacts(papers, previousPeriod(period), store) }), [papers, period, store]);
  if (tab === 'sales') return <SalesTab {...view} papers={papers} period={period} store={store} />;
  if (tab === 'profit' && isOwner) return <ProfitTab {...view} period={period} />;
  return tab === 'people' ? <PeopleTab facts={view.now} period={period} /> : null;
}

function Versus({ label, now, before, show }: { label: string; now: number; before: number; show: (n: number) => string }) {
  const c = change(now, before);
  const tone = c === null || c === 0 ? {} : { tone: c > 0 ? ('good' as const) : ('bad' as const) };
  return <Stat label={label} value={show(now)} hint={c === null ? 'Nothing to compare with' : `${c > 0 ? '+' : ''}${c}%, was ${show(before)}`} {...tone} />;
}

function SalesTab({ papers, now, before, period, store }: { papers: Papers; now: SaleFact[]; before: SaleFact[]; period: Period; store: string }) {
  const [by, setBy] = useState<GroupBy>('day');
  const [t, b] = [totalFacts(now), totalFacts(before)];
  const names = namesOf(papers);
  const label = (r: GroupRow) => (by === 'day' ? day(r.key) : r.label);
  const found = groupFacts(now, by, names);
  // Days without a sale must show as a gap, or a closed week would look like no time passed.
  const rows = by === 'day' && daysBetween(period.from, period.to) <= 92
    ? eachDay(period).map((d) => found.find((r) => r.key === d) ?? { key: d, label: d, bills: 0, pairs: 0, returned: 0, sales: 0, discount: 0, listValue: 0, taxable: 0, tax: 0, profit: 0 })
    : found;
  const modes = paymentModes(papers, period, store);
  const bars = rows.map((r) => ({ key: r.key, label: by === 'day' ? day(r.key).slice(0, 6) : by === 'hour' ? r.label.split(' to ')[0]! : label(r), value: r.sales, note: `${count(r.pairs, 'pair')} on ${count(r.bills, 'bill')}` }));
  const columns: Column<GroupRow>[] = [
    { head: GROUPS.find((g) => g.id === by)!.label, cell: (r) => <span className="block min-w-24 first-letter:uppercase">{label(r)}</span> },
    { head: 'Bills', right: true, cell: (r) => r.bills },
    { head: 'Pairs', right: true, cell: (r) => r.pairs },
    { head: 'Returned', right: true, cell: (r) => r.returned || '' },
    { head: 'Sales', right: true, cell: (r) => formatINR(r.sales) },
    { head: 'Share', right: true, cell: (r) => `${percent(r.sales, t.sales)}%` },
    { head: 'Discount', right: true, cell: (r) => formatINR(r.discount) },
  ];
  const name = `sales-by-${by}-${period.from}-to-${period.to}`;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Versus label="Sales, less returns" now={t.sales} before={b.sales} show={money} />
        <Versus label="Bills" now={t.bills} before={b.bills} show={String} />
        <Versus label="Pairs" now={t.pairs} before={b.pairs} show={String} />
        <Versus label="Average bill" now={t.bills ? Math.round(t.sales / t.bills) : 0} before={b.bills ? Math.round(b.sales / b.bills) : 0} show={money} />
      </div>
      <p className="text-xs text-slate-500">Compared with {span(previousPeriod(period))}. GST is included; bills are not rounded here.</p>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Choices value={by} options={GROUPS} onChange={setBy} />
        <CsvButton name={name} rows={() => [[GROUPS.find((g) => g.id === by)!.label, 'Bills', 'Pairs', 'Returned', 'Sales', 'Discount'], ...rows.map((r) => [r.label, r.bills, r.pairs, r.returned, r.sales / 100, r.discount / 100])]} />
      </div>
      {now.length > 0 ? (
        <Card title={`Sales by ${GROUPS.find((g) => g.id === by)!.label.toLowerCase()}`}>
          {by === 'day' || by === 'hour' ? <Columns bars={bars} title="Sales" /> : <LyingBars bars={bars.slice(0, 10)} title="Sales, highest first" />}
        </Card>
      ) : null}
      <Table rows={by === 'day' ? rows.filter((r) => r.bills || r.returned).reverse() : rows} keyOf={(r) => r.key} empty="No sales in this period." columns={columns} />
      <Card title="How it was paid">
        <Table
          rows={modes}
          keyOf={(m) => m.mode}
          empty="No payments in this period."
          columns={[
            { head: 'Way', cell: (m) => MODE_NAMES[m.mode] },
            { head: 'On bills', right: true, cell: (m) => formatINR(m.received) },
            { head: 'Given back', right: true, cell: (m) => formatINR(m.returned) },
            { head: 'Net', right: true, cell: (m) => formatINR(m.net) },
          ]}
        />
        <div className="mt-2"><CsvButton name={`payments-${period.from}-to-${period.to}`} rows={() => [['Way', 'On bills', 'Given back', 'Net'], ...modes.map((m) => [MODE_NAMES[m.mode], m.received / 100, m.returned / 100, m.net / 100])]} /></div>
      </Card>
    </>
  );
}

function ProfitTab({ now, before, period }: { now: SaleFact[]; before: SaleFact[]; period: Period }) {
  const data = useData();
  const [by, setBy] = useState<GroupBy>('bill');
  const [t, b] = [totalFacts(now), totalFacts(before)];
  const rows = groupFacts(now, by, namesOf(data)).sort((x, y) => x.profit - y.profit);
  const head = PROFIT_GROUPS.find((g) => g.id === by)!.label;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Versus label="Profit on pairs" now={t.profit} before={b.profit} show={money} />
        <Stat label="Sales without GST" value={money(t.taxable)} />
        <Stat label="Margin" value={`${percent(t.profit, t.taxable)}%`} />
      </div>
      <p className="text-xs text-slate-500">After GST, returns and damaged pairs. Rent, salary and other expenses are in Accounts, Profit and loss.</p>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Choices value={by} options={PROFIT_GROUPS} onChange={setBy} />
        <CsvButton name={`profit-by-${by}-${period.from}-to-${period.to}`} rows={() => [[head, 'Pairs', 'Sales without GST', 'Profit', 'Margin %'], ...rows.map((r) => [r.label, r.pairs, r.taxable / 100, r.profit / 100, percent(r.profit, r.taxable)])]} />
      </div>
      <Table
        rows={rows}
        keyOf={(r) => r.key}
        empty="No sales in this period."
        columns={[
          { head, cell: (r) => <span className="block min-w-28">{r.label}</span> },
          { head: 'Pairs', right: true, cell: (r) => r.pairs },
          { head: 'Sales without GST', right: true, cell: (r) => formatINR(r.taxable) },
          { head: 'Profit', right: true, cell: (r) => <span className={r.profit < 0 ? 'font-semibold text-rose-700' : ''}>{formatINR(r.profit)}</span> },
          { head: 'Margin', right: true, cell: (r) => (r.taxable > 0 ? `${percent(r.profit, r.taxable)}%` : '') },
        ]}
      />
      <p className="text-xs text-slate-500">Lowest profit first.</p>
    </>
  );
}

function PeopleTab({ facts, period }: { facts: SaleFact[]; period: Period }) {
  const data = useData();
  const rows = groupFacts(facts, 'staff', namesOf(data)).sort((a, b) => percent(b.discount, b.listValue) - percent(a.discount, a.listValue));
  return (
    <>
      <div className="flex justify-end">
        <CsvButton name={`staff-${period.from}-to-${period.to}`} rows={() => [['Salesperson', 'Bills', 'Pairs sold', 'Discount', 'Discount %', 'Pairs returned', 'Sales less returns'], ...rows.map((r) => [r.label, r.bills, r.pairs + r.returned, r.discount / 100, percent(r.discount, r.listValue), r.returned, r.sales / 100])]} />
      </div>
      <Table
        rows={rows}
        keyOf={(r) => r.key}
        empty="No sales in this period."
        columns={[
          { head: 'Salesperson', cell: (r) => r.label },
          { head: 'Bills', right: true, cell: (r) => r.bills },
          { head: 'Pairs sold', right: true, cell: (r) => r.pairs + r.returned },
          { head: 'Discount', right: true, cell: (r) => formatINR(r.discount) },
          { head: 'Of the price', right: true, cell: (r) => `${percent(r.discount, r.listValue)}%` },
          { head: 'Pairs returned', right: true, cell: (r) => r.returned },
          { head: 'Sales less returns', right: true, cell: (r) => formatINR(r.sales) },
        ]}
      />
      <p className="text-xs text-slate-500">Returns count for the person who sold the pair, on the day it came back.</p>
    </>
  );
}

function StockTab({ store, showCost }: { store: string; showCost: boolean }) {
  const data = useData();
  const transfers = useTransfers((s) => s.transfers);
  const server = useOnTheWay();
  const onWay = LIVE ? server.pairs : [...inTransitByBatch(transfers).values()].reduce((a, n) => a + n, 0);
  const onWayCost = LIVE ? (server.cost ?? 0) : inTransitValue(transfers, data.batches);
  const { bands, lots } = useMemo(() => stockAge(data, store), [data, store]);
  const sum = (pick: (r: (typeof bands)[number]) => number) => bands.reduce((a, r) => a + pick(r), 0);
  const costColumn = <T extends { cost: number }>(): Column<T>[] => (showCost ? [{ head: 'At cost', right: true, cell: (r) => formatINR(r.cost) }] : []);
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label="Pairs" value={String(sum((r) => r.pairs))} />
        {showCost ? <Stat label="Value at cost" value={money(sum((r) => r.cost))} /> : null}
        <Stat label="Value at selling price" value={money(sum((r) => r.selling))} />
      </div>
      {onWay > 0 && !store ? <p className="text-sm text-slate-600">Not in these figures: {count(onWay, 'pair')} on the way between stores{showCost ? `, ${money(onWayCost)} at cost` : ''}.</p> : null}
      <Table
        rows={bands}
        keyOf={(r) => r.label}
        empty=""
        columns={[{ head: 'Age', cell: (r) => r.label }, { head: 'Pairs', right: true, cell: (r) => r.pairs }, ...costColumn<(typeof bands)[number]>(), { head: 'At selling price', right: true, cell: (r) => formatINR(r.selling) }]}
      />
      <div className="flex items-end justify-between gap-2">
        <h2 className="text-sm font-semibold">Oldest first</h2>
        <CsvButton name="stock-age" rows={() => [['Item', 'Days', 'Pairs', ...(showCost ? ['At cost'] : []), 'At selling price'], ...lots.map((r) => [r.label, r.days, r.pairs, ...(showCost ? [r.cost / 100] : []), r.selling / 100])]} />
      </div>
      <Table
        rows={lots}
        keyOf={(r) => r.key}
        empty="No stock here."
        columns={[{ head: 'Item', cell: (r) => <span className="block min-w-40">{r.label}</span> }, { head: 'Days', right: true, cell: (r) => r.days }, { head: 'Pairs', right: true, cell: (r) => r.pairs }, ...costColumn<(typeof lots)[number]>(), { head: 'At selling price', right: true, cell: (r) => formatINR(r.selling) }]}
      />
    </>
  );
}
