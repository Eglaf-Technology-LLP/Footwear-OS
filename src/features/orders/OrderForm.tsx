import { useMemo, useState } from 'react';
import { Camera, Plus, Trash2 } from 'lucide-react';
import { attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import type { Pay } from '../../data/moneyRules';
import { OCCASIONS, checkOrderPrice, itemSize, orderNo, usualPrice, type Order } from '../../data/orders';
import { bookOrder, type BookItem } from '../../data/ordersStore';
import { addDays } from '../../data/payables';
import { localDay } from '../../data/purchase';
import { policyOf } from '../../data/selectors';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { shrinkPhoto } from '../../lib/photo';
import { isValidMobile, uid } from '../../lib/util';
import * as live from '../../live/actions/orders';
import { LivePay } from '../../live/OfficeMoney';
import { amountOf, countOf, rupeeText } from '../payables/MoneyParts';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

interface Row {
  id: string;
  person: string;
  size: string;
  foot: string;
  designId: string;
  colour: string;
  details: string;
  photo?: string;
  price: string;
  /** Typed by a person, so a new design or size does not overwrite it. */
  touched: boolean;
}

const blank = (): Row => ({ id: uid(), person: '', size: '', foot: '', designId: '', colour: '', details: '', price: '', touched: false });

function footMm(text: string, who: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (!/^\d{1,2}(\.\d)?$/.test(t)) throw new Error(`${who}: foot length in cm, for example 24.5`);
  return Math.round(Number(t) * 10);
}

/** Books an order, or changes one that is still only booked. */
export function OrderForm({ order, notify, onClose, onSaved }: { order?: Order | undefined; notify: Notify; onClose: () => void; onSaved: (orderId: string) => void }) {
  const me = useMe();
  const { parties, designs, variants, batches } = useData();
  const old = order && parties.find((p) => p.id === order.customerId);
  const [mobile, setMobile] = useState(old?.mobile ?? '');
  const [name, setName] = useState(old?.name ?? '');
  const [occasion, setOccasion] = useState(order?.occasion ?? 'Wedding');
  const [functionDate, setFunctionDate] = useState(order?.functionDate ?? '');
  const [readyBy, setReadyBy] = useState(order?.readyBy ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [advance, setAdvance] = useState('');
  const [pay, setPay] = useState<Pay>({ how: 'cash' });
  const [reading, setReading] = useState(false);
  const { busy, run } = useChange(notify);
  const [rows, setRows] = useState<Row[]>(
    () => order?.items.map((i) => ({ id: i.id, person: i.person, size: i.size ?? '', foot: i.footMm ? String(i.footMm / 10) : '', designId: i.designId, colour: i.colour, details: i.details ?? '', price: rupeeText(i.price), touched: true, ...(i.photo ? { photo: i.photo } : {}) })) ?? [blank()],
  );
  const known = isValidMobile(mobile) ? parties.find((p) => p.kind === 'customer' && p.mobile === mobile) : undefined;
  const usual = (r: Row) => (r.designId ? usualPrice(r.designId, itemSize({ size: r.size }), r.colour, { variants, batches }) : null);

  const patch = (id: string, p: Partial<Row>) =>
    setRows((all) =>
      all.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...p };
        if (!next.touched && ('designId' in p || 'size' in p || 'colour' in p)) next.price = rupeeText(usual(next)?.list ?? 0);
        return next;
      }),
    );

  const read = (): BookItem[] =>
    rows.map((r, n) => {
      const who = r.person.trim() || `Pair ${n + 1}`;
      const foot = footMm(r.foot, who);
      return { id: r.id, person: r.person, size: r.size, designId: r.designId, colour: r.colour, details: r.details, price: amountOf(r.price, `${who}: price`), ...(foot ? { footMm: foot } : {}), ...(r.photo ? { photo: r.photo } : {}) };
    });

  const total = useMemo(() => {
    try {
      const items = read().map((i, n) => ({ price: i.price, listPrice: usual(rows[n]!)?.list ?? i.price, floor: usual(rows[n]!)?.floor ?? 0 }));
      return { sum: items.reduce((a, i) => a + i.price, 0), check: items.every((i) => i.price > 0) ? checkOrderPrice(items, 0, policyOf(me)) : null };
    } catch {
      return { sum: 0, check: null };
    }
  }, [rows, variants, batches, me]);
  const needsPhone = total.check?.status === 'needs_approval' ? total.check : null;

  const onPhoto = async (id: string, file: File | undefined) => {
    if (!file) return;
    setReading(true);
    try {
      patch(id, { photo: await shrinkPhoto(file) });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The photo could not be read', 'error');
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    let saved = '';
    const input = () => ({
      ...(order ? { orderId: order.id } : {}), customer: { mobile, name }, occasion, functionDate, readyBy: readyBy || defaultReady(functionDate), note, items: read(),
      // Hidden while the price still needs the phone: what was typed before must not be sent then.
      advance: LIVE && needsPhone ? 0 : amountOf(advance, 'Advance'), pay, staffId: me.id,
    });
    const done = (o: Pick<Order, 'id' | 'no'>) => {
      saved = o.id;
      return `Order ${orderNo(o)} ${order ? 'changed' : 'booked'}`;
    };
    const ok = LIVE ? await run(async () => done(await live.bookOrder(input()))) : attempt(notify, () => done(bookOrder(input())));
    if (ok) onSaved(saved);
  };

  return (
    <Modal
      title={order ? `Change order ${orderNo(order)}` : 'New order'}
      size="xl"
      onClose={onClose}
      footer={<div className="flex items-center justify-between gap-3"><span className="num text-sm">{countOf(rows.length, 'pair')}, total <b>{formatINR(total.sum)}</b></span><Button tone="primary" onClick={() => void save()} disabled={busy || reading}>{order ? 'Save changes' : 'Book order'}</Button></div>}
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Customer mobile">
            <input className={`num ${inputClass}`} inputMode="numeric" value={mobile} disabled={Boolean(order)} onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} autoFocus={!order} />
          </Field>
          {known ? (
            <div className="self-end pb-2 text-sm">
              <b>{known.name}</b>
              {known.sizes && Object.keys(known.sizes).length ? <span className="text-slate-500"> · sizes last time: {Object.entries(known.sizes).map(([k, v]) => `${k} ${v}`).join(', ')}</span> : null}
            </div>
          ) : <Field label="Customer name"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} /></Field>}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Occasion" className="col-span-2 sm:col-span-1">
            <select className={inputClass} value={occasion} onChange={(e) => setOccasion(e.target.value)}>{OCCASIONS.map((o) => <option key={o}>{o}</option>)}</select>
          </Field>
          <Field label="Function date"><input type="date" className={inputClass} min={localDay()} value={functionDate} onChange={(e) => setFunctionDate(e.target.value)} /></Field>
          <Field label="Pairs ready by"><input type="date" className={inputClass} min={localDay()} max={functionDate || undefined} value={readyBy || defaultReady(functionDate)} onChange={(e) => setReadyBy(e.target.value)} /></Field>
        </div>

        {rows.map((r, n) => {
          const u = usual(r);
          const label = r.person.trim() || `Pair ${n + 1}`;
          return (
            <section key={r.id} aria-label={label} className="rounded-xl p-3 ring-1 ring-slate-200">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold">{label}</h3>
                {rows.length > 1 ? <Button tone="ghost" className="py-1" aria-label={`Remove ${label}`} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}><Trash2 size={15} /></Button> : null}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Who will wear it"><input className={inputClass} value={r.person} onChange={(e) => patch(r.id, { person: e.target.value })} placeholder="Dulha, Papa, Riya" /></Field>
                <Field label="Size"><input className={inputClass} value={r.size} onChange={(e) => patch(r.id, { size: e.target.value })} /></Field>
                <Field label="Foot length (cm)"><input className={`num ${inputClass}`} inputMode="decimal" value={r.foot} onChange={(e) => patch(r.id, { foot: e.target.value })} /></Field>
                <Field label="Colour"><input className={inputClass} value={r.colour} onChange={(e) => patch(r.id, { colour: e.target.value })} /></Field>
                <Field label="Design, or the nearest one" className="col-span-2">
                  <select
                    className={inputClass}
                    value={r.designId}
                    onChange={(e) => patch(r.id, { designId: e.target.value, colour: r.colour || (variants.find((v) => v.designId === e.target.value && !v.colour.includes('(order '))?.colour ?? '') })}
                  >
                    <option value="">Choose…</option>
                    {designs.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.designNo}</option>)}
                  </select>
                </Field>
                <Field label="Price" hint={u ? `Usual price ${formatINR(u.list, true)}` : ''} className="col-span-2"><RupeeInput value={r.price} onChange={(e) => patch(r.id, { price: e.target.value, touched: true })} /></Field>
                <Field label="Embroidery, name or changes" className="col-span-2 sm:col-span-3"><input className={inputClass} value={r.details} onChange={(e) => patch(r.id, { details: e.target.value })} /></Field>
                <div className="col-span-2 flex items-end gap-2 sm:col-span-1">
                  {r.photo ? <img src={r.photo} alt={`Reference for ${label}`} className="h-11 w-14 rounded-lg object-cover ring-1 ring-slate-200" /> : null}
                  <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white px-2 py-2 text-sm font-medium whitespace-nowrap ring-1 ring-slate-300 focus-within:ring-2 focus-within:ring-indigo-500 hover:bg-slate-50">
                    <Camera size={16} /> {r.photo ? 'Change' : 'Photo'}
                    <input type="file" accept="image/*" className="sr-only" aria-label={`Photo for ${label}`} onChange={(e) => { void onPhoto(r.id, e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                </div>
              </div>
            </section>
          );
        })}
        <Button onClick={() => setRows([...rows, blank()])}><Plus size={16} /> One more pair</Button>
        <Field label="Note (optional)"><input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} /></Field>

        {needsPhone ? (
          <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            {formatINR(needsPhone.off, true)} off ({needsPhone.percent}%) is more than {me.name} may give. Book the order, then ask the {needsPhone.approver}&apos;s phone. Take the advance after the approval.
          </p>
        ) : (
          <div className="space-y-3">
            <Field label={order ? 'More advance now (optional)' : 'Advance now'}><RupeeInput value={advance} onChange={(e) => setAdvance(e.target.value)} /></Field>
            {advance.trim() ? <LivePay value={pay} onChange={setPay} label="Received by" hows={['cash', 'upi', 'card', 'bank']} /> : null}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Three days before the function leaves time to change a tight pair. */
function defaultReady(functionDate: string): string {
  if (!functionDate) return '';
  const early = addDays(functionDate, -3);
  return early < localDay() ? (functionDate < localDay() ? functionDate : localDay()) : early;
}
