import { useState } from 'react';
import { MessageCircle, Pencil, Printer } from 'lucide-react';
import { attempt, useMe, waLink, type Notify } from '../../components/kit';
import { Button, Modal, PrintPortal, Stat } from '../../components/ui';
import { useKarigar } from '../../data/karigarStore';
import type { Pay } from '../../data/moneyRules';
import { STAGE_LABEL, approvalKey, describeItem, itemBatch, orderMessage, orderNo } from '../../data/orders';
import { askPrice, bookedPrice, cancelOrder, priceSettled, refundAdvance, takeAdvance, takeFromStock } from '../../data/ordersStore';
import { stockByBatch } from '../../data/selectors';
import { useApprovals, useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { go } from '../../lib/router';
import { formatDate, formatDateTime, printWithPage } from '../../lib/util';
import { PayPicker, amountOf, rupeeText } from '../payables/MoneyParts';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { DeliverForm, ReceivePairsForm, SendForm } from './OrderSteps';
import type { OrderView } from './OrdersPage';

type Step = 'advance' | 'send' | 'receive' | 'deliver' | 'cancel' | 'refund' | null;
const IN: readonly Pay['how'][] = ['cash', 'upi', 'card', 'bank'];

/** One order: who gets what, the money, and the next step. */
export function OrderDialog({ view, notify, onClose, onEdit }: { view: OrderView; notify: Notify; onClose: () => void; onEdit: () => void }) {
  const { order, stage, money, alert } = view;
  const me = useMe();
  const senior = me.role === 'owner' || me.role === 'manager';
  const data = useData();
  const job = useKarigar((s) => s.jobs.find((j) => j.orderId === order.id && !j.closedAt));
  const request = useApprovals((s) => s.requests.find((r) => r.lineKey === approvalKey(order.id)));
  const [step, setStep] = useState<Step>(null);
  const settled = priceSettled(order);
  const price = bookedPrice(order);
  const customer = data.parties.find((p) => p.id === order.customerId);
  const stock = stockByBatch(data.movements, data.settings.locationId);
  const designName = (id: string) => data.designs.find((d) => d.id === id)?.name ?? 'Design';
  const bill = data.bills.find((b) => b.orderId === order.id && b.status !== 'cancelled');
  const staffName = (id: string) => data.staff.find((s) => s.id === id)?.name ?? '';
  const live = stage !== 'delivered' && stage !== 'cancelled';
  const done = () => setStep(null);
  const slip = <OrderSlip view={view} />;

  return (
    <Modal title={`Order ${orderNo(order)} · ${view.customer}`} size="lg" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span><b>{STAGE_LABEL[stage]}</b> · {order.occasion} on {formatDate(`${order.functionDate}T12:00:00`)} · ready by {formatDate(`${order.readyBy}T12:00:00`)}</span>
          {alert ? <span className={`font-semibold ${alert.level === 'late' ? 'text-rose-700' : 'text-amber-700'}`}>{alert.text}</span> : null}
        </div>
        {order.cancelled ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">Cancelled by {staffName(order.cancelled.by)}: {order.cancelled.reason}. Given back {formatINR(order.cancelled.refunded)}, kept {formatINR(order.cancelled.kept)}.</p> : null}
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Total" value={formatINR(money.total, true)} />
          <Stat label="Advance" value={formatINR(live ? money.left : money.taken, true)} />
          <Stat label="Balance" value={formatINR(live ? money.balance : 0, true)} />
        </div>

        {!settled && live ? (
          <div role="status" className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            <p>
              {formatINR(price.off, true)} off ({price.percent}%) needs approval from the phone before an advance is taken or work starts.{' '}
              {request?.status === 'pending' ? 'Waiting for the answer.' : null}
              {request?.status === 'rejected' ? 'The last request was rejected: change the price.' : null}
              {request?.status === 'countered' && request.decided !== undefined ? `Allowed at most ${formatINR(request.decided, true)} off: change the price.` : null}
            </p>
            {request?.status === 'pending' ? null : <Button tone="warning" onClick={() => attempt(notify, () => { askPrice(order.id, 0, me.id); return 'Sent to the phone'; })}>Ask for approval</Button>}
          </div>
        ) : null}

        <ul aria-label="Pairs" className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
          {order.items.map((i) => {
            const batch = itemBatch(order, i, data, stock);
            return (
              <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                {i.photo ? <img src={i.photo} alt={`Reference for ${i.person}`} className="h-12 w-16 rounded-lg object-cover" /> : null}
                <span className="min-w-0 flex-1">
                  {describeItem(i, designName(i.designId))}
                  {live ? <span className={`block text-xs ${batch ? 'text-emerald-700' : 'text-slate-500'}`}>{batch ? (i.batchId ? `Keep aside from lot ${batch.lotNo}` : `In stock, lot ${batch.lotNo}`) : 'Not in stock yet'}</span> : null}
                </span>
                <span className="shrink-0 text-right">
                  <b className="num block">{formatINR(i.price, true)}</b>
                  {(stage === 'booked' && i.size && !(batch && !i.batchId)) || (stage === 'ready' && i.batchId) ? (
                    <button type="button" className="text-xs font-medium text-indigo-700 hover:underline" onClick={() => attempt(notify, () => { takeFromStock(order.id, i.id, me.id); return i.batchId ? 'Will be made' : `Keep ${i.person}'s pair aside with the order slip`; })}>
                      {i.batchId ? 'Make it instead' : 'Take from stock'}
                    </button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
        {order.note ? <p className="text-sm text-slate-600">Note: {order.note}</p> : null}

        <div className="flex flex-wrap gap-2">
          {stage === 'ready' ? <Button tone="success" onClick={() => setStep('deliver')}>Deliver and bill</Button> : null}
          {live && settled && money.balance > 0 ? <Button tone={stage === 'ready' ? 'secondary' : 'primary'} onClick={() => setStep('advance')}>Take advance</Button> : null}
          {stage === 'booked' && settled && senior ? <Button onClick={() => setStep('send')}>Send to karigar</Button> : null}
          {stage === 'booked' && settled && senior ? <Button onClick={() => setStep('receive')}>Pairs have come</Button> : null}
          {job && senior ? <Button onClick={() => go('karigar')}>Open job {job.no}</Button> : null}
          {stage === 'booked' ? <Button onClick={onEdit}><Pencil size={15} /> Change order</Button> : null}
          <Button onClick={() => printWithPage('size: 80mm auto; margin: 3mm')}><Printer size={15} /> Print slip</Button>
          {customer?.mobile ? (
            <a className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer" href={waLink(customer.mobile, orderMessage(order, stage, money, customer, data.settings))}>
              <MessageCircle size={16} /> WhatsApp
            </a>
          ) : null}
          {live && senior ? <Button tone="ghost" className="text-rose-700" onClick={() => setStep('cancel')}>Cancel order</Button> : null}
          {!live && senior && money.left > 0 ? <Button tone="warning" onClick={() => setStep('refund')}>Give back {formatINR(money.left)}</Button> : null}
        </div>
        {stage === 'booked' && settled && !senior ? <p className="text-xs text-slate-500">The owner or a manager sends the order to a karigar and puts the finished pairs in stock.</p> : null}
        {job ? <p className="text-xs text-slate-500">With {data.parties.find((p) => p.id === job.karigarId)?.name}, due {formatDate(`${job.dueOn}T12:00:00`)}.</p> : null}
        {bill ? <p className="text-sm">Bill <b className="num">{bill.billNo}</b> of {formatINR(bill.total)}, {formatDateTime(bill.billedAt)}. Print it again from Bills.</p> : null}

        {step === 'advance' ? <MoneyStep title="Take advance" amount={money.balance} hows={IN} label="Received by" button="Save advance" onSave={(a, pay) => attempt(notify, () => { takeAdvance(order.id, a, pay, me.id); return `Advance of ${formatINR(a)} saved`; }) && done()} notify={notify} blank /> : null}
        {step === 'refund' ? <MoneyStep title="Give the advance back" amount={money.left} hows={['cash', 'home', 'upi', 'bank']} label="Paid by" button="Give back" onSave={(a, pay) => attempt(notify, () => { refundAdvance(order.id, a, pay, me.id); return `${formatINR(a)} given back`; }) && done()} notify={notify} /> : null}
        {step === 'send' ? <SendForm order={order} notify={notify} onDone={done} /> : null}
        {step === 'receive' ? <ReceivePairsForm order={order} notify={notify} onDone={done} /> : null}
        {step === 'deliver' ? <DeliverForm order={order} notify={notify} onDone={done} /> : null}
        {step === 'cancel' ? <CancelStep left={money.left} notify={notify} onSave={(reason, refund, pay) => attempt(notify, () => { cancelOrder({ orderId: order.id, reason, refund, pay, staffId: me.id }); return `Order ${orderNo(order)} cancelled`; }) && done()} /> : null}

        {order.history.length > 0 ? (
          <details className="text-sm"><summary className="cursor-pointer text-slate-600">What happened ({order.history.length})</summary>
            <ul className="mt-1 space-y-1 text-xs text-slate-600">{order.history.map((h) => <li key={h.at + h.text}>{formatDateTime(h.at)}, {staffName(h.by)}: {h.text}</li>)}</ul>
          </details>
        ) : null}
      </div>
      <PrintPortal>{slip}</PrintPortal>
    </Modal>
  );
}

function MoneyStep({ title, amount, hows, label, button, onSave, notify, blank }: { title: string; amount: number; hows: readonly Pay['how'][]; label: string; button: string; onSave: (amount: number, pay: Pay) => void; notify: Notify; blank?: boolean }) {
  const [text, setText] = useState(blank ? '' : rupeeText(amount));
  const [pay, setPay] = useState<Pay>({ how: 'cash' });
  const save = () => {
    let paise = 0;
    if (attempt(notify, () => { paise = amountOf(text, 'Amount'); })) onSave(paise, pay);
  };
  return (
    <section aria-label={title} className="space-y-3 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
      <Field label={title} hint={`At most ${formatINR(amount)}`}><RupeeInput value={text} onChange={(e) => setText(e.target.value)} autoFocus /></Field>
      <PayPicker value={pay} onChange={setPay} hows={hows} label={label} />
      <Button tone="primary" onClick={save}>{button}</Button>
    </section>
  );
}

function CancelStep({ left, notify, onSave }: { left: number; notify: Notify; onSave: (reason: string, refund: number, pay: Pay) => void }) {
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState(rupeeText(left));
  const [pay, setPay] = useState<Pay>({ how: 'cash' });
  let kept = 0;
  try {
    kept = Math.max(0, left - amountOf(refund, ''));
  } catch {
    kept = 0;
  }
  const save = () => {
    let paise = 0;
    if (attempt(notify, () => { paise = amountOf(refund, 'Refund'); })) onSave(reason, paise, pay);
  };
  return (
    <section aria-label="Cancel order" className="space-y-3 rounded-xl bg-rose-50 p-3 ring-1 ring-rose-200">
      <Field label="Why is it cancelled"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      {left > 0 ? (
        <>
          <Field label="Advance to give back" hint={kept > 0 ? `${formatINR(kept)} is kept by the shop as other income. Ask your CA about GST on it.` : `Advance held: ${formatINR(left)}`}><RupeeInput value={refund} onChange={(e) => setRefund(e.target.value)} /></Field>
          <PayPicker value={pay} onChange={setPay} />
        </>
      ) : null}
      <p className="text-xs text-slate-600">Pairs already received stay in stock and can be sold at the counter.</p>
      <Button tone="danger" onClick={save}>Cancel this order</Button>
    </section>
  );
}

/** 80 mm slip: one for the customer, and one to keep with the pairs. */
function OrderSlip({ view }: { view: OrderView }) {
  const { order, money } = view;
  const { settings, designs } = useData();
  return (
    <div className="mx-auto w-[72mm] bg-white font-mono text-[11px] leading-snug text-black">
      <div className="text-center">
        <div className="text-[14px] font-bold">{settings.businessName}</div>
        <div>{settings.storeName}, {settings.address}</div>
        <div>Ph {settings.phone}</div>
        <div className="mt-1 text-[13px] font-bold">ORDER {orderNo(order)}</div>
        <div>(not a tax invoice)</div>
      </div>
      <div className="mt-1">{view.customer} {view.mobile}</div>
      <div>Booked {formatDate(order.at)}</div>
      <div className="font-bold">{order.occasion}: {formatDate(`${order.functionDate}T12:00:00`)}</div>
      <div>Ready by {formatDate(`${order.readyBy}T12:00:00`)}</div>
      <div className="my-1 border-t border-dashed border-black" />
      {order.items.map((i, n) => (
        <div key={i.id} className="mb-1.5">
          <div>{n + 1}. {describeItem(i, designs.find((d) => d.id === i.designId)?.name ?? '')}</div>
          {i.photo ? <img src={i.photo} alt="" className="my-1 h-20" /> : null}
          <div className="text-right">{formatINR(i.price)}</div>
        </div>
      ))}
      <div className="my-1 border-t border-dashed border-black" />
      <div className="flex justify-between"><span>Total</span><span>{formatINR(money.total)}</span></div>
      <div className="flex justify-between"><span>Advance</span><span>{formatINR(money.taken - money.refunded)}</span></div>
      <div className="flex justify-between text-[13px] font-bold"><span>Balance</span><span>{formatINR(Math.max(0, money.total - money.taken + money.refunded))}</span></div>
      {order.note ? <div>Note: {order.note}</div> : null}
      <div className="mt-6 flex justify-between"><span>Customer</span><span>For the shop</span></div>
      <div className="mt-1 text-center text-[10px]">Bring this slip when you collect the pairs.</div>
    </div>
  );
}
