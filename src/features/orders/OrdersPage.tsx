import { useEffect, useMemo, useState } from 'react';
import { CalendarHeart, Plus, TriangleAlert } from 'lucide-react';
import { Page, useMe, type ModuleProps } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import { allVouchers } from '../../data/books';
import { useKarigar } from '../../data/karigarStore';
import { STAGE_LABEL, orderAlert, orderMoney, orderNo, orderStage, orderTotal, type Order, type OrderAlert, type OrderMoney, type OrderStage } from '../../data/orders';
import { applyDecisions, priceSettled, useOrders } from '../../data/ordersStore';
import { localDay } from '../../data/purchase';
import { stockByBatch } from '../../data/selectors';
import { useApprovals, useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { countOf } from '../payables/MoneyParts';
import { inputClass } from '../stockin/Field';
import { OrderDialog } from './OrderDialog';
import { OrderForm } from './OrderForm';

export interface OrderView {
  order: Order;
  stage: OrderStage;
  money: OrderMoney;
  alert: OrderAlert | null;
  customer: string;
  mobile: string;
}

const COLUMNS: readonly OrderStage[] = ['booked', 'karigar', 'ready', 'delivered'];

/** Wedding and custom orders: booked, made, ready, delivered. */
export function OrdersPage({ notify }: ModuleProps) {
  const me = useMe();
  const senior = me.role === 'owner' || me.role === 'manager';
  const data = useData();
  const orders = useOrders((s) => s.orders);
  const jobs = useKarigar((s) => s.jobs);
  const requests = useApprovals((s) => s.requests);
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<Order | 'new' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const today = localDay();

  // An answer from the owner's phone goes onto its order as soon as it arrives.
  useEffect(() => applyDecisions(), [requests, orders]);

  const views = useMemo(() => {
    const vouchers = allVouchers(data);
    const stock = stockByBatch(data.movements, data.settings.locationId);
    return orders.map((order): OrderView => {
      const stage = orderStage(order, data, stock, jobs);
      const customer = data.parties.find((p) => p.id === order.customerId);
      return { order, stage, money: orderMoney(order, vouchers, data.bills), alert: orderAlert(order, stage, today), customer: customer?.name ?? 'Customer', mobile: customer?.mobile ?? '' };
    });
  }, [data, orders, jobs, today]);

  const q = query.trim().toLowerCase();
  const shown = views
    .filter((v) => !q || v.customer.toLowerCase().includes(q) || v.mobile.includes(q) || orderNo(v.order).toLowerCase().includes(q) || v.order.items.some((i) => i.person.toLowerCase().includes(q)))
    .sort((a, b) => a.order.functionDate.localeCompare(b.order.functionDate));
  const live = views.filter((v) => v.stage !== 'delivered' && v.stage !== 'cancelled');
  const late = live.filter((v) => v.alert?.level === 'late').length;
  const soon = live.filter((v) => v.alert?.level === 'soon').length;
  const cancelled = shown.filter((v) => v.stage === 'cancelled');
  const current = views.find((v) => v.order.id === openId);

  return (
    <Page
      icon={CalendarHeart}
      title="Wedding orders"
      hint="Pairs made or kept for a family function."
      actions={<Button tone="primary" onClick={() => setForm('new')}><Plus size={16} /> New order</Button>}
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Open orders" value={String(live.length)} hint={countOf(live.reduce((a, v) => a + v.order.items.length, 0), 'pair')} />
        <Stat label="Late" value={String(late)} tone={late ? 'bad' : undefined} />
        <Stat label="Due in 3 days" value={String(soon)} />
        {senior ? <Stat label="Advance held" value={formatINR(views.reduce((a, v) => a + v.money.left, 0), true)} hint="customers' money until delivery" /> : <Stat label="Ready to hand over" value={String(live.filter((v) => v.stage === 'ready').length)} />}
      </div>
      <input aria-label="Find an order" className={inputClass} placeholder="Name, mobile or order number" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="grid items-start gap-3 md:grid-cols-2 lg:grid-cols-4">
        {COLUMNS.map((stage) => {
          const all = shown.filter((v) => v.stage === stage);
          const list = stage === 'delivered' && !q ? all.slice(-10).reverse() : all;
          return (
            <section key={stage} aria-label={STAGE_LABEL[stage]} className="rounded-2xl bg-slate-200/60 p-2">
              <h2 className="mb-2 px-1 text-sm font-semibold text-slate-700">{STAGE_LABEL[stage]} <span className="num font-normal text-slate-500">{all.length}</span></h2>
              <div className="space-y-2">
                {list.map((v) => <OrderCard key={v.order.id} view={v} onOpen={() => setOpenId(v.order.id)} />)}
                {list.length === 0 ? <p className="px-1 pb-1 text-xs text-slate-500">None</p> : null}
              </div>
            </section>
          );
        })}
      </div>
      {cancelled.length > 0 ? (
        <details className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <summary className="cursor-pointer text-sm font-semibold text-slate-700">Cancelled orders ({cancelled.length})</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">{cancelled.map((v) => <OrderCard key={v.order.id} view={v} onOpen={() => setOpenId(v.order.id)} />)}</div>
        </details>
      ) : null}
      <p className="text-xs text-slate-500">
        How a custom pair gets on the bill: when it comes from the karigar, the owner or a manager receives it. It enters stock as its own lot with a label like &quot;Maroon (order 12-1)&quot;, so
        its cost and price stay apart from the ordinary pairs, and the final bill sells that exact pair.
      </p>

      {form ? <OrderForm order={form === 'new' ? undefined : form} notify={notify} onClose={() => setForm(null)} onSaved={(o) => { setForm(null); setOpenId(o.id); }} /> : null}
      {current && !form ? <OrderDialog view={current} notify={notify} onClose={() => setOpenId(null)} onEdit={() => setForm(current.order)} /> : null}
    </Page>
  );
}

function OrderCard({ view, onOpen }: { view: OrderView; onOpen: () => void }) {
  const { order, stage, money, alert } = view;
  const waiting = stage === 'booked' && !priceSettled(order);
  return (
    <button type="button" onClick={onOpen} className={`block w-full rounded-xl bg-white p-3 text-left ring-1 hover:ring-indigo-400 ${alert?.level === 'late' ? 'ring-rose-300' : 'ring-slate-200'}`}>
      <span className="flex items-baseline justify-between gap-2">
        <b className="truncate text-sm">{view.customer}</b>
        <span className="num shrink-0 text-xs text-slate-500">{orderNo(order)}</span>
      </span>
      <span className="block text-xs text-slate-600">{order.occasion}, {formatDate(`${order.functionDate}T12:00:00`)} · {countOf(order.items.length, 'pair')}</span>
      <span className="num mt-1 block text-xs">
        {formatINR(orderTotal(order), true)}
        {stage === 'delivered' || stage === 'cancelled' ? '' : money.balance > 0 ? ` · ${formatINR(money.balance, true)} to pay` : ' · fully paid'}
      </span>
      {alert ? <span className={`mt-1.5 flex items-center gap-1 text-xs font-semibold ${alert.level === 'late' ? 'text-rose-700' : 'text-amber-700'}`}><TriangleAlert size={13} className="shrink-0" /> {alert.text}</span> : null}
      {waiting ? <span className="mt-1.5 block text-xs font-semibold text-amber-700">Price needs approval</span> : null}
    </button>
  );
}
