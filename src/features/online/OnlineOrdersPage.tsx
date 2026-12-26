import { useState } from 'react';
import { Copy, ExternalLink, Globe, MessageCircle } from 'lucide-react';
import { DesignImage } from '../../components/DesignImage';
import { Card, Page, Tabs, attempt, useMe, waLink, type ModuleProps } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { isSenior } from '../../data/customers';
import { buildOrderBill, itemLabel, statusOf, type OnlineOrder, type ShownStatus } from '../../data/online';
import { acceptOrder, billOrder, isOpenOrder, publishAll, rejectOrder, saveOnlineConfig, sendOut, setPublished, useOnline } from '../../data/onlineStore';
import { useData } from '../../data/store';
import type { Settings } from '../../data/types';
import { formatINR } from '../../domain/money';
import { formatDateTime } from '../../lib/util';
import { Field, inputClass } from '../stockin/Field';
import { useNow } from './CatalogPage';

const STATUS: Record<ShownStatus, { label: string; tone: string }> = {
  new: { label: 'New', tone: 'bg-indigo-100 text-indigo-900' },
  accepted: { label: 'Pairs kept aside', tone: 'bg-emerald-100 text-emerald-900' },
  expired: { label: 'Time over, pairs are free again', tone: 'bg-amber-100 text-amber-900' },
  out: { label: 'Out for delivery', tone: 'bg-sky-100 text-sky-900' },
  billed: { label: 'Billed', tone: 'bg-slate-100 text-slate-700' },
  rejected: { label: 'Rejected', tone: 'bg-rose-100 text-rose-900' },
  cancelled: { label: 'Cancelled by customer', tone: 'bg-slate-100 text-slate-700' },
};
const rejectReason = (o: OnlineOrder) => o.history.find((h) => h.status === 'rejected')?.text;

function replyText(o: OnlineOrder, status: ShownStatus, settings: Settings): string {
  const body: Record<ShownStatus, string> = {
    new: 'We have your order and are checking the pairs.',
    accepted: o.method === 'store' ? `Your pairs are kept aside till ${o.hold ? formatDateTime(o.hold.until) : ''}. Please come to ${settings.storeName}, ${settings.address}.` : 'Your order is accepted and will be sent to you.',
    expired: 'The time to keep your pairs aside is over. Do you still want them?',
    out: 'Your order is on the way. Please keep the payment ready.',
    billed: `Thank you! Bill ${o.billNo ?? ''}.`,
    rejected: `Sorry, we cannot take this order: ${rejectReason(o) ?? ''}`,
    cancelled: 'Your order is cancelled.',
  };
  return `Namaste ${o.name}, order ${o.no}, ${formatINR(o.total, true)}.\n${body[status]}\n${settings.businessName}`;
}

export function OnlineOrdersPage({ notify }: ModuleProps) {
  const me = useMe();
  const senior = isSenior(me.role);
  const data = useData();
  const { orders, published, config } = useOnline();
  const now = useNow();
  const [tab, setTab] = useState<'open' | 'done' | 'catalog'>('open');
  const [rejecting, setRejecting] = useState<OnlineOrder | null>(null);
  const [reason, setReason] = useState('');
  const [billing, setBilling] = useState<{ order: OnlineOrder; total: number } | null>(null);
  const [mode, setMode] = useState<'cash' | 'upi' | 'card'>('cash');
  const [reference, setReference] = useState('');
  const [form, setForm] = useState(config);

  const link = `${window.location.origin}${window.location.pathname}#/catalog`;
  const open = orders.filter(isOpenOrder);
  const shown = tab === 'open' ? open : orders.filter((o) => !isOpenOrder(o));

  return (
    <Page icon={Globe} title="Online orders" hint="Orders from the catalog link">
      <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
        The link is a preview for now: until the server is connected, the catalog works only in this browser. A customer who opens it on their phone will not see your shop.
      </p>
      <Tabs
        value={tab}
        onChange={setTab}
        options={[{ id: 'open', label: `Open (${open.length})` }, { id: 'done', label: 'Finished' }, { id: 'catalog', label: 'Catalog and link' }]}
      />
      {tab === 'catalog' ? (
        <div className="space-y-4">
          <Card title="Link to share">
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 rounded-lg bg-slate-100 px-3 py-2 text-xs break-all">{link}</code>
              <Button onClick={() => void navigator.clipboard?.writeText(link).then(() => notify('Link copied'), () => notify('Could not copy. Select the link and copy it.', 'warn'))}><Copy size={15} /> Copy</Button>
              <Button onClick={() => window.open(link, '_blank')}><ExternalLink size={15} /> Open</Button>
            </div>
          </Card>
          <Card title="What customers can see">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-slate-600">{published.length === 0 ? 'Nothing is shown yet. Tick the designs customers may see.' : `${published.length} design(s) shown`}</p>
              {senior ? <Button onClick={() => attempt(notify, () => `${publishAll(me.id)} designs are now in the catalog`)}>Show all designs</Button> : null}
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {data.designs.map((d) => (
                <li key={d.id}>
                  <label className="flex items-center gap-3 rounded-xl p-2 text-sm ring-1 ring-slate-200">
                    <input
                      type="checkbox"
                      disabled={!senior}
                      checked={published.includes(d.id)}
                      onChange={(e) => attempt(notify, () => setPublished(d.id, e.target.checked, me.id))}
                    />
                    <DesignImage design={d} className="h-10 w-12" />
                    <span>{d.name}<span className="block text-xs text-slate-500">{d.designNo}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </Card>
          {senior ? (
            <Card title="Order settings">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.takingOrders} onChange={(e) => setForm({ ...form, takingOrders: e.target.checked })} /> Take orders online</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.delivery} onChange={(e) => setForm({ ...form, delivery: e.target.checked })} /> Offer delivery, pay on delivery</label>
                <Field label="Keep accepted pairs aside for (hours)">
                  <input className={`num ${inputClass}`} inputMode="numeric" value={form.holdHours || ''} onChange={(e) => setForm({ ...form, holdHours: Number(e.target.value.replace(/\D/g, '').slice(0, 3)) })} />
                </Field>
                <Field label="Delivery line shown to customers">
                  <input className={inputClass} value={form.deliveryNote} placeholder="In the city, 1 to 2 days" onChange={(e) => setForm({ ...form, deliveryNote: e.target.value })} />
                </Field>
              </div>
              <Button tone="primary" className="mt-3" onClick={() => attempt(notify, () => (saveOnlineConfig(form, me.id), 'Settings saved'))}>Save settings</Button>
            </Card>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {shown.length === 0 ? <p className="rounded-2xl bg-white p-10 text-center text-slate-500 ring-1 ring-slate-200">{tab === 'open' ? 'No order is waiting' : 'No finished order yet'}</p> : null}
          {shown.map((o) => {
            const status = statusOf(o, now);
            const bill = data.bills.find((b) => b.id === o.billId);
            const why = rejectReason(o);
            return (
              <section key={o.id} aria-label={`Order ${o.no}`} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="num font-semibold">{o.no}</span>
                    <span className={`ml-2 rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS[status].tone}`}>{STATUS[status].label}</span>
                    {bill?.status === 'cancelled' ? <span className="ml-2 text-xs font-medium text-rose-700">Bill was cancelled</span> : null}
                    <p className="mt-1 text-sm">{o.name}{o.mobile ? ` · ${isOpenOrder(o) || senior ? o.mobile : `******${o.mobile.slice(-4)}`}` : ''}</p>
                    <p className="text-xs text-slate-500">{formatDateTime(o.at)}</p>
                  </div>
                  <div className="text-right">
                    <div className="num font-semibold">{formatINR(o.total, true)}</div>
                    <div className="text-xs text-slate-500">{o.method === 'store' ? 'Pays at the store' : 'Pays on delivery'}</div>
                  </div>
                </div>
                <ul className="mt-2 text-sm text-slate-700">{o.lines.map((l) => <li key={l.variantId}>{l.qty} × {itemLabel(data, l.variantId)}</li>)}</ul>
                {o.address && (isOpenOrder(o) || senior) ? <p className="mt-2 text-sm">Deliver to: {o.address}</p> : null}
                {o.note ? <p className="mt-1 text-sm">Customer says: {o.note}</p> : null}
                {status === 'accepted' && o.hold ? (
                  <p className="mt-2 text-sm text-emerald-800">Take these pairs off the shelf at {data.locations.find((l) => l.id === o.hold?.locationId)?.name}. Kept till {formatDateTime(o.hold.until)}.</p>
                ) : null}
                {why ? <p className="mt-2 text-sm text-rose-800">Reason: {why}</p> : null}
                {o.billNo ? <p className="num mt-2 text-sm">Bill {o.billNo}</p> : null}
                {isOpenOrder(o) ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {status === 'new' || status === 'expired' ? (
                      <Button tone="primary" onClick={() => attempt(notify, () => (acceptOrder(o.id, me.id), `Pairs kept aside for ${config.holdHours} hours`))}>{status === 'new' ? 'Accept' : 'Accept again'}</Button>
                    ) : (
                      <Button tone="primary" onClick={() => attempt(notify, () => { setBilling({ order: o, total: buildOrderBill(data, orders, o, me.id, Date.now()).result.total }); setMode('cash'); setReference(''); })}>Make the bill</Button>
                    )}
                    {status === 'accepted' && o.method === 'delivery' ? <Button onClick={() => attempt(notify, () => (sendOut(o.id, me.id), 'Marked as sent'))}>Sent for delivery</Button> : null}
                    <a className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium text-emerald-700 ring-1 ring-emerald-300" href={waLink(o.mobile, replyText(o, status, data.settings))} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp reply</a>
                    <Button tone="ghost" onClick={() => { setRejecting(o); setReason(''); }}>Reject</Button>
                  </div>
                ) : status === 'rejected' && o.mobile && senior ? (
                  <a className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700" href={waLink(o.mobile, replyText(o, status, data.settings))} target="_blank" rel="noreferrer"><MessageCircle size={15} /> Tell the customer</a>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      {rejecting ? (
        <Modal
          title={`Reject order ${rejecting.no}`}
          size="sm"
          onClose={() => setRejecting(null)}
          footer={<div className="flex justify-end"><Button tone="danger" onClick={() => { if (attempt(notify, () => (rejectOrder(rejecting.id, reason, me.id), 'Order rejected'))) setRejecting(null); }}>Reject order</Button></div>}
        >
          <Field label="Reason" hint="The customer sees this"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
        </Modal>
      ) : null}
      {billing ? (
        <Modal
          title={`Bill for order ${billing.order.no}`}
          size="sm"
          onClose={() => setBilling(null)}
          footer={
            <div className="flex justify-end">
              <Button
                tone="success"
                onClick={() => {
                  const ok = attempt(notify, () => `Bill ${billOrder({ id: billing.order.id, mode, reference, staffId: me.id, expected: billing.total }).billNo} saved`);
                  if (ok) setBilling(null);
                }}
              >
                Save bill
              </Button>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-sm">Take <b className="num text-lg">{formatINR(billing.total)}</b> from {billing.order.name}</p>
            {billing.total !== billing.order.total ? <p className="text-sm text-amber-800">The order said {formatINR(billing.order.total)}. The price is lower now, so the customer pays less.</p> : null}
            <Field label="Paid by">
              <select className={inputClass} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
              </select>
            </Field>
            {mode !== 'cash' ? <Field label="Payment number (optional)"><input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} /></Field> : null}
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
