import { useState } from 'react';
import { useOnline } from '../../data/onlineStore';
import { ArrowLeft, TriangleAlert } from 'lucide-react';
import { attempt, Card, PartySelect, Table, useChange, useMe, type Notify } from '../../components/kit';
import { GroupTitle, ScanBox, SizeInputs } from '../../components/SizeGrid';
import { Button } from '../../components/ui';
import { designColours, freeStock, sumByVariant } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { parseRupees } from '../../data/purchase';
import { useCounter, useData } from '../../data/store';
import {
  EMPTY_PACKING, EWAY_LIMIT, isInterState, ORDER_LABEL, orderStatus, packedCount, packScan, packTyped, pendingByVariant, planInvoice, sentByVariant,
  type SalesOrder,
} from '../../data/wholesale';
import { lotsForPacking, useWholesale } from '../../data/wholesaleStore';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { drawer, settingsAt } from '../../live/actions/orderWork';
import * as live from '../../live/actions/wholesale';
import { CounterSelect, useOfficeCounters } from '../../live/OfficeCounter';
import { OfficeSeriesNote } from '../../live/OfficeMoney';
import { Field, inputClass, RupeeInput } from '../stockin/Field';
import { InvoicePaper, PackingPaper } from './Papers';
import { useInvoices, useOwed } from './useOwed';

const NO_FORM = { cash: '', upi: '', upiRef: '', transporterId: '', lrNo: '', vehicleNo: '', ewayNo: '', freight: '', freightBy: 'party' as 'party' | 'us' };

export function OrderDetail({ order, notify, onBack }: { order: SalesOrder; notify: Notify; onBack: () => void }) {
  const me = useMe();
  const data = useData();
  const { designs, variants, batches, movements, parties, locations, settings, staff } = data;
  const bills = useInvoices();
  const cart = useCounter((s) => s.lines);
  const { dispatches, dispatch, setPacking, closeOrder } = useWholesale();
  const packing = useWholesale((s) => s.packing[order.id]) ?? EMPTY_PACKING;
  const [chosen, setChosen] = useState(0);
  const carton = Math.min(chosen, packing.cartons.length - 1);
  const [place, setPlace] = useState(settings.locationId);
  const [form, setForm] = useState(NO_FORM);
  const [why, setWhy] = useState('');
  const [paper, setPaper] = useState<{ kind: 'invoice' | 'packing'; id: string } | null>(null);
  const { owed } = useOwed(order.partyId);
  const { office, counters } = useOfficeCounters(true);
  const [deviceId, setDeviceId] = useState<string>();
  const { busy, run } = useChange(notify);
  // The firm that owns the sending place makes the invoice.
  const firm = settingsAt(place);
  const set = (patch: Partial<typeof NO_FORM>) => setForm((f) => ({ ...f, ...patch }));

  const party = parties.find((p) => p.id === order.partyId);
  const sent = sentByVariant(order.id, dispatches, bills);
  const pending = pendingByVariant(order, sent);
  const status = orderStatus(order, sent);
  const webOrders = useOnline((s) => s.orders);
  const free = sumByVariant(batches, freeStock(movements, place, cart, settings.locationId, webOrders));
  const { count } = packedCount(packing);
  const packed = Object.values(count).reduce((a, n) => a + n, 0);
  const groups = designColours(designs, variants)
    .map((g) => ({ ...g, variants: g.variants.filter((v) => order.lines.some((l) => l.variantId === v.id)) }))
    .filter((g) => g.variants.length > 0);
  const line = (id: string) => order.lines.find((l) => l.variantId === id)!;
  const own = dispatches.filter((d) => d.orderId === order.id);
  const shownPaper = own.find((d) => d.id === paper?.id);
  const inCarton = (i: number) => Object.values(packing.cartons[i] ?? {}).reduce((a, n) => a + n, 0);

  let plan: ReturnType<typeof planInvoice> | null = null;
  let problem = '';
  try {
    if (party && packed > 0) plan = planInvoice(order, lotsForPacking(order, packing, dispatches, place), { ...data, settings: firm }, isInterState(party, firm), me.id);
  } catch (e) {
    problem = e instanceof Error ? e.message : 'Check the pairs';
  }
  const money = (text: string) => (text.trim() === '' ? 0 : parseRupees(text));
  const total = plan?.result.total ?? 0;
  const credit = total - (money(form.cash) ?? 0) - (money(form.upi) ?? 0);

  const read = () => {
    const [cash, upi, freight] = [money(form.cash), money(form.upi), money(form.freight)];
    if (cash === null || upi === null || freight === null) throw new Error('Enter amounts in rupees');
    if (LIVE && cash + upi > total) throw new Error('The money received is more than the invoice');
    const text = (k: 'transporterId' | 'lrNo' | 'vehicleNo' | 'ewayNo') => (form[k].trim() ? { [k]: form[k].trim() } : {});
    return {
      orderId: order.id, place, cash, upi, upiRef: form.upiRef,
      transport: { freight, freightBy: form.freightBy, ...text('transporterId'), ...text('lrNo'), ...text('vehicleNo'), ...text('ewayNo') },
    };
  };
  const send = async () => {
    const done = (no: string, sum: number) => {
      setForm(NO_FORM);
      setChosen(0);
      return `Invoice ${no} made, ${formatINR(sum)}`;
    };
    if (LIVE) await run(async () => done(await live.dispatch({ ...read(), ...(deviceId ? { deviceId } : {}) }), total));
    else attempt(notify, () => { const bill = dispatch(read(), me.id); return done(bill.billNo, bill.total); });
  };
  const close = () => {
    const done = `${order.no} closed`;
    if (LIVE) return void run(async () => { await live.closeOrder(order.id, why); return done; });
    attempt(notify, () => { closeOrder(order.id, why, me.id); return done; });
  };

  const fill = () => {
    let p = packing;
    for (const [id, n] of pending) {
      const more = Math.min(n, free.get(id) ?? 0) - (count[id] ?? 0);
      if (more > 0) p = packTyped(p, carton, id, (p.cartons[carton]?.[id] ?? 0) + more, batches);
    }
    setPacking(order.id, p);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button tone="ghost" onClick={onBack}><ArrowLeft size={16} /> Wholesale</Button>
          <h1 className="text-2xl font-bold tracking-tight">{order.no} · {party?.name}</h1>
          <span className="rounded-full bg-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700">{ORDER_LABEL[status]}</span>
        </div>
        <p className="text-sm text-slate-600">
          {formatDate(order.at)} by {staff.find((s) => s.id === order.by)?.name}
          {order.dueOn ? ` · send by ${formatDate(order.dueOn)}` : ''}
          {order.brokerId ? ` · broker ${parties.find((p) => p.id === order.brokerId)?.name}, ${order.brokerBps / 100}%` : ''}
          {order.note ? ` · ${order.note}` : ''}
          {order.closed ? ` · closed: ${order.closed.reason}` : ''}
        </p>

        <Table
          rows={groups}
          keyOf={(g) => g.key}
          empty=""
          columns={[
            { head: 'Design', cell: (g) => <span className="block min-w-32">{g.design.name}{g.colour ? `, ${g.colour}` : ''}</span> },
            {
              head: 'Sent of ordered, by size',
              cell: (g) => <span className="num flex min-w-44 flex-wrap gap-x-3">{g.variants.map((v) => <span key={v.id}><b>{v.size}</b> {sent.get(v.id) ?? 0}/{line(v.id).qty}</span>)}</span>,
            },
            { head: 'Rate', right: true, cell: (g) => formatINR(line(g.variants[0]!.id).rate) },
          ]}
        />

        {pending.size > 0 ? (
          <>
            <Card title="Pack">
              <div className="space-y-3">
                {me.role === 'owner' || LIVE ? (
                  <Field label="Pairs leave from" className="sm:w-72">
                    <select className={inputClass} value={place} onChange={(e) => setPlace(e.target.value)}>
                      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </Field>
                ) : null}
                <div className="flex flex-wrap gap-1.5">
                  {packing.cartons.map((_, i) => (
                    <button
                      key={i} type="button" aria-pressed={i === carton} onClick={() => setChosen(i)}
                      className={`num rounded-full px-3 py-1.5 text-sm font-medium ${i === carton ? 'bg-brand-800 text-white' : 'bg-white ring-1 ring-slate-300'}`}
                    >
                      Carton {i + 1} ({inCarton(i)})
                    </button>
                  ))}
                  <Button
                    disabled={inCarton(packing.cartons.length - 1) === 0}
                    onClick={() => {
                      setPacking(order.id, { ...packing, cartons: [...packing.cartons, {}] });
                      setChosen(packing.cartons.length);
                    }}
                  >
                    Add carton
                  </Button>
                  <Button onClick={fill}>Put all we have in carton {carton + 1}</Button>
                </div>
                <ScanBox
                  notify={notify}
                  onScan={(batch, v) => {
                    if ((count[v.id] ?? 0) >= (pending.get(v.id) ?? 0)) return notify(`Size ${v.size}: not on this order, or already enough`, 'error');
                    setPacking(order.id, packScan(packing, carton, batch));
                    notify(`Size ${v.size} in carton ${carton + 1}`);
                  }}
                />
                {groups.map((g) => ({ ...g, variants: g.variants.filter((v) => pending.has(v.id)) })).filter((g) => g.variants.length > 0).map((g) => (
                  <section key={g.key} aria-label={g.design.name} className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                    <div className="w-56"><GroupTitle group={g} /></div>
                    <SizeInputs
                      variants={g.variants}
                      label={`Carton ${carton + 1}`}
                      value={(id) => packing.cartons[carton]?.[id] ?? 0}
                      onChange={(id, n) => setPacking(order.id, packTyped(packing, carton, id, n, batches))}
                      hint={(id) => ({
                        text: `need ${pending.get(id)}, have ${free.get(id) ?? 0}`,
                        warn: (count[id] ?? 0) > (pending.get(id) ?? 0) || (count[id] ?? 0) > (free.get(id) ?? 0),
                      })}
                    />
                  </section>
                ))}
                {problem ? <p role="alert" className="text-sm font-medium text-rose-700">{problem}</p> : null}
              </div>
            </Card>

            {plan ? (
              <Card title="Send and make the invoice">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Transporter"><PartySelect label="Transporter" kinds={['transporter']} value={form.transporterId} onChange={(transporterId) => set({ transporterId })} /></Field>
                  <Field label="LR number"><input className={inputClass} value={form.lrNo} onChange={(e) => set({ lrNo: e.target.value })} /></Field>
                  <Field label="Vehicle number"><input className={inputClass} value={form.vehicleNo} onChange={(e) => set({ vehicleNo: e.target.value.toUpperCase() })} /></Field>
                  <Field label="Freight"><RupeeInput value={form.freight} onChange={(e) => set({ freight: e.target.value })} /></Field>
                  <Field label="Who pays the freight">
                    <select className={inputClass} value={form.freightBy} onChange={(e) => set({ freightBy: e.target.value as 'party' | 'us' })}>
                      <option value="party">Retailer pays the transporter</option>
                      <option value="us">We pay the transporter</option>
                    </select>
                  </Field>
                  <Field label="E-way bill number"><input className={inputClass} inputMode="numeric" value={form.ewayNo} onChange={(e) => set({ ewayNo: e.target.value.replace(/\D/g, '').slice(0, 12) })} /></Field>
                  <Field label="Cash received now"><RupeeInput value={form.cash} onChange={(e) => set({ cash: e.target.value })} /></Field>
                  <Field label="UPI received now"><RupeeInput value={form.upi} onChange={(e) => set({ upi: e.target.value })} /></Field>
                  <Field label="UPI reference"><input className={inputClass} value={form.upiRef} onChange={(e) => set({ upiRef: e.target.value })} /></Field>
                </div>
                {total > EWAY_LIMIT ? (
                  <p className="mt-3 flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                    <TriangleAlert size={18} className="shrink-0" />
                    Above ₹50,000: make the e-way bill on the government site before the goods leave. Some states have a higher limit for sales inside the state; ask your CA.
                  </p>
                ) : null}
                <dl className="num mt-3 ml-auto grid max-w-sm grid-cols-2 gap-y-1 text-sm [&>dd]:text-right">
                  <dt>{packed} pairs, without GST</dt><dd>{formatINR(plan.result.taxable)}</dd>
                  {plan.result.igst ? <><dt>IGST (other state)</dt><dd>{formatINR(plan.result.igst)}</dd></> : <><dt>CGST + SGST</dt><dd>{formatINR(plan.result.cgst + plan.result.sgst)}</dd></>}
                  <dt className="font-semibold">Invoice total</dt><dd className="font-semibold">{formatINR(total)}</dd>
                  <dt>On udhaar</dt><dd>{formatINR(credit)}</dd>
                  <dt className="text-slate-500">Will owe / limit</dt>
                  <dd className={owed + credit > (party?.creditLimit ?? 0) ? 'font-semibold text-rose-700' : 'text-slate-500'}>{formatINR(owed + credit, true)} / {formatINR(party?.creditLimit ?? 0, true)}</dd>
                  {me.role === 'owner' ? <><dt className="text-slate-500">Profit before commission</dt><dd className="text-slate-500">{formatINR(plan.result.profit)}</dd></> : null}
                </dl>
                {office && (money(form.cash) ?? 0) > 0 ? <CounterSelect label="Cash goes in the drawer of" counters={counters} value={drawer(deviceId)?.id ?? ''} onChange={setDeviceId} /> : null}
                <div className="mt-3"><OfficeSeriesNote locationId={place} notify={notify} /></div>
                <div className="mt-3 flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void send()}>Send and make invoice</Button></div>
              </Card>
            ) : null}

            <Card title={sent.size > 0 ? 'Rest is not needed?' : 'Order not needed?'}>
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Reason" className="w-full sm:w-72"><input className={inputClass} value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
                <Button disabled={busy} onClick={close}>{sent.size > 0 ? 'Close the rest' : 'Cancel order'}</Button>
              </div>
            </Card>
          </>
        ) : null}

        {own.length > 0 ? (
          <Card title="Sent on this order">
            <ul className="space-y-2 text-sm">
              {own.map((d) => {
                const bill = bills.find((b) => b.id === d.billId);
                return (
                  <li key={d.id} className="flex flex-wrap items-center gap-2">
                    <span className="num font-medium">{bill?.billNo}</span>
                    <span>{formatDate(d.at)} · {formatINR(bill?.total ?? 0)}{bill?.status === 'cancelled' ? ' · CANCELLED' : ''}</span>
                    <Button onClick={() => setPaper({ kind: 'invoice', id: d.id })}>Invoice</Button>
                    <Button onClick={() => setPaper({ kind: 'packing', id: d.id })}>Packing list</Button>
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : null}
      </div>
      {shownPaper && paper?.kind === 'invoice' ? <InvoicePaper dispatch={shownPaper} onClose={() => setPaper(null)} /> : null}
      {shownPaper && paper?.kind === 'packing' ? <PackingPaper dispatch={shownPaper} onClose={() => setPaper(null)} /> : null}
    </div>
  );
}
