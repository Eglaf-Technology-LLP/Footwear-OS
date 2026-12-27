import { useState } from 'react';
import { MessageCircle, Truck } from 'lucide-react';
import { Card, Page, Tabs, useChange, useMe, waLink, type ModuleProps, type Notify } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Modal } from '../../components/ui';
import { DELIVERY_STATUS, deliveryStatus, isLateDelivery, useCounterWork, useUnsentWork, type Delivery, type DeliveryStep } from '../../data/counterWork';
import { LIVE } from '../../data/mode';
import { localDay } from '../../data/purchase';
import { findOpenShift } from '../../data/selectors';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { go } from '../../lib/router';
import { formatDate } from '../../lib/util';
import { fixDelivery, moveDelivery, useSendWork } from '../../live/actions/counterWork';
import { settingsAt } from '../../live/actions/orderWork';
import { isCounter, useLive } from '../../live/engine';
import { DeliveryForm } from '../counter/DeliveryForm';
import { inputClass } from '../stockin/Field';

const day = (d: string) => formatDate(`${d}T12:00:00`);

export const deliveryText = (d: Delivery, s: { businessName: string; storeName: string; phone: string }): string =>
  [
    `Namaste${d.name ? ` ${d.name}` : ''},`, d.sentAt ? `your order of bill ${d.billNo} is on the way${d.carrier ? ` with ${d.carrier}` : ''}.` : `your order of bill ${d.billNo} will be delivered on ${day(d.dueOn)}.`,
    ...(d.charge + d.toPay > 0 ? [`To pay at the door: ₹${(d.charge + d.toPay) / 100}`] : []), `${s.businessName}, ${s.storeName}`, s.phone,
  ].filter(Boolean).join('\n');

/** Bills whose pairs go to the customer's home: what waits, who carries it, what to take at the door. */
export function DeliveriesPage({ notify }: ModuleProps) {
  useSendWork();
  const deliveries = useCounterWork((s) => s.deliveries);
  const refused = useUnsentWork((s) => s.deliveries).filter((d) => d.error);
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [open, setOpen] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const today = localDay();
  const over = (d: Delivery) => Boolean(d.closedAt || d.cancelled);
  const late = deliveries.filter((d) => isLateDelivery(d, today)).length;
  const current = deliveries.find((d) => d.id === open);
  const wrong = refused.find((d) => d.id === fixing);
  const columns: ReportColumn<Delivery>[] = [
    { head: 'Bill', value: (d) => d.billNo }, { head: 'Customer', value: (d) => [d.name, d.mobile].filter(Boolean).join(', ') }, { head: 'Address', value: (d) => d.address },
    { head: 'Day', kind: 'date', value: (d) => d.dueOn, show: (d) => <span className={isLateDelivery(d, today) ? 'font-semibold text-rose-700' : ''}>{day(d.dueOn)}{isLateDelivery(d, today) ? ', late' : ''}</span> },
    { head: 'To take at the door', kind: 'money', value: (d) => d.charge + d.toPay, total: true }, { head: 'With', value: (d) => d.carrier ?? '' }, { head: 'Status', value: (d) => DELIVERY_STATUS[deliveryStatus(d)] },
  ];
  return (
    <Page icon={Truck} title="Home deliveries" hint="Add the address at the counter with the button Home delivery, before the bill is saved.">
      {refused.map((d) => (
        <div key={d.id} role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-900 ring-1 ring-rose-200">
          <span className="flex-1">The server did not take the delivery of bill {d.billNo}. Reason: {d.error}</span>
          <Button onClick={() => setFixing(d.id)}>Put it right</Button>
          <Button tone="ghost" onClick={() => { if (window.confirm('Remove this delivery? The bill stays.')) fixDelivery(d.id, null); }}>Remove</Button>
        </div>
      ))}
      <Tabs value={tab} onChange={setTab} options={[{ id: 'open', label: `To deliver${late ? ` (${late} late)` : ''}` }, { id: 'closed', label: 'Finished' }]} />
      <ReportTable
        title={tab === 'open' ? 'To deliver' : 'Finished deliveries'} file={`deliveries-${today}`} rows={deliveries.filter((d) => over(d) === (tab === 'closed'))} columns={columns} keyOf={(d) => d.id}
        onOpen={(d) => setOpen(d.id)} empty={tab === 'open' ? 'Nothing is to be delivered.' : 'Nothing in the last 30 days.'}
      />
      {current ? <DeliveryDialog key={current.id} delivery={current} notify={notify} onClose={() => setOpen(null)} /> : null}
      {wrong ? <DeliveryForm start={wrong} notify={notify} onKeep={(d) => fixDelivery(wrong.id, d)} onClose={() => setFixing(null)} /> : null}
    </Page>
  );
}

function DeliveryDialog({ delivery: d, notify, onClose }: { delivery: Delivery; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const data = useData();
  const counter = useLive(isCounter) || !LIVE;
  const { busy, run } = useChange(notify);
  const [who, setWho] = useState(d.carrier ?? '');
  const [cash, setCash] = useState(true);
  const shift = counter ? findOpenShift(data.shifts) : undefined;
  const status = deliveryStatus(d);
  const step = (s: DeliveryStep, said: string) => run(async () => { await moveDelivery(d.id, s, me.id); return said; });
  const done = async () => {
    if (!(await step({ step: 'delivered' }, `Bill ${d.billNo}: delivered`))) return;
    // Closed first, so the charge cannot be taken twice.
    if (d.charge > 0 && shift && cash) data.addCashMovement('in', d.charge, `Delivery charge, bill ${d.billNo}`, me.id);
    onClose();
  };
  const back = async () => {
    if (window.confirm('Did the pairs come back to the shop?') && (await step({ step: 'back' }, `Bill ${d.billNo}: came back`))) onClose();
  };
  return (
    <Modal
      title={`Delivery of bill ${d.billNo}`} onClose={onClose}
      footer={d.mobile && !d.closedAt && !d.cancelled ? (
        <div className="flex justify-end">
          <a className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer" href={waLink(d.mobile, deliveryText(d, settingsAt(d.locationId)))}><MessageCircle size={16} /> {d.sentAt ? 'Tell: it is on the way' : 'Tell the day'}</a>
        </div>
      ) : null}
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-1">
          <p><b>{DELIVERY_STATUS[status]}</b>{isLateDelivery(d) ? <span className="font-semibold text-rose-700"> · late</span> : null}</p>
          <p className="num">{[d.name, d.mobile].filter(Boolean).join(', ')}</p>
          <p className="whitespace-pre-line">{d.address}</p>
          {d.note ? <p className="text-slate-600">{d.note}</p> : null}
          <p className="num text-slate-600">Day: {day(d.dueOn)}. Bill {formatINR(d.total)}.</p>
          {d.toPay > 0 ? <p className="num font-semibold text-amber-800">{formatINR(d.toPay)} of the bill was put on udhaar. When it is paid, take it under <button type="button" className="underline" onClick={() => go('parties')}>Parties and udhaar</button>.</p> : null}
        </div>
        {d.closedAt || d.cancelled ? (
          status === 'back' ? <p className="text-slate-600">Take the pairs back under <button type="button" className="font-medium text-brand-700 underline" onClick={() => go(`returns?bill=${d.billId}`)}>Exchange and return</button>, or cancel the bill.</p> : null
        ) : (
          <>
            <Card title="Send it">
              <div className="flex gap-2"><input aria-label="Who takes it" className={inputClass} maxLength={100} value={who} onChange={(e) => setWho(e.target.value)} placeholder="Name, or courier and its number" /><Button disabled={busy || !who.trim()} onClick={() => void step({ step: 'sent', carrier: who }, `With ${who.trim()}`)}>Sent</Button></div>
            </Card>
            <Card title="How it ended">
              {d.charge > 0 ? (shift ? (
                <label className="mb-2 flex items-center gap-2"><input type="checkbox" checked={cash} onChange={(e) => setCash(e.target.checked)} /> {formatINR(d.charge)} delivery charge taken in cash: put it in the drawer of this counter</label>
              ) : <p className="mb-2 text-slate-600">Take {formatINR(d.charge)} delivery charge. It is not booked by itself here: enter it at the counter under Shift & cash.</p>) : null}
              <div className="flex gap-2"><Button tone="success" disabled={busy} onClick={() => void done()}>Delivered</Button><Button disabled={busy} onClick={() => void back()}>Came back</Button></div>
            </Card>
          </>
        )}
      </div>
    </Modal>
  );
}
