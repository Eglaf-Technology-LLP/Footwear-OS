import { useState } from 'react';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Card, PartySelect, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { cancelExpenseBill, EXPENSE_ACCOUNTS, EXPENSE_VENDORS, expenseError, isInterState, owedOn, saveExpenseBill, taxAt, type ExpenseAccount } from '../../data/expenseBills';
import { inwardOf, type GstPapers, type InwardRow } from '../../data/gstBooks';
import { creditText } from '../../data/gstPack';
import { LIVE } from '../../data/mode';
import type { Pay } from '../../data/moneyRules';
import { localDay, parseRupees } from '../../data/purchase';
import { useData } from '../../data/store';
import { gstinCheckOk, isGstin } from '../../domain/gstin';
import { ACCOUNTS } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import * as live from '../../live/actions/gst';
import { useGstPapers, useRegistrations } from '../../live/gstPapers';
import { Loaded } from '../../live/period';
import { useDrawer } from '../../live/useDrawer';
import { PayPicker, rupeeText } from '../payables/MoneyParts';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

const RATES = ['0', '5', '12', '18', '28', '40'];

export function ExpenseTab({ notify }: { notify: Notify }) {
  const view = useGstPapers(localDay().slice(0, 7));
  return (
    <Loaded view={view}>
      {(p) => (
        <>
          <NewBill p={p} notify={notify} />
          <Bills p={p} notify={notify} />
        </>
      )}
    </Loaded>
  );
}

const empty = () => ({ partyId: '', newName: '', newGstin: '', billNo: '', billDate: localDay(), day: localDay(), account: 'other_expense' as ExpenseAccount, note: '', taxable: '', rate: '18', tax: null as string | null, total: '', inter: null as boolean | null, claim: true, reverse: false, paid: false });

function NewBill({ p, notify }: { p: GstPapers; notify: Notify }) {
  const me = useMe();
  const parties = useData((s) => s.parties);
  const { all, here } = useRegistrations();
  const [f, setF] = useState(empty);
  const [firm, setFirm] = useState('');
  const [pay, setPay] = useState<Pay>({ how: 'upi' });
  const { busy, run } = useChange(notify);
  const drawer = useDrawer(f.paid && pay.how === 'cash', 'From the drawer of');
  const r = all.find((x) => x.key === firm) ?? here;
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  const fresh = f.partyId === 'new';
  const vendor = fresh ? { id: '', kind: 'vendor' as const, name: f.newName.trim(), ...(f.newGstin ? { gstin: f.newGstin } : {}) } : parties.find((x) => x.id === f.partyId);
  const inter = f.inter ?? isInterState(vendor, r.state);
  const taxable = parseRupees(f.taxable) ?? 0;
  const mixed = f.rate === 'mixed';
  const tax = f.tax === null ? (mixed ? 0 : taxAt(taxable, Number(f.rate))) : (parseRupees(f.tax) ?? -1);
  // What cannot be claimed is not offered.
  const claimable = !r.composition && tax > 0 && (f.reverse || isGstin(vendor?.gstin)) && !(!inter && isInterState(vendor, r.state));
  const claim = claimable && f.claim;
  const sum = owedOn({ taxable, tax, roundOff: 0, reverseCharge: f.reverse });
  const total = f.total.trim() === '' ? sum : parseRupees(f.total);
  const input = {
    partyId: f.partyId, billNo: f.billNo.trim(), billDate: f.billDate, day: f.day, account: f.account, note: f.note.trim(), taxable, rate: mixed ? null : Number(f.rate), tax, interState: inter,
    roundOff: (total ?? NaN) - sum, claim, reverseCharge: f.reverse,
  };
  const check = () => {
    if (total === null) throw new Error('The bill total is not a valid amount');
    if (fresh && f.newName.trim().length < 2) throw new Error('Enter the name of the vendor');
    if (fresh && f.newGstin && !(isGstin(f.newGstin) && gstinCheckOk(f.newGstin))) throw new Error('This GSTIN is not right. Type it from the bill.');
    const error = expenseError(input, vendor, { composition: r.composition, stateCode: r.state });
    if (error) throw new Error(error);
  };
  /** A new vendor is saved first and stays chosen, so a second press does not add them again. */
  const partyId = () => {
    if (!fresh) return f.partyId;
    const saved = useData.getState().saveParty({ kind: 'vendor', name: f.newName, ...(f.newGstin ? { gstin: f.newGstin, stateCode: f.newGstin.slice(0, 2) } : {}) }, me.id);
    set({ partyId: saved.id });
    return saved.id;
  };
  const save = () => {
    if (!LIVE) {
      if (attempt(notify, () => { check(); saveExpenseBill({ ...input, partyId: partyId() }, f.paid ? pay : null, me.id); return 'Expense bill saved'; })) setF(empty());
      return;
    }
    void run(async () => {
      check();
      const id = partyId();
      await live.saveExpenseBill({ ...input, partyId: id, firmId: r.firmIds[0]! }, f.paid ? { ...pay, deviceId: drawer.deviceId } : null);
      setF(empty());
      return 'Expense bill saved';
    });
  };

  return (
    <Card title="New expense bill">
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {all.length > 1 ? (
          <Field label="Bill is on our GST number">
            <select className={inputClass} value={r.key} onChange={(e) => setFirm(e.target.value)}>{all.map((x) => <option key={x.key} value={x.key}>{x.gstin}, {x.name}</option>)}</select>
          </Field>
        ) : null}
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-600">Bill from</span>
          {fresh ? <Button onClick={() => set({ partyId: '' })}>Choose from the list</Button> : <PartySelect label="Bill from" kinds={EXPENSE_VENDORS} value={f.partyId} onChange={(id) => set({ partyId: id, inter: null })} />}
          {fresh ? null : <button type="button" className="mt-1 text-xs font-medium text-indigo-700" onClick={() => set({ partyId: 'new', inter: null })}>New vendor</button>}
        </div>
        {fresh ? (
          <>
            <Field label="Name of the vendor"><input className={inputClass} value={f.newName} onChange={(e) => set({ newName: e.target.value })} /></Field>
            <Field label="GSTIN of the vendor" hint="Leave empty if there is none on the bill"><input className={inputClass} value={f.newGstin} maxLength={15} onChange={(e) => set({ newGstin: e.target.value.trim().toUpperCase(), inter: null })} /></Field>
          </>
        ) : null}
        <Field label="What for">
          <select className={inputClass} value={f.account} onChange={(e) => set({ account: e.target.value as ExpenseAccount })}>{EXPENSE_ACCOUNTS.map((a) => <option key={a} value={a}>{ACCOUNTS[a].name}</option>)}</select>
        </Field>
        <Field label="Bill number"><input className={inputClass} value={f.billNo} maxLength={40} onChange={(e) => set({ billNo: e.target.value })} /></Field>
        <Field label="Bill date"><input type="date" className={inputClass} value={f.billDate} max={localDay()} onChange={(e) => set({ billDate: e.target.value })} /></Field>
        <Field label="Date in the books" hint={p.closed && f.day.slice(0, 7) <= p.closed ? 'This month is closed. Choose a later date.' : 'Its month is the month of the credit'}>
          <input type="date" className={inputClass} value={f.day} max={localDay()} onChange={(e) => set({ day: e.target.value })} />
        </Field>
        <Field label="Amount without GST"><RupeeInput value={f.taxable} onChange={(e) => set({ taxable: e.target.value, tax: mixed ? f.tax : null })} /></Field>
        <Field label="GST rate">
          <select className={inputClass} value={f.rate} onChange={(e) => set({ rate: e.target.value, tax: null })}>
            {RATES.map((x) => <option key={x} value={x}>{x === '0' ? 'No GST' : `${x}%`}</option>)}
            <option value="mixed">Several rates</option>
          </select>
        </Field>
        <Field label="GST on the bill"><RupeeInput value={f.tax ?? rupeeText(tax)} onChange={(e) => set({ tax: e.target.value })} /></Field>
        <Field label="Kind of GST">
          <select className={inputClass} value={inter ? 'igst' : 'cgst'} onChange={(e) => set({ inter: e.target.value === 'igst' })}>
            <option value="cgst">CGST and SGST</option>
            <option value="igst">IGST</option>
          </select>
        </Field>
        <Field label={f.reverse ? 'To pay to the vendor' : 'Total of the bill'} hint="Change it if the bill is rounded"><RupeeInput value={f.total} placeholder={String(sum / 100)} onChange={(e) => set({ total: e.target.value })} /></Field>
        <Field label="Note"><input className={inputClass} value={f.note} maxLength={120} onChange={(e) => set({ note: e.target.value })} placeholder="December rent, cartons…" /></Field>
        <div className="space-y-2 text-sm sm:col-span-2 lg:col-span-3">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={f.reverse} onChange={(e) => set({ reverse: e.target.checked })} />
            <span>We pay the GST to the government, not to the vendor (reverse charge)<span className="block text-xs text-slate-500">For example shop rent from an owner without GST, or some road freight. CA to confirm.</span></span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={claim} disabled={!claimable} onChange={(e) => set({ claim: e.target.checked })} />
            <span>Take this GST as credit<span className="block text-xs text-slate-500">Not for food, most cars, personal use and others blocked by section 17(5): then the GST is part of the expense. When unsure, ask your CA.</span></span>
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.paid} onChange={(e) => set({ paid: e.target.checked })} /> Already paid</label>
          {f.paid ? <PayPicker value={pay} onChange={setPay} /> : <p className="text-xs text-slate-500">Until you pay it, it is listed under Vendor payments.</p>}
          {f.paid ? drawer.field : null}
          <p>Expense {formatINR(taxable + (claim ? 0 : Math.max(0, tax)))}, credit {formatINR(claim ? tax : 0)}, to pay to the vendor {formatINR(total ?? sum)}{f.reverse ? `, GST to the government ${formatINR(Math.max(0, tax))}` : ''}.</p>
          <Button type="submit" tone="primary" disabled={busy}>Save expense bill</Button>
          <p className="text-xs text-slate-500">Machines, furniture and other things that last for years do not belong here: give those bills to your CA.</p>
        </div>
      </form>
    </Card>
  );
}

const COLUMNS: ReportColumn<InwardRow>[] = [
  { head: 'In the books', kind: 'date', value: (x) => x.day },
  { head: 'Vendor', value: (x) => x.party?.name ?? '', show: (x) => <>{x.party?.name}<span className="block text-xs text-slate-500">{x.party?.gstin}</span></> },
  { head: 'Bill number', value: (x) => x.doc_no },
  { head: 'Bill date', kind: 'date', value: (x) => x.doc_day },
  { head: 'What for', value: (x) => (x.account ? ACCOUNTS[x.account].name : ''), show: (x) => <>{x.account ? ACCOUNTS[x.account].name : ''}<span className="block text-xs text-slate-500">{x.note}</span></> },
  { head: 'Without GST', kind: 'money', total: true, value: (x) => x.taxable },
  { head: 'GST', kind: 'money', total: true, value: (x) => x.tax },
  { head: 'Credit', value: creditText },
];

function Bills({ p, notify }: { p: GstPapers; notify: Notify }) {
  const me = useMe();
  const parties = useData((s) => s.parties);
  const { all } = useRegistrations();
  const [wrong, setWrong] = useState<InwardRow | null>(null);
  const [reason, setReason] = useState('');
  const { busy, run } = useChange(notify);
  const rows = all.flatMap((r) => inwardOf(p.inward, r, parties)).filter((x) => x.kind === 'expense').sort((a, b) => b.at.localeCompare(a.at));
  const reversed = new Set(rows.map((x) => x.reverses));
  const done = 'Reversed. Both entries stay in the books.';
  const columns: ReportColumn<InwardRow>[] = [...COLUMNS, {
    head: 'State', value: (x) => (x.reverses ? 'Reversal' : reversed.has(x.id) ? 'Reversed' : ''),
    show: (x) => (x.reverses ? 'Reversal' : reversed.has(x.id) ? 'Reversed' : <Button aria-label={`Reverse bill ${x.doc_no ?? ''} of ${x.party?.name ?? ''}`} onClick={() => { setWrong(x); setReason(''); }}>Reverse</Button>),
  }];
  const reverse = (x: InwardRow) => {
    if (!LIVE) {
      if (attempt(notify, () => { cancelExpenseBill(x.id, reason, me.id); return done; })) setWrong(null);
      return;
    }
    void run(async () => { await live.cancelExpenseBill(x.id, reason); return done; }).then((ok) => ok && setWrong(null));
  };
  return (
    <>
      <ReportTable title="Expense bills" file="expense-bills" rows={rows} columns={columns} keyOf={(x) => x.id} empty="No expense bills yet." />
      {wrong ? (
        <Modal title="Reverse a wrong bill" onClose={() => setWrong(null)} size="sm">
          <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); reverse(wrong); }}>
            <p>{wrong.text}</p>
            <p className="text-slate-600">
              {p.closed && wrong.month <= p.closed ? 'Its month is closed, so the opposite entry gets today\'s date.' : 'The opposite entry goes on the same day, so the credit leaves the same month.'} If it was paid, the payment stays: reverse it in the Day book, or the vendor owes it to us.
            </p>
            <Field label="What was wrong?"><input autoFocus className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button type="submit" tone="danger" disabled={busy}>Reverse bill</Button>
          </form>
        </Modal>
      ) : null}
    </>
  );
}
