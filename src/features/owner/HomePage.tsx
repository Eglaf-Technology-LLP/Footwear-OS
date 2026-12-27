import { useEffect, useMemo, useState } from 'react';
import { CircleAlert, Footprints, Gauge } from 'lucide-react';
import { useMe } from '../../components/kit';
import { allVouchers } from '../../data/books';
import { isLate, useCare } from '../../data/care';
import { isLateDelivery, reasons, useCounterWork } from '../../data/counterWork';
import { partyBooks, useKarigar } from '../../data/karigarStore';
import { deskFrom, OLD_DAYS, type Desk, type DeskSales, type DueOrders } from '../../data/desk';
import { LIVE } from '../../data/mode';
import { isOpenOrder, useOnline } from '../../data/onlineStore';
import { stageOf, useOrders } from '../../data/ordersStore';
import { localDay } from '../../data/purchase';
import { useReorder } from '../../data/reorderStore';
import { change, count } from '../../data/reports';
import { useSelling } from '../../data/sellingStore';
import { useApprovals, useData } from '../../data/store';
import { orderStatus, sentByVariant } from '../../data/wholesale';
import { useWholesale } from '../../data/wholesaleStore';
import { formatINR } from '../../domain/money';
import { go } from '../../lib/router';
import { formatDate, formatDateTime } from '../../lib/util';
import { useWatch } from '../../live/actions/counterWork';
import { useLive } from '../../live/engine';
import { liveRoutes } from '../../live/routes';
import { ModuleGate } from '../../live/ModuleGate';
import { useOutbox, waiting } from '../../live/outbox';
import { GROUP_LOOK, MODULES } from '../../modules';
import { useWaiting } from '../missed/useFree';
import { MenuLists } from '../menu/MenuPage';

/** The first thing an owner or a manager sees on their own login: how the shop stands, and what waits for them. */
export function HomePage() {
  const me = useMe();
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight"><span className="rounded-xl bg-brand-100 p-2 text-brand-700"><Gauge size={20} /></span> Shop today, {formatDate(new Date().toISOString())}</h2>
          <a href="#everything" onClick={(e) => { e.preventDefault(); document.getElementById('everything')?.scrollIntoView({ behavior: 'smooth' }); }} className="rounded-xl bg-white px-3.5 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50">All screens</a>
        </div>
        {LIVE ? <ModuleGate route="home"><LiveDesk owner={me.role === 'owner'} /></ModuleGate> : <DemoDesk owner={me.role === 'owner'} />}
        <div id="everything" className="space-y-5 border-t border-slate-200 pt-5"><MenuLists /></div>
      </div>
    </div>
  );
}

function LiveDesk({ owner }: { owner: boolean }) {
  const desk = useSelling((s) => s.desk);
  const online = useLive((s) => s.online);
  // Approvals are heard of faster than the rest, and they end by themselves.
  const requests = useApprovals((s) => s.requests);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  if (!desk) return null;
  const approvals = requests.filter((r) => r.status === 'pending' && Date.parse(r.expiresAt) > now).length;
  return (
    <>
      {online ? null : <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">No internet. These figures are from the last time the server was heard.</p>}
      {/* A page left open over midnight still has the figures of yesterday. */}
      {desk.day === localDay() ? null : <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">These figures are of {formatDate(`${desk.day}T12:00:00`)}. The figures of today come when the server answers.</p>}
      <DeskView d={{ ...desk, approvals }} owner={owner} />
    </>
  );
}

function DemoDesk({ owner }: { owner: boolean }) {
  const data = useData();
  const receipts = useKarigar((s) => s.receipts);
  const orders = useOrders((s) => s.orders);
  const web = useOnline((s) => s.orders);
  const whole = useWholesale();
  const minimums = useReorder((s) => s.min);
  const notes = useSelling((s) => s.notes);
  const requests = useApprovals((s) => s.requests);
  const desk = useMemo(() => {
    const books = allVouchers(data);
    return deskFrom({
      data, books, vendorBooks: partyBooks(books, receipts), notes, minimums, owner, today: localDay(),
      weddingReady: orders.filter((o) => !['delivered', 'cancelled'].includes(stageOf(o))).map((o) => o.readyBy),
      online: web.filter(isOpenOrder).map((o) => o.status),
      wholesaleDue: whole.orders.filter((o) => !['sent', 'closed'].includes(orderStatus(o, sentByVariant(o.id, whole.dispatches, data.bills)))).map((o) => o.dueOn),
      approvals: requests.filter((r) => r.status === 'pending').length,
    });
  }, [data, receipts, orders, web, whole, minimums, notes, requests, owner]);
  return <DeskView d={desk} owner={owner} />;
}

const money = (n: number) => formatINR(n, true);

/** Only screens this person may open; the figure itself is shown to every senior. */
function useOpen(): (route: string) => (() => void) | undefined {
  const me = useMe();
  return (route) => {
    const module = MODULES.find((m) => m.route === route);
    return module?.roles.includes(me.role) && (!LIVE || liveRoutes(false).includes(route)) ? () => go(route) : undefined;
  };
}

function Tile({ label, value, hint, tone, route, hero = false, wide = false }: { label: string; value: string; hint?: string | undefined; tone?: 'good' | 'bad' | undefined; route: string; hero?: boolean; wide?: boolean }) {
  const open = useOpen()(route);
  const module = MODULES.find((m) => m.route === route);
  const inside = hero ? (
    <>
      <span className="block text-sm font-medium text-brand-100">{label}</span>
      <span className="num mt-1 block text-4xl font-bold tracking-tight">{value}</span>
      {hint ? <span className="mt-auto block pt-3 text-sm text-brand-100">{hint}</span> : null}
      <Footprints size={132} strokeWidth={1} aria-hidden className="pointer-events-none absolute -right-4 -bottom-6 -rotate-12 text-brand-600" />
    </>
  ) : (
    <>
      <span className="flex w-full items-start justify-between gap-2 text-xs font-medium text-slate-500">
        {label}
        {module ? <span className={`-mt-0.5 -mr-0.5 shrink-0 rounded-lg p-1.5 ${GROUP_LOOK[module.group]}`}><module.icon size={14} /></span> : null}
      </span>
      <span className={`num mt-0.5 block text-xl font-bold ${tone === 'bad' ? 'text-rose-700' : tone === 'good' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</span>
      {hint ? <span className="mt-0.5 block text-xs text-slate-500">{hint}</span> : null}
    </>
  );
  const look = hero
    ? 'relative isolate col-span-2 flex w-full flex-col items-start overflow-hidden rounded-3xl bg-brand-800 p-5 text-left text-white lg:row-span-2 [&>span]:relative [&>span]:z-10'
    : `flex w-full flex-col items-start rounded-2xl bg-white p-3 text-left ring-1 ring-slate-200 ${wide ? 'col-span-2 sm:col-span-1 lg:col-span-2' : ''}`;
  return open ? <button type="button" onClick={open} className={`${look} transition ${hero ? 'hover:bg-brand-900' : 'hover:shadow-md hover:ring-brand-400'}`}>{inside}</button> : <div className={look}>{inside}</div>;
}

const against = (now: number, before: number, when: string) => {
  const c = change(now, before);
  return c === null ? `Nothing ${when} to compare with` : `${c > 0 ? '+' : ''}${c}%, was ${money(before)} ${when}`;
};
const ofSales = (s: DeskSales) => `${count(s.bills, 'bill')}, ${count(s.pairs, 'pair')}${s.returned ? `, ${s.returned} returned` : ''}`;
const orders = (o: DueOrders) => (o.open === 0 ? 'None open' : [o.late ? `${o.late} late` : '', o.soon ? `${o.soon} due in 7 days` : ''].filter(Boolean).join(', ') || 'None due in 7 days');

export function DeskView({ d, owner }: { d: Desk; owner: boolean }) {
  const papers = waiting(useOutbox((s) => s.items));
  const refused = papers.filter((p) => p.error).length;
  const people = useWaiting().filter((w) => w.here && !w.request.toldAt).length;
  const lateRepairs = useCare((s) => s.repairs).filter((r) => isLate(r)).length;
  const lateDeliveries = useCounterWork((s) => s.deliveries).filter((x) => isLateDelivery(x)).length;
  // An older database does not answer this; then the line is just not there.
  const odd = useWatch({ from: localDay(), to: localDay() }).data?.people.filter((p) => reasons(p).length > 0).length ?? 0;
  const net = (mode: 'cash' | 'upi' | 'card') => (d.ways.received[mode] ?? 0) - (d.ways.returned[mode] ?? 0);
  const todo: { text: string; route: string }[] = [
    ...(d.approvals ? [{ text: `${count(d.approvals, 'approval')} waiting for you`, route: 'owner' }] : []),
    ...(refused ? [{ text: `${count(refused, 'paper')} of this device refused by the server. Tap the badge at the top.`, route: '' }] : []),
    ...d.shifts.filter((s) => s.old).map((s) => ({ text: `${s.name}: the shift of ${formatDateTime(s.openedAt)} was never closed`, route: 'day-end' })),
    ...(d.promised ? [{ text: `${count(d.promised, 'customer')} promised to pay by today`, route: 'collections' }] : []),
    ...(d.vendors.overdue ? [{ text: `${money(d.vendors.overdue)} to vendors is past its day`, route: 'payables' }] : []),
    ...(d.wedding.late ? [{ text: `${count(d.wedding.late, 'wedding order')} past the ready day`, route: 'orders' }] : []),
    ...(d.wholesale.late ? [{ text: `${count(d.wholesale.late, 'wholesale order')} past the promised day`, route: 'wholesale' }] : []),
    ...(d.online.fresh ? [{ text: `${count(d.online.fresh, 'new online order')} to answer`, route: 'online' }] : []),
    ...(people ? [{ text: `${count(people, 'customer')} to tell: the size they asked for has come`, route: 'missed' }] : []),
    ...(lateRepairs ? [{ text: `${count(lateRepairs, 'repair')} past the promised day`, route: 'repairs' }] : []),
    ...(lateDeliveries ? [{ text: `${count(lateDeliveries, 'home delivery').replace(/ys$/, 'ies')} past the day`, route: 'deliveries' }] : []),
    ...(odd ? [{ text: `Unusual activity today: ${odd === 1 ? '1 person' : `${odd} people`}`, route: 'watch' }] : []),
  ];
  return (
    <div className="space-y-5">
      {todo.length > 0 ? (
        <section aria-label="Waiting for you" className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-900"><CircleAlert size={16} /> Waiting for you</h3>
          <ul className="mt-1.5 space-y-1 text-sm">
            {todo.map((t) => <li key={t.text}>{t.route ? <button type="button" className="text-left font-medium text-amber-900 underline underline-offset-2" onClick={() => go(t.route)}>{t.text}</button> : <span className="text-amber-900">{t.text}</span>}</li>)}
          </ul>
        </section>
      ) : null}
      <Group name="Sales" five>
        <Tile label="Sold today, less returns" value={money(d.today.sales)} hint={ofSales(d.today)} route="day-end" hero />
        <Tile label="Against yesterday" value={money(d.yesterday.sales)} hint={`Whole day: ${ofSales(d.yesterday)}`} route="reports" />
        <Tile label="This month" value={money(d.month.sales)} hint={against(d.month.sales, d.monthBefore.sales, 'on the same days last month')} route="reports" wide={owner} />
        <Tile label="Bills and pairs this month" value={`${d.month.bills} / ${d.month.pairs}`} hint={`Last month, same days: ${d.monthBefore.bills} / ${d.monthBefore.pairs}`} route="reports" />
        {owner ? <Tile label="Profit on pairs today" value={money(d.today.profit ?? 0)} hint="Before rent, salary and other costs" tone={(d.today.profit ?? 0) < 0 ? 'bad' : 'good'} route="reports" /> : null}
        {owner ? <Tile label="Profit on pairs this month" value={money(d.month.profit ?? 0)} hint={against(d.month.profit ?? 0, d.monthBefore.profit ?? 0, 'on the same days last month')} tone={(d.month.profit ?? 0) < 0 ? 'bad' : 'good'} route="reports" /> : null}
      </Group>
      <Group name="Money">
        <Tile label="UPI today" value={money(net('upi'))} hint={d.ways.returned.upi ? 'Less money given back' : undefined} route="day-end" />
        <Tile label="Card today" value={money(net('card'))} route="day-end" />
        {d.shifts.length === 0 ? <Tile label="Cash in the drawers" value="No shift open" hint={`Cash sales today ${money(net('cash'))}`} route="day-end" /> : null}
        {d.shifts.map((s) => <Tile key={`${s.name}${s.openedAt}`} label={`Cash expected: ${s.name}`} value={money(s.cash)} hint={`Shift open since ${formatDateTime(s.openedAt)}`} tone={s.old ? 'bad' : undefined} route="day-end" />)}
        <Tile label="Customers owe us" value={money(d.udhaar.owed)} hint={count(d.udhaar.people, 'customer')} route="collections" />
        <Tile label="Udhaar past its day" value={money(d.udhaar.overdue)} hint={count(d.udhaar.latePeople, 'customer')} tone={d.udhaar.overdue ? 'bad' : undefined} route="collections" />
        <Tile label="We owe vendors" value={money(d.vendors.owed)} hint={d.vendors.overdue ? `${money(d.vendors.overdue)} past its day` : 'Nothing past its day'} route="payables" />
        <Tile label="To pay in 7 days" value={money(d.vendors.week)} route="payables" />
      </Group>
      <Group name="Stock and orders">
        <Tile label="Sizes below your minimum" value={String(d.stock.low)} hint={d.stock.minimums ? `of ${count(d.stock.minimums, 'size')} with a minimum` : 'No minimum is set yet'} tone={d.stock.low ? 'bad' : undefined} route="reorder" />
        <Tile label={`Pairs older than ${OLD_DAYS} days`} value={String(d.stock.old)} route="reorder" />
        <Tile label="Wedding orders" value={String(d.wedding.open)} hint={orders(d.wedding)} tone={d.wedding.late ? 'bad' : undefined} route="orders" />
        <Tile label="Online orders" value={String(d.online.open)} hint={d.online.fresh ? `${d.online.fresh} new` : 'None new'} route="online" />
        <Tile label="Wholesale orders" value={String(d.wholesale.open)} hint={orders(d.wholesale)} tone={d.wholesale.late ? 'bad' : undefined} route="wholesale" />
        <Tile label="Approvals waiting" value={String(d.approvals)} route="owner" />
        <Tile label="Not sent from this device" value={String(papers.length)} hint={refused ? `${refused} refused` : 'Each counter shows its own'} tone={refused ? 'bad' : undefined} route="bills" />
      </Group>
    </div>
  );
}

function Group({ name, five = false, children }: { name: string; five?: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={name}>
      <h3 className="mb-2 text-sm font-semibold text-slate-600">{name}</h3>
      <div className={`grid grid-flow-row-dense grid-cols-2 gap-2 sm:grid-cols-3 ${five ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>{children}</div>
    </section>
  );
}
