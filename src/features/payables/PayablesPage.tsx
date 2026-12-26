import { useMemo, useState } from 'react';
import { Landmark, Printer, TriangleAlert } from 'lucide-react';
import { Page, Table, Tabs, useMe, type ModuleProps } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import { allVouchers } from '../../data/books';
import { partyBooks, useKarigar } from '../../data/karigarStore';
import { sideBalance } from '../../data/moneyRules';
import { DEFAULT_CREDIT_DAYS, billDue, openBills, type DebitNote, type OpenBill } from '../../data/payables';
import { usePayables } from '../../data/payablesStore';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { countOf } from './MoneyParts';
import { ChargesDialog, DueText, NoteDialog, ReturnDialog, VendorAccount, type VendorRow } from './PayableDialogs';

/** What the shop owes, to whom, and by when. */
export function PayablesPage({ notify }: ModuleProps) {
  const me = useMe();
  const data = useData();
  const receipts = useKarigar((s) => s.receipts);
  const { terms, notes } = usePayables();
  const [tab, setTab] = useState<'due' | 'vendors' | 'charges' | 'returns'>('due');
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [charge, setCharge] = useState<OpenBill | null>(null);
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState<DebitNote | null>(null);
  const today = localDay();

  const { rows, charges } = useMemo(() => {
    const all = allVouchers(data);
    const joined = partyBooks(all, receipts);
    const received = new Map(data.purchases.map((p) => [p.id, p.receivedOn]));
    const list = data.parties
      .map((party): VendorRow => {
        const { bills } = openBills(joined, 'creditors', party.id);
        return {
          party,
          owed: -sideBalance(all, 'creditors', party.id),
          advance: sideBalance(all, 'karigar_advance', party.id),
          bills: bills.map((b) => ({ ...b, ...billDue(received.get(b.key) ?? localDay(new Date(b.at)), party.creditDays ?? DEFAULT_CREDIT_DAYS, terms[party.id], today) })),
        };
      })
      .filter((r) => r.party.kind === 'vendor' || r.party.kind === 'karigar' || r.owed !== 0);
    return { rows: list, charges: openBills(all, 'charges_payable', undefined).bills.filter((b) => b.left > 0) };
  }, [data, receipts, terms, today]);

  const due = rows.flatMap((r) => r.bills.filter((b) => b.left > 0).map((b) => ({ ...b, party: r.party }))).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const total = rows.reduce((a, r) => a + Math.max(0, r.owed), 0);
  const overdue = due.filter((b) => b.daysLeft < 0).reduce((a, b) => a + b.left, 0);
  const risky = due.filter((b) => b.msme);
  const current = rows.find((r) => r.party.id === vendorId);

  return (
    <Page icon={Landmark} title="Vendor payments" hint="What we owe vendors and karigars, bill by bill." actions={<Button onClick={() => setReturning(true)}>Send pairs back</Button>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="We owe" value={formatINR(total, true)} hint={countOf(due.length, 'open bill')} />
        <Stat label="Past the due date" value={formatINR(overdue, true)} tone={overdue ? 'bad' : undefined} />
        <Stat label="Due in 7 days" value={formatINR(due.filter((b) => b.daysLeft >= 0 && b.daysLeft <= 7).reduce((a, b) => a + b.left, 0), true)} />
        <Stat label="Freight and packing" value={formatINR(charges.reduce((a, b) => a + b.left, 0), true)} />
      </div>
      {risky.length > 0 ? (
        <div role="alert" className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-900 ring-1 ring-rose-200">
          <p className="flex items-center gap-1.5 font-semibold"><TriangleAlert size={16} /> Small (MSME) vendors to pay in time</p>
          <ul className="mt-1 space-y-0.5">
            {risky.map((b) => (
              <li key={b.key}>{b.party.name}: {formatINR(b.left)} for {b.text}, {b.msme === 'over' ? 'the legal limit passed on' : 'pay by'} {formatDate(`${b.msmeBy}T12:00:00`)}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs">After the limit, interest is owed and the expense may not count for income tax this year. Ask your CA.</p>
        </div>
      ) : null}
      <Tabs value={tab} onChange={setTab} options={[{ id: 'due', label: 'Bills to pay' }, { id: 'vendors', label: 'Vendors' }, { id: 'charges', label: 'Freight and packing' }, { id: 'returns', label: 'Pairs sent back' }]} />

      {tab === 'due' ? (
        <Table
          rows={due}
          keyOf={(b) => `${b.party.id}-${b.key}`}
          empty="Nothing is owed. Lots entered before the books started count as paid."
          columns={[
            { head: 'Vendor and bill', cell: (b) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setVendorId(b.party.id)}>{b.party.name}<span className="block text-xs font-normal text-slate-600">{b.text}</span></button> },
            { head: 'Left to pay', right: true, cell: (b) => <b>{formatINR(b.left)}</b> },
            { head: 'Due', cell: (b) => <><DueText bill={b} /><span className="block text-xs text-slate-500">{countOf(b.age, 'day')} old</span></> },
          ]}
        />
      ) : null}
      {tab === 'vendors' ? (
        <Table
          rows={rows}
          keyOf={(r) => r.party.id}
          empty="No vendors yet. Add them in Stock in."
          columns={[
            { head: 'Vendor or karigar', cell: (r) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setVendorId(r.party.id)}>{r.party.name}</button> },
            { head: 'Balance', right: true, cell: (r) => <span className={r.owed < 0 ? 'text-emerald-700' : ''}>{r.owed < 0 ? `Owes us ${formatINR(-r.owed)}` : formatINR(r.owed)}</span> },
            { head: 'Open bills', right: true, cell: (r) => r.bills.filter((b) => b.left > 0).length },
            { head: 'Credit days', right: true, cell: (r) => r.party.creditDays ?? DEFAULT_CREDIT_DAYS },
            { head: '', cell: (r) => (terms[r.party.id]?.msme ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">MSME</span> : '') },
          ]}
        />
      ) : null}
      {tab === 'charges' ? (
        <Table
          rows={charges}
          keyOf={(b) => b.key}
          empty="No freight or packing to pay."
          columns={[
            { head: 'Delivery', cell: (b) => b.text },
            { head: 'Date', cell: (b) => formatDate(b.at) },
            { head: 'Left to pay', right: true, cell: (b) => <b>{formatINR(b.left)}</b> },
            { head: '', right: true, cell: (b) => <Button className="py-1" onClick={() => setCharge(b)}>Pay</Button> },
          ]}
        />
      ) : null}
      {tab === 'returns' ? (
        <Table
          rows={notes}
          keyOf={(n) => n.id}
          empty="No pairs were sent back yet."
          columns={[
            { head: 'Debit note', cell: (n) => <span className="num font-medium">{n.no}</span> },
            { head: 'Date', cell: (n) => formatDate(n.at) },
            { head: 'Vendor', cell: (n) => data.parties.find((p) => p.id === n.vendorId)?.name },
            { head: 'Pairs', right: true, cell: (n) => n.lines.reduce((a, l) => a + l.qty, 0) },
            { head: 'Amount', right: true, cell: (n) => formatINR(n.total) },
            { head: '', right: true, cell: (n) => <Button tone="ghost" className="py-1" aria-label={`Open ${n.no}`} onClick={() => setNote(n)}><Printer size={15} /> Open</Button> },
          ]}
        />
      ) : null}

      {current ? <VendorAccount row={current} staffId={me.id} notify={notify} onClose={() => setVendorId(null)} /> : null}
      {charge ? <ChargesDialog bill={charge} staffId={me.id} notify={notify} onClose={() => setCharge(null)} /> : null}
      {returning ? <ReturnDialog staffId={me.id} notify={notify} onClose={() => setReturning(false)} onSaved={(n) => { setReturning(false); setTab('returns'); setNote(n); }} /> : null}
      {note ? <NoteDialog note={note} onClose={() => setNote(null)} /> : null}
    </Page>
  );
}
