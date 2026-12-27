import { useEffect, useMemo, useState } from 'react';
import { Copy, MessageCircle, MoonStar, Printer } from 'lucide-react';
import { Card, Page, type ModuleProps } from '../../components/kit';
import { Button, PrintPortal, Stat } from '../../components/ui';
import { dayEndFrom, dayEndText, dayTotals, laterChange, wayRows, type DayEnd } from '../../data/dayEnd';
import { LIVE } from '../../data/mode';
import { addDays } from '../../data/period';
import { localDay } from '../../data/purchase';
import { count } from '../../data/reports';
import { useData } from '../../data/store';
import { ACCOUNTS } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { formatDate, formatDateTime, formatTime, printWithPage } from '../../lib/util';
import { loadDayEnd } from '../../live/actions/selling';
import { useLive } from '../../live/engine';
import { loadError } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';

function useDay(day: string, store: string): { data: DayEnd | null; error: string } {
  const base = useData();
  const stamp = useLive((s) => s.snapshot?.stamp);
  const online = useLive((s) => s.online);
  const key = `${day}/${store}`;
  const [got, setGot] = useState<{ key: string; data: DayEnd } | null>(null);
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);
  const demo = useMemo(() => (LIVE || !day ? null : dayEndFrom(base, day, store)), [base, day, store]);
  useEffect(() => {
    if (!LIVE || !day) return;
    let gone = false;
    loadDayEnd(day, store).then(
      (data) => {
        if (gone) return;
        setGot({ key, data });
        setFailed(null);
      },
      (e: unknown) => !gone && setFailed({ key, text: loadError(e) }),
    );
    return () => void (gone = true);
  }, [key, stamp, online]);
  return { data: demo ?? (got?.key === key ? got.data : null), error: failed?.key === key ? failed.text : '' };
}

/** One page for one day of one store, to print, to keep or to send. */
export function DayEndPage({ notify }: ModuleProps) {
  const settings = useData((s) => s.settings);
  const locations = useData((s) => s.locations);
  const today = localDay();
  const [day, setDay] = useState(today);
  const [store, setStore] = useState('');
  const { data, error } = useDay(day, store);
  const name = locations.find((l) => l.id === store)?.name ?? (locations.length > 1 ? 'all stores' : (locations[0]?.name ?? settings.storeName));
  const text = data ? dayEndText(data, day, settings.businessName, name) : '';
  return (
    <Page
      icon={MoonStar} title="Day end" hint="Sales, ways of payment, cash and shifts of one day."
      actions={data ? (
        <>
          <Button onClick={() => void navigator.clipboard.writeText(text).then(() => notify('Copied'), () => notify('The browser did not allow copying', 'error'))}><Copy size={16} /> Copy</Button>
          <a className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(text)}`}><MessageCircle size={16} /> WhatsApp</a>
          <Button tone="primary" onClick={() => printWithPage('size: A4; margin: 12mm')}><Printer size={16} /> Print</Button>
        </>
      ) : null}
    >
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Day"><input type="date" max={today} className={inputClass} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Button disabled={!day} onClick={() => setDay(addDays(day, -1))}>Day before</Button>
        <Button disabled={!day || day >= today} onClick={() => setDay(addDays(day, 1))}>Day after</Button>
        {locations.length > 1 ? (
          <Field label="Store">
            <select className={inputClass} value={store} onChange={(e) => setStore(e.target.value)}>
              <option value="">All stores</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        ) : null}
      </div>
      {error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}{data ? ' What you see is from before.' : ''}</p> : null}
      {!day ? <p className="p-6 text-center text-sm text-slate-600">Choose the day.</p> : data ? <DayView d={data} oneStore={store !== ''} /> : error ? null : <p role="status" className="p-10 text-center text-sm text-slate-600">Loading this day…</p>}
      {data ? (
        <PrintPortal>
          <div className="space-y-3 bg-white text-[11px] text-black">
            <div className="text-center"><div className="text-lg font-bold">{settings.businessName}</div><div>Day end, {name}, {formatDate(`${day}T12:00:00`)}</div></div>
            <DayView d={data} oneStore={store !== ''} />
            <div className="flex justify-between pt-10"><span>Counted by</span><span>Checked by</span></div>
          </div>
        </PrintPortal>
      ) : null}
    </Page>
  );
}

function Lines({ rows }: { rows: readonly (readonly [string, number, boolean?])[] }) {
  return (
    <dl className="num divide-y divide-slate-100 text-sm">
      {rows.map(([label, n, bold]) => <div key={label} className={`flex justify-between gap-3 py-1 ${bold ? 'font-semibold' : ''}`}><dt>{label}</dt><dd>{formatINR(n)}</dd></div>)}
    </dl>
  );
}

function DayView({ d, oneStore }: { d: DayEnd; oneStore: boolean }) {
  const t = dayTotals(d);
  const ways = wayRows(d.ways);
  const given = ways.filter((w) => w.returned > 0);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Sale after returns" value={formatINR(t.net)} hint={`${count(d.sales.bills, 'bill')}, ${count(d.sales.pairs, 'pair')}`} />
        <Stat label="Discount given" value={formatINR(d.sales.discount)} />
        <Stat label="Udhaar given" value={formatINR(t.udhaarGiven)} hint={`Received ${formatINR(t.udhaarBack)}`} />
        <Stat label="Cash difference" value={formatINR(t.difference)} hint={t.open ? `${count(t.open, 'shift')} still open` : count(d.shifts.length, 'shift')} {...(t.difference < 0 ? { tone: 'bad' as const } : {})} />
      </div>
      <div className="grid gap-3 md:grid-cols-2 print:grid-cols-2">
        <Card title="Sales">
          <Lines rows={[
            [`Bills (${d.sales.bills})`, d.bills.total], ...(d.returns.count ? [[`Returns (${d.returns.count}, ${count(d.sales.returned, 'pair')})`, -d.returns.total] as const] : []),
            ['Sale after returns', t.net, true], ...(d.bills.roundOff ? [['Rounding inside the bills', d.bills.roundOff] as const] : []),
          ]} />
          {d.bills.cancelled ? <p className="mt-1 text-xs text-rose-700">{count(d.bills.cancelled, 'bill')} cancelled, not counted</p> : null}
        </Card>
        <Card title="How the bills were paid">
          {ways.length === 0 ? <p className="text-sm text-slate-500">No bill on this day.</p> : <Lines rows={[...ways.filter((w) => w.received).map((w) => [w.name, w.received] as const), ['All bills', d.bills.total, true]]} />}
          {given.length > 0 ? <><h3 className="mt-2 text-xs font-semibold text-slate-600">Given back for returns</h3><Lines rows={given.map((w) => [w.mode === 'credit' ? 'Taken off udhaar' : w.name, w.returned] as const)} /></> : null}
        </Card>
        <Card title="Udhaar received">
          <Lines rows={[['Cash into a drawer', d.collected.drawer], ['UPI, card and bank', d.collected.bank], ['Cash kept outside the counter', d.collected.outside], ['All', t.udhaarBack, true]]} />
          {oneStore ? <p className="mt-1 text-xs text-slate-500">Money that did not go through a drawer belongs to no single store. It is the same on the page of every store.</p> : null}
        </Card>
        <Card title="Cash in and out of the drawers">
          {d.cash.length === 0 ? <p className="text-sm text-slate-500">None on this day, besides bills and returns.</p> : (
            <>
              <ul className="divide-y divide-slate-100 text-sm">
                {d.cash.map((m, i) => (
                  <li key={i} className="flex justify-between gap-3 py-1"><span>{m.reason}<span className="block text-xs text-slate-500">{formatTime(m.at)}, {m.counter}, {m.account ? ACCOUNTS[m.account].name : 'not sorted into an account'}</span></span><span className={`num ${m.kind === 'out' ? 'text-rose-700' : 'text-emerald-700'}`}>{m.kind === 'out' ? '-' : '+'}{formatINR(m.amount)}</span></li>
                ))}
              </ul>
              <Lines rows={[['Put in', t.cashIn, true], ['Taken out', t.cashOut, true], ['of that, shop expenses', t.expenses], ...(t.unsorted ? [['of that, not sorted yet', t.unsorted] as const] : [])]} />
            </>
          )}
        </Card>
      </div>
      {d.shifts.map((s) => (
        <Card key={s.id} title={`Shift ${s.counter}, opened ${formatDateTime(s.openedAt)} by ${s.openedBy}`}>
          <Lines rows={[
            ['Cash at the start', s.opening], ['Cash bills', s.sales], ['Cash given back for returns', -s.returns], ['Put in', s.cashIn], ['Taken out', -s.cashOut],
            ...(laterChange(s) ? [['Changed after the shift was closed', laterChange(s)] as const] : []), ['Drawer should have', s.expected, true],
            ...(s.counted !== undefined ? [['Counted', s.counted] as const, [(s.difference ?? 0) < 0 ? 'Short' : (s.difference ?? 0) > 0 ? 'Extra' : 'Difference', s.difference ?? 0, true] as const] : []),
          ]} />
          <p className="mt-1 text-xs text-slate-500">{s.closedAt ? `Closed ${formatDateTime(s.closedAt)} by ${s.closedBy}` : 'Still open, not counted'}. The whole shift, also when it began on another day.</p>
        </Card>
      ))}
    </div>
  );
}
