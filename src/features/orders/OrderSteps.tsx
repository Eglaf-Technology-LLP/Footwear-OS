import { useState } from 'react';
import { PartySelect, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { books, type Pay } from '../../data/moneyRules';
import { approvalKey, itemColour, itemSize, orderMoney, type Order } from '../../data/orders';
import { askPrice, deliverOrder, missingItems, planDelivery, receiveOrderPairs, sendToKarigar, type DeliveryBill } from '../../data/ordersStore';
import { localDay } from '../../data/purchase';
import { useApprovals, useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { drawer, settingsAt } from '../../live/actions/orderWork';
import * as live from '../../live/actions/orders';
import { CounterSelect, useOfficeCounters } from '../../live/OfficeCounter';
import { LivePay, OfficeSeriesNote } from '../../live/OfficeMoney';
import { amountOf } from '../payables/MoneyParts';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

/** What the karigar must know about each pair. */
const jobNote = (items: Order['items']): string =>
  items.map((i) => [i.person, i.footMm ? `foot ${i.footMm / 10} cm` : '', i.details ?? ''].filter(Boolean).join(', ')).join('; ');

interface StepProps {
  order: Order;
  notify: Notify;
  onDone: () => void;
}

export function SendForm({ order, notify, onDone }: StepProps) {
  const me = useMe();
  const items = missingItems(order).filter((i) => !i.batchId);
  const [karigarId, setKarigarId] = useState('');
  const [dueOn, setDueOn] = useState(order.readyBy);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [advance, setAdvance] = useState('');
  const [pay, setPay] = useState<Pay>({ how: 'cash' });
  const { busy, run } = useChange(notify);
  const save = async () => {
    const read = () => ({ orderId: order.id, karigarId, dueOn, advance: amountOf(advance, 'Advance'), pay, staffId: me.id, rates: Object.fromEntries(items.map((i) => [i.id, amountOf(rates[i.id] ?? '', `${i.person}: wage`)])) });
    const done = (no: number) => `Job ${no} given. Give material and receive the pairs on the Karigar page.`;
    const ok = LIVE ? await run(async () => done(await live.sendToKarigar({ ...read(), note: jobNote(items) }))) : attempt(notify, () => done(sendToKarigar(read()).no));
    if (ok) onDone();
  };
  return (
    <section aria-label="Send to karigar" className="space-y-3 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Karigar"><PartySelect label="Karigar" kinds={['karigar']} value={karigarId} onChange={setKarigarId} /></Field>
        <Field label="Karigar must finish by"><input type="date" className={inputClass} min={localDay()} max={order.functionDate} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
        {items.map((i) => <Field key={i.id} label={`Wage for ${i.person}'s pair`}><RupeeInput value={rates[i.id] ?? ''} onChange={(e) => setRates({ ...rates, [i.id]: e.target.value })} /></Field>)}
        <Field label="Advance to the karigar (optional)"><RupeeInput value={advance} onChange={(e) => setAdvance(e.target.value)} /></Field>
      </div>
      {advance.trim() ? <LivePay value={pay} onChange={setPay} /> : null}
      <Button tone="primary" disabled={busy} onClick={() => void save()}>Give the work</Button>
    </section>
  );
}

export function ReceivePairsForm({ order, notify, onDone }: StepProps) {
  const me = useMe();
  const composition = useData((s) => s.settings.composition);
  const items = missingItems(order).filter((i) => !i.batchId);
  const [vendorId, setVendorId] = useState('');
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [gst, setGst] = useState('');
  const { busy, run } = useChange(notify);
  const save = async () => {
    const read = () => ({ orderId: order.id, vendorId, gst: amountOf(gst, 'GST'), staffId: me.id, costs: Object.fromEntries(items.map((i) => [i.id, amountOf(costs[i.id] ?? '', `${i.person}: cost`)])) });
    const done = (lot: number) => `Pairs are in stock as lot ${lot}`;
    const ok = LIVE ? await run(async () => done(await live.receiveOrderPairs(read()))) : attempt(notify, () => done(receiveOrderPairs(read())));
    if (ok) onDone();
  };
  return (
    <section aria-label="Pairs have come" className="space-y-3 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
      <p className="text-xs text-slate-600">For pairs made or bought at one price, with no material from us. Leave a pair empty if it has not come.</p>
      <Field label="Made or sold by"><PartySelect label="Made or sold by" kinds={['karigar', 'vendor']} value={vendorId} onChange={setVendorId} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((i) => <Field key={i.id} label={`Cost of ${i.person}'s pair`} hint={`Size ${itemSize(i)}, tag: ${itemColour(order, i)}`}><RupeeInput value={costs[i.id] ?? ''} onChange={(e) => setCosts({ ...costs, [i.id]: e.target.value })} /></Field>)}
        {composition ? null : <Field label="GST on their bill"><RupeeInput value={gst} onChange={(e) => setGst(e.target.value)} /></Field>}
      </div>
      <Button tone="primary" disabled={busy} onClick={() => void save()}>Put in stock</Button>
    </section>
  );
}

export function DeliverForm({ order, notify, onDone }: StepProps) {
  const me = useMe();
  useData(); // the bill below is worked out from the latest stock and prices
  const request = useApprovals((s) => s.requests.find((r) => r.lineKey === approvalKey(order.id)));
  const [discount, setDiscount] = useState('');
  const [upi, setUpi] = useState('');
  const [card, setCard] = useState('');
  const [credit, setCredit] = useState('');
  // On an office login the pairs are handed over at a counter, and the cash goes in its drawer.
  const { office, counters } = useOfficeCounters(true);
  const [deviceId, setDeviceId] = useState<string>();
  const counter = office ? drawer(deviceId) : undefined;
  const { busy, run } = useChange(notify);
  let plan: DeliveryBill | null = null;
  let problem = '';
  let extra = 0;
  let other = 0;
  try {
    extra = amountOf(discount, 'Discount');
    plan = counter ? planDelivery(order, extra, me.id, settingsAt(counter.location_id)) : planDelivery(order, extra, me.id);
    other = amountOf(upi, 'UPI') + amountOf(card, 'Card') + amountOf(credit, 'Udhaar');
  } catch (e) {
    problem = e instanceof Error ? e.message : 'Check the amounts';
  }
  const held = orderMoney(order, books(), useData.getState().bills).left;
  const advance = plan ? Math.min(held, plan.bill.total) : 0;
  const balance = plan ? plan.bill.total - advance : 0;
  const cash = balance - other;
  if (!problem && cash < 0) problem = `Only ${formatINR(balance)} is to be paid`;

  const save = async () => {
    const read = (): Parameters<typeof deliverOrder>[0] => {
      if (problem) throw new Error(problem);
      return {
        orderId: order.id, extra, staffId: me.id,
        payments: [
          { mode: 'cash', amount: cash },
          { mode: 'upi', amount: amountOf(upi, 'UPI') },
          { mode: 'card', amount: amountOf(card, 'Card') },
          { mode: 'credit', amount: amountOf(credit, 'Udhaar') },
        ],
      };
    };
    const done = (no: string) => `Bill ${no} saved, order delivered`;
    const ok = LIVE
      ? await run(async () => done(await live.deliverOrder({ ...read(), ...(counter ? { deviceId: counter.id } : {}) })))
      : attempt(notify, () => done(deliverOrder(read()).billNo));
    if (ok) onDone();
  };
  const ask = () => {
    if (LIVE) return void run(async () => { await live.askPrice(order.id, extra, me.id); return 'Sent to the phone'; });
    attempt(notify, () => { askPrice(order.id, extra, me.id); return 'Sent to the phone'; });
  };

  return (
    <section aria-label="Deliver and bill" className="space-y-3 rounded-xl bg-emerald-50/60 p-3 ring-1 ring-emerald-200">
      {office ? <CounterSelect label="Handed over at counter" counters={counters} value={counter?.id ?? ''} onChange={setDeviceId} /> : null}
      {counter ? <OfficeSeriesNote locationId={counter.location_id} notify={notify} /> : null}
      <Field label="Extra discount (optional)"><RupeeInput value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
      {plan && !plan.allowed ? (
        <div role="status" className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <p>{formatINR(plan.check.off, true)} off in all ({plan.check.percent}%) needs approval from the phone.{request?.status === 'pending' ? ' Waiting for the answer.' : ''}{request?.status === 'rejected' ? ' The last request was rejected.' : ''}</p>
          {request?.status === 'pending' ? null : <Button tone="warning" disabled={busy} onClick={ask}>Ask for approval</Button>}
        </div>
      ) : null}
      {plan ? (
        <dl className="num grid grid-cols-[1fr_auto] gap-y-1 text-sm">
          <dt>Bill total{plan.bill.tax ? ` (GST ${formatINR(plan.bill.tax)})` : ''}</dt><dd className="text-right">{formatINR(plan.bill.total)}</dd>
          <dt>Advance already paid</dt><dd className="text-right">- {formatINR(advance)}</dd>
          <dt className="font-semibold">To pay now</dt><dd className="text-right font-semibold">{formatINR(balance)}</dd>
        </dl>
      ) : null}
      <div className="grid grid-cols-3 gap-3">
        <Field label="UPI"><RupeeInput value={upi} onChange={(e) => setUpi(e.target.value)} /></Field>
        <Field label="Card"><RupeeInput value={card} onChange={(e) => setCard(e.target.value)} /></Field>
        <Field label="Udhaar"><RupeeInput value={credit} onChange={(e) => setCredit(e.target.value)} /></Field>
      </div>
      <p className="num text-sm">{problem ? <span className="font-medium text-rose-700">{problem}</span> : <>Cash to take: <b>{formatINR(cash)}</b></>}</p>
      {held > advance ? <p className="text-xs text-slate-600">{formatINR(held - advance)} of advance is left over. The owner or a manager can give it back after the bill.</p> : null}
      <Button tone="success" onClick={() => void save()} disabled={busy || !plan?.allowed || (office && !counter)}>Save bill and hand over</Button>
    </section>
  );
}
