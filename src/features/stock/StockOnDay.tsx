import { useMemo, useState } from 'react';
import { Card, Tabs, useMe } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Stat } from '../../components/ui';
import { brandsOf } from '../../data/brands';
import { allVouchers } from '../../data/books';
import { demoWay, paperNames } from '../../data/demoPapers';
import { LIVE } from '../../data/mode';
import { addDays, dayOf, periodError, quickPeriod, type Period } from '../../data/period';
import { localDay } from '../../data/purchase';
import { byKind, demoPeriod, difference, groupStock, KIND_LABEL, ON_THE_WAY, wayRow, type GroupBy, type LotRow, type PeriodStock, type StockCheck, type StockLine } from '../../data/stockLedger';
import { useData } from '../../data/store';
import { formatINR, type Paise } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { bounds } from '../../live/papers';
import { Loaded, type View } from '../../live/period';
import { useServer } from '../../live/serverAnswer';
import { Field, inputClass } from '../stockin/Field';

interface Check { stock: Paise; books: Paise; cancelled: Paise; lots: Paise; costs: Paise; other: Paise }
interface Answer {
  stamp: string;
  rows: { location_id: string; batch_id: string; opening: number; closing: number; moved: LotRow['moved'] }[];
  way: { batch_id: string; opening: number; closing: number }[];
  costs?: Record<string, Paise>;
  checks?: { opening: Check; closing: Check };
}

const toCheck = (c: Check): StockCheck => ({
  stock: c.stock, books: c.books,
  causes: [
    { text: 'Bills cancelled later: their pairs were out on that day, but the books keep no entry for a cancelled bill', amount: c.cancelled },
    { text: 'Lots whose pairs were corrected later: the books show the right number from the first day', amount: c.lots },
    { text: 'Lots whose cost was corrected after some pairs had left at the old cost', amount: c.costs },
    { text: 'Not explained. Tell the person who looks after this app.', amount: c.other },
  ].filter((x) => x.amount !== 0),
});

function usePeriodStock(period: Period): View<PeriodStock> {
  const d = useData();
  const owner = useMe().role === 'owner';
  const ok = !periodError(period);
  const { data: got, ...rest } = useServer<Answer>('stock_period', ok ? bounds(period) : null);
  const live = useMemo((): PeriodStock | null => got && {
    rows: [...got.rows.map((r) => ({ locationId: r.location_id, batchId: r.batch_id, opening: r.opening, closing: r.closing, moved: r.moved })), ...got.way.map((w) => wayRow(w.batch_id, w.opening, w.closing))],
    costs: got.costs ? new Map(Object.entries(got.costs)) : null,
    checks: got.checks ? { opening: toCheck(got.checks.opening), closing: toCheck(got.checks.closing) } : null,
  }, [got]);
  const demo = useMemo((): PeriodStock | null => {
    if (LIVE || !ok) return null;
    const rows = demoPeriod(d.movements, demoWay(), period, paperNames(d));
    if (!owner) return { rows, costs: null, checks: null };
    const costs = new Map(d.batches.map((b) => [b.id, b.landedCost]));
    const books = (until: string) => allVouchers(d).filter((v) => dayOf(v.at) <= until).reduce((a, v) => a + v.lines.reduce((x, l) => x + (l.account === 'stock' ? l.amount : 0), 0), 0);
    const check = (side: 'opening' | 'closing', until: string): StockCheck => ({ stock: rows.reduce((a, r) => a + r[side] * (costs.get(r.batchId) ?? 0), 0), books: books(until), causes: [] });
    return { rows, costs, checks: { opening: check('opening', addDays(period.from, -1)), closing: check('closing', period.to) } };
  }, [d, ok, owner, period.from, period.to]);
  return { ...rest, data: demo ?? live };
}

const BY: Record<GroupBy, string> = { design: 'Design', size: 'Size', category: 'Category', brand: 'Brand', place: 'Place', lot: 'Lot' };
const day = (d: string) => formatDate(`${d}T12:00:00`);

/** Stock on any day, and how it changed in between. The value is for the owner only, and stands beside the books. */
export function StockOnDay() {
  const d = useData();
  const [mode, setMode] = useState<'day' | 'period'>('day');
  const [on, setOn] = useState(localDay);
  const [range, setRange] = useState<Period>(() => quickPeriod('month'));
  const [by, setBy] = useState<GroupBy>('design');
  const [place, setPlace] = useState('');
  const period = mode === 'day' ? { from: on, to: on } : range;
  const view = usePeriodStock(period);
  const wrong = periodError(period);
  return (
    <div className="space-y-3">
      <Tabs value={mode} onChange={setMode} options={[{ id: 'day', label: 'On one day' }, { id: 'period', label: 'From day to day' }]} />
      {mode === 'day' ? (
        <Field label="Stock at the end of"><input type="date" className={`${inputClass} !w-48`} max={localDay()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
      ) : <PeriodPicker value={range} onChange={setRange} />}
      {wrong ? (mode === 'day' ? <p role="alert" className="text-sm text-rose-700">Choose the day</p> : null) : (
        <Loaded view={view}>
          {(data) => {
            const rows = place ? data.rows.filter((r) => r.locationId === place) : data.rows;
            const lines = groupStock(rows, by, d, data.costs);
            return (
              <>
                <Totals lines={lines} mode={mode} money={data.costs !== null} />
                {data.checks && !place ? <BooksCheck checks={data.checks} period={period} mode={mode} /> : null}
                <ReportTable
                  title={mode === 'day' ? 'Stock on a day' : 'Stock from day to day'} file={`stock-${period.from}${mode === 'day' ? '' : `-${period.to}`}`} rows={mode === 'day' ? lines.filter((l) => l.closing !== 0) : lines} keyOf={(l) => l.key}
                  columns={columnsOf(by, mode, data.costs !== null, brandsOf(d.designs).length > 0)} empty="No pairs on this day."
                  subtitle={`${mode === 'day' ? `End of ${day(on)}` : `${day(range.from)} to ${day(range.to)}`}${place ? `, ${place === ON_THE_WAY ? 'on the way' : d.locations.find((l) => l.id === place)?.name}` : ', all places'}`}
                >
                  <select aria-label="Group by" className={`${inputClass} !w-36`} value={by} onChange={(e) => setBy(e.target.value as GroupBy)}>
                    {(Object.keys(BY) as GroupBy[]).map((k) => <option key={k} value={k}>By {BY[k].toLowerCase()}</option>)}
                  </select>
                  {d.locations.length > 1 ? (
                    <select aria-label="Place" className={`${inputClass} !w-48`} value={place} onChange={(e) => setPlace(e.target.value)}>
                      <option value="">All places</option>
                      {d.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                      <option value={ON_THE_WAY}>On the way</option>
                    </select>
                  ) : null}
                </ReportTable>
                {mode === 'period' ? <Reasons rows={rows} /> : null}
                <p className="text-xs text-slate-500">
                  A lot counts from the day it was entered, also when it came earlier.{data.costs ? ' The value is the cost of each lot as it is now: vendor price with freight, without GST that is claimed back.' : ''}
                </p>
              </>
            );
          }}
        </Loaded>
      )}
    </div>
  );
}

function Totals({ lines, mode, money }: { lines: readonly StockLine[]; mode: 'day' | 'period'; money: boolean }) {
  const sum = (k: 'opening' | 'closing' | 'openingValue' | 'closingValue') => lines.reduce((a, l) => a + l[k], 0);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {mode === 'period' ? <Stat label="Pairs at the start" value={String(sum('opening'))} /> : null}
      <Stat label={mode === 'period' ? 'Pairs at the end' : 'Pairs'} value={String(sum('closing'))} />
      {money && mode === 'period' ? <Stat label="Value at the start" value={formatINR(sum('openingValue'))} /> : null}
      {money ? <Stat label={mode === 'period' ? 'Value at the end' : 'Value at cost'} value={formatINR(sum('closingValue'))} /> : null}
    </div>
  );
}

function columnsOf(by: GroupBy, mode: 'day' | 'period', money: boolean, brands: boolean): ReportColumn<StockLine>[] {
  const n = (head: string, value: (l: StockLine) => number): ReportColumn<StockLine> => ({ head, kind: 'number', value, total: true });
  const detail: Partial<Record<GroupBy, string>> = { design: 'Design no.', size: 'Colour and size', lot: 'Vendor' };
  return [
    { head: BY[by] === 'Size' ? 'Design' : BY[by], value: (l) => l.name },
    ...(detail[by] ? [{ head: detail[by], value: (l: StockLine) => l.detail }] : []),
    ...(brands && (by === 'design' || by === 'size') ? [{ head: 'Brand', value: (l: StockLine) => l.brand }] : []),
    ...(mode === 'period'
      ? [
        n('At the start', (l) => l.opening), n('Received', (l) => l.received), n('Came back', (l) => l.returned), n('Sold', (l) => 0 - l.sold), n('To vendor', (l) => 0 - l.sentBack),
        n('Between places', (l) => l.moved), n('Counted or adjusted', (l) => l.adjusted), n('At the end', (l) => l.closing),
      ]
      : [n('Pairs', (l) => l.closing)]),
    ...(money ? [{ head: 'Value at cost', kind: 'money' as const, value: (l: StockLine) => l.closingValue, total: true }] : []),
  ];
}

function BooksCheck({ checks, period, mode }: { checks: { opening: StockCheck; closing: StockCheck }; period: Period; mode: 'day' | 'period' }) {
  const shown = mode === 'day' ? [{ day: period.to, c: checks.closing }] : [{ day: addDays(period.from, -1), c: checks.opening }, { day: period.to, c: checks.closing }];
  return (
    <Card title="Beside the books">
      {shown.map(({ day: when, c }) => (
        <div key={when} className="text-sm">
          <p className={difference(c) === 0 ? 'text-emerald-800' : 'font-medium text-amber-900'}>
            End of {day(when)}: stock {formatINR(c.stock)}, stock account in the books {formatINR(c.books)}. {difference(c) === 0 ? 'They agree.' : `Difference ${formatINR(difference(c))}.`}
          </p>
          {difference(c) !== 0 ? (
            <ul className="mt-1 list-disc pl-5 text-slate-700">
              {c.causes.map((x) => <li key={x.text}>{x.text}: {formatINR(x.amount)}</li>)}
              {c.causes.length === 0 ? <li>It can come from a bill cancelled later or a lot corrected later.</li> : null}
            </ul>
          ) : null}
        </div>
      ))}
    </Card>
  );
}

function Reasons({ rows }: { rows: readonly LotRow[] }) {
  return (
    <ReportTable
      title="Pairs by reason" file="stock-by-reason" rows={byKind(rows)} keyOf={(r) => r.kind}
      columns={[
        { head: 'Reason', value: (r) => KIND_LABEL[r.kind] }, { head: 'In', kind: 'number', value: (r) => r.in, total: true },
        { head: 'Out', kind: 'number', value: (r) => r.out, total: true }, { head: 'Change', kind: 'number', value: (r) => r.in - r.out, total: true },
      ]}
    />
  );
}
