import { useMemo, useState } from 'react';
import { MessageCircle, Printer } from 'lucide-react';
import { attempt, useChange, waLink, type Notify } from '../../components/kit';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import type { Pay } from '../../data/moneyRules';
import { DEFAULT_CREDIT_DAYS, debitNoteText, type BillDue, type DebitNote, type OpenBill } from '../../data/payables';
import { payCharges, payVendor, previewReturn, receiveFromVendor, returnToVendor, saveTerms, usePayables } from '../../data/payablesStore';
import { stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import type { Party } from '../../data/types';
import { ageing, statement } from '../../domain/ageing';
import { formatINR, type Paise } from '../../domain/money';
import { compareSizes } from '../../domain/sizes';
import { formatDate, printWithPage } from '../../lib/util';
import * as live from '../../live/actions/money';
import { useDrawer } from '../../live/useDrawer';
import { wholeNumber } from '../karigar/JobDialogs';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { PayPicker, StatementTable, amountOf, balanceText, countOf, rupeeText } from './MoneyParts';
import { useVendorBooks } from './useVendorBooks';
import { inEnglish } from '../../lang/say';

export interface DueBill extends OpenBill, BillDue {}
export interface VendorRow {
  party: Party;
  owed: Paise;
  advance: Paise;
  bills: DueBill[];
}

export function DueText({ bill }: { bill: DueBill }) {
  const day = formatDate(`${bill.dueOn}T12:00:00`);
  if (bill.daysLeft < 0) return <span className="font-semibold whitespace-nowrap text-rose-700">{day}, {countOf(-bill.daysLeft, 'day')} late</span>;
  return <span className={`whitespace-nowrap ${bill.daysLeft <= 7 ? 'font-semibold text-amber-700' : ''}`}>{day}</span>;
}

export function VendorAccount({ row, staffId, notify, onClose }: { row: VendorRow; staffId: string; notify: Notify; onClose: () => void }) {
  const { party } = row;
  const { joined } = useVendorBooks();
  const saved = usePayables((s) => s.terms[party.id]);
  const rows = useMemo(() => statement(joined, party.id), [joined, party.id]);
  // Ageing counts what a party owes us; for a vendor the two sides change places.
  const age = ageing(rows.map((r) => ({ ...r, debit: r.credit, credit: r.debit })));
  const open = row.bills.filter((b) => b.left > 0);
  const theyOwe = row.owed < 0;
  const [billKey, setBillKey] = useState('');
  const [amount, setAmount] = useState('');
  const [asAdvance, setAsAdvance] = useState(false);
  const [pay, setPay] = useState<Pay>({ how: 'bank' });
  const [days, setDays] = useState(String(party.creditDays ?? DEFAULT_CREDIT_DAYS));
  const [msme, setMsme] = useState(saved?.msme ?? false);
  const [agreement, setAgreement] = useState(saved?.agreement ?? false);

  const { busy, run } = useChange(notify);
  const drawer = useDrawer(pay.how === 'cash', theyOwe && !asAdvance ? 'Into the drawer of' : 'From the drawer of');

  const clear = () => {
    setAmount('');
    setBillKey('');
    setAsAdvance(false);
    setPay({ how: pay.how });
  };
  const saveLive = () =>
    void run(async () => {
      const paise = amountOf(amount, 'Amount');
      const back = theyOwe && !asAdvance;
      if (back) await live.receiveFromVendor(party.id, paise, { ...pay, deviceId: drawer.deviceId });
      else await live.payVendor({ partyId: party.id, amount: paise, pay: { ...pay, deviceId: drawer.deviceId }, asAdvance, ...(billKey ? { billKey } : {}) });
      clear();
      return back ? `${formatINR(paise)} received from ${party.name}` : `${formatINR(paise)} paid to ${party.name}`;
    });
  const termsOf = () => {
    if (!/^\d{1,3}$/.test(days.trim())) throw new Error('Credit days must be 0 to 365');
    return [party.id, { msme, agreement: msme && agreement }, Number(days)] as const;
  };

  const save = () =>
    attempt(notify, () => {
      const paise = amountOf(amount, 'Amount');
      if (theyOwe && !asAdvance) receiveFromVendor(party.id, paise, pay, staffId);
      else payVendor({ partyId: party.id, amount: paise, pay, asAdvance, staffId, ...(billKey ? { billKey } : {}) });
      clear();
      return theyOwe && !asAdvance ? `${formatINR(paise)} received from ${party.name}` : `${formatINR(paise)} paid to ${party.name}`;
    });

  return (
    <Modal title={party.name} size="lg" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm font-semibold">{balanceText(-row.owed)}{row.advance > 0 ? <span className="font-normal text-amber-700"> · advance with them {formatINR(row.advance)}</span> : null}</p>
        {row.owed > 0 ? <p className="num text-xs text-slate-600">0-30 days {formatINR(age.d30, true)} · 31-60 {formatINR(age.d60, true)} · 61-90 {formatINR(age.d90, true)} · older {formatINR(age.older, true)}</p> : null}
        {open.length > 0 ? (
          <ul aria-label="Open bills" className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {open.map((b) => (
              <li key={b.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>{b.text}<span className="block text-xs text-slate-500">{countOf(b.age, 'day')} old, due <DueText bill={b} /></span></span>
                <span className="flex items-center gap-2">
                  <span className="num text-right"><b>{formatINR(b.left)}</b>{b.paid > 0 ? <span className="block text-xs text-slate-500">of {formatINR(b.amount)}</span> : null}</span>
                  <Button className="py-1" aria-label={`Pay ${b.text}`} onClick={() => { setBillKey(b.key); setAmount(rupeeText(b.left)); }}>Pay this</Button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <section aria-label="Payment" className="space-y-3 rounded-xl p-3 ring-1 ring-slate-200">
          <h3 className="text-sm font-semibold text-slate-700">{theyOwe && !asAdvance ? 'Money received back' : 'Make a payment'}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount"><RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            {theyOwe && !asAdvance ? null : (
              <Field label="For which bill">
                <select className={inputClass} value={billKey} onChange={(e) => setBillKey(e.target.value)}>
                  <option value="">Oldest first</option>
                  {open.map((b) => <option key={b.key} value={b.key}>{b.text}</option>)}
                </select>
              </Field>
            )}
          </div>
          <PayPicker value={pay} onChange={setPay} label={theyOwe && !asAdvance ? 'Received by' : 'Paid by'} />
          {drawer.field}
          {party.kind === 'karigar' ? <p className="text-xs text-slate-500">Advances and final settlement of a karigar are on the Karigar page.</p> : (
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={asAdvance} onChange={(e) => setAsAdvance(e.target.checked)} /> This is an advance: pay more than we owe</label>
          )}
          <Button tone="primary" disabled={busy} onClick={LIVE ? saveLive : save}>{theyOwe && !asAdvance ? 'Save money received' : 'Save payment'}</Button>
        </section>
        <details className="rounded-xl p-3 ring-1 ring-slate-200">
          <summary className="cursor-pointer text-sm font-semibold text-slate-700">Payment terms</summary>
          <div className="mt-3 space-y-3">
            <Field label="Credit days"><input className={`num ${inputClass}`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={msme} onChange={(e) => setMsme(e.target.checked)} /> Registered as a micro or small business (Udyam)</label>
            {msme ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={agreement} onChange={(e) => setAgreement(e.target.checked)} /> Payment days are agreed in writing (at most 45 days; without it, 15 days)</label> : null}
            <Button disabled={busy} onClick={() => void (LIVE ? run(async () => { await live.saveTerms(...termsOf()); return 'Terms saved'; }) : attempt(notify, () => { saveTerms(...termsOf(), staffId); return 'Terms saved'; }))}>Save terms</Button>
          </div>
        </details>
        <StatementTable rows={rows} name={party.name} />
      </div>
    </Modal>
  );
}

export function ChargesDialog({ bill, staffId, notify, onClose }: { bill: OpenBill; staffId: string; notify: Notify; onClose: () => void }) {
  const [amount, setAmount] = useState(rupeeText(bill.left));
  const [paidTo, setPaidTo] = useState('');
  const [pay, setPay] = useState<Pay>({ how: 'cash' });
  const { busy, run } = useChange(notify);
  const drawer = useDrawer(pay.how === 'cash', 'From the drawer of');
  const saveLive = async () => {
    const ok = await run(async () => {
      await live.payCharges({ billKey: bill.key, amount: amountOf(amount, 'Amount'), pay: { ...pay, deviceId: drawer.deviceId }, paidTo });
      return 'Freight and packing paid';
    });
    if (ok) onClose();
  };
  const save = () => attempt(notify, () => { payCharges({ billKey: bill.key, amount: amountOf(amount, 'Amount'), pay, paidTo, staffId }); return 'Freight and packing paid'; }) && onClose();
  return (
    <Modal title={`Freight and packing: ${bill.text}`} onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void (LIVE ? saveLive() : save())}>Save payment</Button></div>}>
      <div className="space-y-3">
        <Field label="Amount"><RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Paid to"><input className={inputClass} value={paidTo} onChange={(e) => setPaidTo(e.target.value)} placeholder="Transporter or packer" /></Field>
        <PayPicker value={pay} onChange={setPay} />
        {drawer.field}
      </div>
    </Modal>
  );
}

export function ReturnDialog({ staffId, notify, onClose, onSaved }: { staffId: string; notify: Notify; onClose: () => void; onSaved: (n: DebitNote) => void }) {
  const { purchases, batches, variants, designs, movements, parties, settings, locations } = useData();
  const [purchaseId, setPurchaseId] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const stock = useMemo(() => stockByBatch(movements, settings.locationId), [movements, settings.locationId]);
  const lots = purchases.filter((p) => p.vendorId && batches.some((b) => b.lotNo === p.lotNo && (stock.get(b.id) ?? 0) > 0));
  const purchase = purchases.find((p) => p.id === purchaseId);
  const lot = batches
    .filter((b) => b.lotNo === purchase?.lotNo && (stock.get(b.id) ?? 0) > 0)
    .flatMap((b) => variants.filter((v) => v.id === b.variantId).map((v) => ({ b, v })))
    .sort((a, c) => a.v.designId.localeCompare(c.v.designId) || compareSizes(a.v.size, c.v.size));
  const lines = () => lot.map(({ b, v }) => ({ batchId: b.id, qty: wholeNumber(qty[b.id] ?? '', `Size ${v.size}`) }));
  let plan: ReturnType<typeof previewReturn> | null = null;
  try {
    plan = purchaseId ? previewReturn(purchaseId, lines()) : null;
  } catch {
    plan = null;
  }
  const { busy, run } = useChange(notify);
  const saveLive = async () => {
    let note: DebitNote | undefined;
    await run(async () => {
      if (!purchaseId) throw new Error('Choose the lot');
      previewReturn(purchaseId, lines()); // says at once when a number is not possible
      note = await live.returnToVendor({ purchaseId, lines: lines(), reason });
      return `Debit note ${note.no} saved, pairs are out of stock`;
    });
    if (note) onSaved(note);
  };
  const save = () => {
    let note: DebitNote | undefined;
    const ok = attempt(notify, () => {
      if (!purchaseId) throw new Error('Choose the lot');
      note = returnToVendor({ purchaseId, lines: lines(), reason, staffId });
      return `Debit note ${note.no} saved, pairs are out of stock`;
    });
    if (ok && note) onSaved(note);
  };
  return (
    <Modal title="Send pairs back to the vendor" size="lg" onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void (LIVE ? saveLive() : save())}>Save debit note</Button></div>}>
      <div className="space-y-4">
        {LIVE && locations.length > 1 ? <p className="text-sm text-slate-600">From the stock of <b>{settings.storeName}</b>. Choose another place in Settings.</p> : null}
        <Field label="Lot">
          <select className={inputClass} value={purchaseId} onChange={(e) => { setPurchaseId(e.target.value); setQty({}); }}>
            <option value="">Choose…</option>
            {lots.map((p) => <option key={p.id} value={p.id}>Lot {p.lotNo} · {parties.find((x) => x.id === p.vendorId)?.name} · {formatDate(`${p.receivedOn}T12:00:00`)}</option>)}
          </select>
        </Field>
        {lot.map(({ b, v }) => (
          <div key={b.id} className="grid grid-cols-[1fr_6rem] items-center gap-2">
            <span className="text-sm">{designs.find((d) => d.id === v.designId)?.name}, size <b>{v.size}</b> {v.colour} <span className="text-slate-500">({stock.get(b.id)} in stock)</span></span>
            <input aria-label={`Pairs back of size ${v.size} ${v.colour}`} className={`num ${inputClass}`} inputMode="numeric" placeholder="Pairs" value={qty[b.id] ?? ''} onChange={(e) => setQty({ ...qty, [b.id]: e.target.value })} />
          </div>
        ))}
        <Field label="Reason"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Sole coming off" /></Field>
        {plan ? (
          <div className="num rounded-xl bg-slate-50 p-3 text-sm">
            Vendor gives back <b>{formatINR(plan.total)}</b>{plan.gst ? ` (with GST ${formatINR(plan.gst)})` : ''}.
            {plan.lost > 0 ? <span className="block text-xs text-slate-600">{formatINR(plan.lost)} of freight or our own material in these pairs is our loss.</span> : null}
            {purchase?.settled ? <span className="block text-xs text-slate-600">This lot was already paid, so the vendor will owe us this money.</span> : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export function NoteDialog({ note, onClose }: { note: DebitNote; onClose: () => void }) {
  const { parties, settings } = useData();
  const vendor = parties.find((p) => p.id === note.vendorId);
  const sheet = <NoteSheet note={note} />;
  return (
    <Modal
      title={`Debit note ${note.no}`}
      size="lg"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {vendor?.mobile ? (
            <a className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50" target="_blank" rel="noreferrer" href={waLink(vendor.mobile, debitNoteText(note, vendor.name, settings.businessName))}><MessageCircle size={16} /> Send on WhatsApp</a>
          ) : null}
          <Button tone="primary" onClick={() => printWithPage('size: A5; margin: 10mm')}><Printer size={16} /> Print</Button>
        </div>
      }
    >
      {sheet}
      <PrintPortal>{sheet}</PrintPortal>
    </Modal>
  );
}

function NoteSheet({ note }: { note: DebitNote }) {
  const { parties, settings, batches, variants, designs } = useData();
  const vendor = parties.find((p) => p.id === note.vendorId);
  return inEnglish(() => (
    <div className="space-y-2 bg-white text-sm text-black">
      <div className="flex justify-between gap-4">
        <div><b>{settings.businessName}</b><div>{settings.address}</div>{settings.composition ? null : <div>GSTIN {settings.gstin}</div>}</div>
        <div className="text-right"><b>Debit note {note.no}</b><div>{formatDate(note.at)}</div><div>Lot {note.lotNo}</div></div>
      </div>
      <div>To: <b>{vendor?.name}</b>{vendor?.gstin ? `, GSTIN ${vendor.gstin}` : ''}</div>
      <ul className="divide-y divide-slate-200 border-y border-slate-300">
        {note.lines.map((l) => {
          const v = variants.find((x) => x.id === batches.find((b) => b.id === l.batchId)?.variantId);
          return <li key={l.batchId} className="flex justify-between py-1"><span>{designs.find((d) => d.id === v?.designId)?.name}, size {v?.size} {v?.colour}</span><span className="num">{countOf(l.qty, 'pair')}</span></li>;
        })}
      </ul>
      <div className="num text-right">Goods {formatINR(note.goods)}{note.gst ? <> · GST {formatINR(note.gst)}</> : null} · <b>Total {formatINR(note.total)}</b></div>
      <div>Reason: {note.reason}</div>
    </div>
  ));
}
