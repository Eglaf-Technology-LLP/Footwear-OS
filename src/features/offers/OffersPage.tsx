import { useState } from 'react';
import { BadgePercent, Plus } from 'lucide-react';
import { Page, Table, attempt, useChange, useMe, type ModuleProps } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { codeOf, useCounterWork } from '../../data/counterWork';
import { useOffers } from '../../data/offerStore';
import { localDay, parseRupees } from '../../data/purchase';
import type { Offer } from '../../domain/offers';
import { formatINR } from '../../domain/money';
import { saveOffer as saveOfferLive, switchOffer } from '../../live/actions/stock';
import { CATEGORIES } from '../counter/ProductGrid';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

const TYPES: Record<Offer['type'], string> = { percent: 'Percent off', flat: 'Rupees off a big bill', buy_get: 'Buy some, get some free', second_pair: 'Second pair at a discount', bundle: 'Some pairs for one price', set: 'Combo: one of each kind for one price' };

const describe = (o: Offer) =>
  ({
    percent: `${o.percent}% off`,
    flat: `${formatINR(o.amount, true)} off from ${formatINR(o.minBill, true)}`,
    buy_get: `Buy ${o.buy}, get ${o.get} free`,
    second_pair: `Second pair ${o.percent}% off`,
    bundle: `${o.buy} pairs for ${formatINR(o.amount, true)}`,
    set: `One of each for ${formatINR(o.amount, true)}`,
  })[o.type];

export function OffersPage({ notify }: ModuleProps) {
  const me = useMe();
  const saved = useOffers((s) => s.offers);
  // The server gives them in no fixed order.
  const offers = LIVE ? [...saved].sort((a, b) => b.from.localeCompare(a.from) || a.name.localeCompare(b.name)) : saved;
  const { busy, run } = useChange(notify);
  const saveOffer = useOffers((s) => s.saveOffer);
  const codes = useCounterWork((s) => s.codes);
  const [editing, setEditing] = useState<Offer | 'new' | null>(null);
  const today = localDay();
  const state = (o: Offer) => (!o.active ? 'Stopped' : today < o.from ? 'Not started' : today > o.to ? 'Over' : 'Running');
  return (
    <Page
      icon={BadgePercent}
      title="Offers"
      hint="The counter shows the best running offer. It is given with one tap and needs no approval. Pairs already discounted do not get it."
      actions={<Button tone="primary" onClick={() => setEditing('new')}><Plus size={16} /> New offer</Button>}
    >
      <Table
        rows={offers}
        keyOf={(o) => o.id}
        empty="No offers yet."
        columns={[
          { head: 'Offer', cell: (o) => <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setEditing(o)}>{o.name}</button> },
          { head: 'What', cell: describe },
          { head: 'Coupon', cell: (o) => codeOf(o, codes) ?? '' },
          { head: 'On', cell: (o) => (o.categories.length ? o.categories.join(', ') : 'Everything') },
          { head: 'Dates', cell: (o) => `${o.from} to ${o.to}` },
          { head: 'Now', cell: state },
          { head: '', right: true, cell: (o) => <Button className="py-1 text-xs" disabled={busy} onClick={() => LIVE ? void run(async () => { await switchOffer(o.id, !o.active); return `${o.name} ${o.active ? 'stopped' : 'started'}`; }) : attempt(notify, () => saveOffer({ ...o, active: !o.active }, me.id))}>{o.active ? 'Stop' : 'Start'}</Button> },
        ]}
      />
      {editing ? <OfferDialog offer={editing === 'new' ? undefined : editing} notify={notify} onClose={() => setEditing(null)} /> : null}
    </Page>
  );
}

function OfferDialog({ offer, notify, onClose }: { offer: Offer | undefined; notify: ModuleProps['notify']; onClose: () => void }) {
  const me = useMe();
  const saveOffer = useOffers((s) => s.saveOffer);
  const [name, setName] = useState(offer?.name ?? '');
  const [type, setType] = useState<Offer['type']>(offer?.type ?? 'percent');
  const [percent, setPercent] = useState(String(offer?.percent || 10));
  const [amount, setAmount] = useState(offer?.amount ? String(offer.amount / 100) : '');
  const [minBill, setMinBill] = useState(offer?.minBill ? String(offer.minBill / 100) : '');
  const [buy, setBuy] = useState(String(offer?.buy || 2));
  const [get, setGet] = useState(String(offer?.get || 1));
  const [categories, setCategories] = useState<string[]>(offer?.categories ?? []);
  const [from, setFrom] = useState(offer?.from ?? localDay());
  const [to, setTo] = useState(offer?.to ?? localDay());
  const codes = useCounterWork((s) => s.codes);
  const [code, setCode] = useState((offer && codeOf(offer, codes)) ?? '');
  const coupon = code ? { code } : {};
  const [belowFloor, setBelowFloor] = useState(offer?.belowFloor ?? false);
  const { busy, run } = useChange(notify);
  const saveLive = () =>
    void run(async () => {
      const min = minBill.trim() ? parseRupees(minBill) : 0;
      const off = amount.trim() ? parseRupees(amount) : 0;
      if (min === null || off === null) throw new Error('Check the amounts');
      await saveOfferLive(
        { ...(offer ? { id: offer.id } : {}), name, type, percent: Number(percent), amount: off, minBill: min, buy: Number(buy), get: Number(get), categories, from, to, belowFloor, active: true, ...coupon },
        me.id,
      );
      return 'Offer saved';
    }).then((ok) => ok && onClose());
  const save = () =>
    attempt(notify, () => {
      const min = minBill.trim() ? parseRupees(minBill) : 0;
      const off = amount.trim() ? parseRupees(amount) : 0;
      if (min === null || off === null) throw new Error('Check the amounts');
      saveOffer(
        { ...(offer ? { id: offer.id } : {}), name: name.trim(), type, percent: Number(percent), amount: off, minBill: min, buy: Number(buy), get: Number(get), categories, from, to, belowFloor, active: offer?.active ?? true, ...coupon },
        me.id,
      );
      onClose();
      return 'Offer saved';
    });
  return (
    <Modal title={offer ? 'Change offer' : 'New offer'} onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={LIVE ? saveLive : save}>{busy ? 'Saving…' : 'Save offer'}</Button></div>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name on the bill" className="col-span-2" {...(LIVE && offer ? { hint: 'The name stays, because bills carry it. For another name make a new offer.' } : {})}><input className={inputClass} autoFocus disabled={LIVE && Boolean(offer)} value={name} onChange={(e) => setName(e.target.value)} placeholder="Diwali offer" /></Field>
        <Field label="Kind" className="col-span-2">
          <select className={inputClass} value={type} onChange={(e) => setType(e.target.value as Offer['type'])}>
            {Object.entries(TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </Field>
        {type === 'percent' || type === 'second_pair' ? <Field label="Percent off"><input className={inputClass} inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} /></Field> : null}
        {type === 'flat' ? <Field label="Rupees off"><RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field> : null}
        {type === 'bundle' ? <Field label="Pairs"><input className={inputClass} inputMode="numeric" value={buy} onChange={(e) => setBuy(e.target.value)} /></Field> : null}
        {type === 'bundle' || type === 'set' ? <Field label="Price together" hint={type === 'set' ? 'One pair of every kind ticked below' : ''}><RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field> : null}
        {type === 'buy_get' ? (
          <>
            <Field label="Buy"><input className={inputClass} inputMode="numeric" value={buy} onChange={(e) => setBuy(e.target.value)} /></Field>
            <Field label="Get free" hint="The cheapest pairs"><input className={inputClass} inputMode="numeric" value={get} onChange={(e) => setGet(e.target.value)} /></Field>
          </>
        ) : null}
        <Field label="Smallest bill"><RupeeInput value={minBill} onChange={(e) => setMinBill(e.target.value)} /></Field>
        <Field label="From"><input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Coupon code (only if wanted)" className="col-span-2" hint="With a code, the offer is given only to a customer who says it."><input className={`${inputClass} uppercase`} maxLength={12} value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="DIWALI10" /></Field>
        <fieldset className="col-span-2">
          <legend className="mb-1 text-xs font-medium text-slate-600">{type === 'set' ? 'The kinds in the combo' : 'Only on (nothing ticked means everything)'}</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
              <label key={c.id} className="flex items-center gap-1.5">
                <input type="checkbox" checked={categories.includes(c.id)} onChange={(e) => setCategories(e.target.checked ? [...categories, c.id] : categories.filter((x) => x !== c.id))} />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="col-span-2 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={belowFloor} onChange={(e) => setBelowFloor(e.target.checked)} />
          Give it even when a pair goes below its floor price. Without this, the counter refuses the offer on such bills.
        </label>
      </div>
    </Modal>
  );
}
