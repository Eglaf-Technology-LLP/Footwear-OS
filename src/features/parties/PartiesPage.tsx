import { useEffect, useMemo, useState } from 'react';
import { FileText, HandCoins, MessageCircle, PhoneCall, Plus } from 'lucide-react';
import { Page, PartySelect, Table, Tabs, attempt, downloadFile, toCsv, useChange, useMe, useSenior, waLink, type ModuleProps } from '../../components/kit';
import { Button, Modal, Stat } from '../../components/ui';
import { isErased, searchCustomers } from '../../data/customers';
import { allVouchers } from '../../data/books';
import { LIVE } from '../../data/mode';
import { parseRupees } from '../../data/purchase';
import { useSelling } from '../../data/sellingStore';
import { useData } from '../../data/store';
import type { Party, PartyKind, PriceListId } from '../../data/types';
import { ageing, statement, type StatementRow } from '../../domain/ageing';
import { STATES } from '../../domain/gstin';
import { formatINR } from '../../domain/money';
import { formatDate, isValidMobile } from '../../lib/util';
import { go } from '../../lib/router';
import { theEngine } from '../../live/account';
import { useLive } from '../../live/engine';
import { CounterSelect, OldDatabaseNote, useOfficeCounters } from '../../live/OfficeCounter';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { StatementDialog } from './StatementDialog';

const KINDS: { id: PartyKind; label: string }[] = [
  { id: 'customer', label: 'Customers' },
  { id: 'retailer', label: 'Retailers' },
  { id: 'vendor', label: 'Vendors' },
  { id: 'karigar', label: 'Karigar' },
  { id: 'broker', label: 'Brokers' },
  { id: 'transporter', label: 'Transporters' },
];
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Everyone the shop deals with, what they owe, and money received from them. */
export function PartiesPage({ notify }: ModuleProps) {
  const me = useMe();
  const senior = useSenior();
  const dues = useLive((s) => s.snapshot?.dues);
  const data = useData();
  const [kind, setKind] = useState<PartyKind>('customer');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Party | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const accounts = useMemo(() => {
    const books = allVouchers(data);
    return data.parties.map((party) => {
      const rows = statement(books, party.id);
      const balance = rows[rows.length - 1]?.balance ?? 0;
      // Live, this device holds only recent papers, so the server says how old the udhaar is.
      const d = dues?.find((x) => x.party_id === party.id);
      const age = LIVE ? { d30: d?.d30 ?? 0, d60: d?.d60 ?? 0, d90: d?.d90 ?? 0, older: d?.older ?? 0, oldestDays: d?.oldest_days ?? 0 } : ageing(rows);
      return { party, rows, balance, age, late: balance > 0 && age.oldestDays > (party.creditDays ?? 0) };
    });
  }, [data, dues]);

  const q = query.trim().toLowerCase();
  // A salesperson finds one customer at a time; the whole list with dues is for the owner and manager.
  const search = senior ? null : searchCustomers(data.parties, query, LIVE ? 'salesperson' : me.role);
  const found = new Set(search && 'list' in search ? search.list.map((p) => p.id) : []);
  const shown = accounts
    .filter((a) => a.party.kind === kind && !isErased(a.party) && (senior ? !q || a.party.name.toLowerCase().includes(q) || a.party.mobile?.includes(q) : found.has(a.party.id)))
    .sort((a, b) => b.balance - a.balance || a.party.name.localeCompare(b.party.name));
  const owedToUs = accounts.reduce((a, x) => a + Math.max(0, x.balance), 0);
  const lateSum = accounts.filter((a) => a.late).reduce((a, x) => a + x.balance, 0);
  const current = accounts.find((a) => a.party.id === open);

  return (
    <Page
      icon={HandCoins}
      title="Parties and udhaar"
      actions={
        <>
          {senior ? <Button onClick={() => go('collections')}><PhoneCall size={16} /> Collections</Button> : null}
          {senior ? (
            <Button
              onClick={() =>
                downloadFile('udhaar.csv', toCsv([
                  ['Name', 'Mobile', 'Owes', '0-30 days', '31-60', '61-90', 'Over 90'],
                  ...accounts.filter((a) => a.balance > 0).map((a) => [a.party.name, a.party.mobile ?? '', a.balance / 100, a.age.d30 / 100, a.age.d60 / 100, a.age.d90 / 100, a.age.older / 100]),
                ]))
              }
            >
              Udhaar list (CSV)
            </Button>
          ) : null}
          <Button tone="primary" onClick={() => setEditing('new')}>
            <Plus size={16} /> Add
          </Button>
        </>
      }
    >
      <OldDatabaseNote />
      {senior ? (
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Customers owe us" value={formatINR(owedToUs, true)} />
          <Stat label="Owed by people who are late" value={formatINR(lateSum, true)} tone={lateSum ? 'bad' : undefined} />
        </div>
      ) : null}
      <Tabs value={kind} onChange={setKind} options={senior ? KINDS : KINDS.slice(0, 1)} />
      <input aria-label="Find a party" className={inputClass} placeholder="Name or mobile" value={query} onChange={(e) => setQuery(e.target.value)} />
      <Table
        rows={shown}
        keyOf={(a) => a.party.id}
        empty={search && 'message' in search ? search.message : 'No one found.'}
        columns={[
          { head: 'Name', cell: (a) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setOpen(a.party.id)}>{a.party.name}</button> },
          { head: 'Mobile', cell: (a) => <span className="num">{a.party.mobile ?? ''}</span> },
          { head: 'Balance', right: true, cell: (a) => <Balance value={a.balance} /> },
          { head: 'Oldest', right: true, cell: (a) => (a.balance > 0 && (senior || !LIVE) ? <span className={a.late ? 'font-semibold text-rose-700' : ''}>{a.age.oldestDays} days</span> : '') },
          { head: 'Limit', right: true, cell: (a) => (a.party.creditLimit ? formatINR(a.party.creditLimit, true) : '') },
        ]}
      />
      {editing ? <PartyDialog party={editing === 'new' ? undefined : editing} kind={kind} senior={senior} notify={notify} onClose={() => setEditing(null)} /> : null}
      {current ? <AccountDialog account={current} notify={notify} onEdit={() => { setEditing(current.party); setOpen(null); }} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}

function Balance({ value }: { value: number }) {
  if (value === 0) return <span className="text-slate-400">Clear</span>;
  return value > 0 ? <span className="font-semibold text-rose-700">Owes {formatINR(value)}</span> : <span className="font-semibold">We owe {formatINR(-value)}</span>;
}

type Account = { party: Party; rows: ReturnType<typeof statement>; balance: number; age: ReturnType<typeof ageing> };

/** Asked for no reminders, under Collections. */
function useMuted(partyId: string): boolean {
  const live = useSelling((s) => s.debts);
  const notes = useSelling((s) => s.notes);
  const all = LIVE ? (live?.find((d) => d.partyId === partyId)?.notes ?? []) : notes.filter((n) => n.partyId === partyId);
  return [...all].sort((a, b) => b.at.localeCompare(a.at)).find((n) => n.kind === 'mute' || n.kind === 'unmute')?.kind === 'mute';
}

function AccountDialog({ account, notify, onEdit, onClose }: { account: Account; notify: ModuleProps['notify']; onEdit: () => void; onClose: () => void }) {
  const me = useMe();
  const settings = useData((s) => s.settings);
  const recordMoney = useData((s) => s.recordMoney);
  const { party, balance, age } = account;
  const senior = useSenior();
  const muted = useMuted(party.id);
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<'cash' | 'home' | 'upi' | 'bank' | 'card'>('cash');
  const [note, setNote] = useState('');
  const [paper, setPaper] = useState(false);
  const buyer = party.kind === 'customer' || party.kind === 'retailer';

  // Live, the full account is on the server; until it comes, or with no internet, the recent papers are shown.
  const [full, setFull] = useState<StatementRow[] | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!LIVE) return;
    let gone = false;
    theEngine().statement(party.id).then(
      (r) => {
        if (gone) return;
        setFull(r);
        setMissing(false);
      },
      () => {
        if (!gone) setMissing(true);
      },
    );
    return () => void (gone = true);
  }, [party.id, balance]);
  const rows = full ?? account.rows;

  const { office, counters } = useOfficeCounters(mode === 'cash');
  const [device, setDevice] = useState('');
  const deviceId = counters.find((d) => d.id === device)?.id ?? counters[0]?.id ?? '';
  const { busy, run } = useChange(notify);
  const typed = () => {
    const paise = parseRupees(amount);
    if (!paise) throw new Error('Enter an amount');
    if (paise > balance) throw new Error(`${party.name} owes only ${formatINR(balance)}`);
    return paise;
  };
  const receiveLive = () =>
    void run(async () => {
      const paise = typed();
      if (mode === 'bank' && !note.trim()) throw new Error('Enter the bank reference or cheque number');
      if (office && mode === 'cash' && !deviceId) throw new Error('No counter has an open shift. Choose "Cash kept outside the counter" if it did not go into a drawer.');
      await theEngine().takeMoney({ partyId: party.id, amount: paise, how: mode, reference: note, staffId: me.id, ...(office && mode === 'cash' ? { deviceId } : {}) });
      setAmount('');
      setNote('');
      return `${formatINR(paise)} received from ${party.name}`;
    });

  const receive = () =>
    attempt(notify, () => {
      const paise = typed();
      if (mode === 'home' || mode === 'bank') return;
      recordMoney({ direction: 'in', mode, amount: paise, account: 'debtors', partyId: party.id, text: `Received from ${party.name}${note.trim() ? `: ${note.trim()}` : ''}`, staffId: me.id });
      setAmount('');
      setNote('');
      return `${formatINR(paise)} received from ${party.name}`;
    });

  if (paper) return <StatementDialog party={party} onClose={() => setPaper(false)} />;
  return (
    <Modal title={party.name} size="lg" onClose={onClose} {...(LIVE && !senior ? {} : { footer: <div className="flex justify-end gap-2"><Button onClick={onEdit}>Change details</Button></div> })}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Balance value={balance} />
          {senior || buyer ? <Button className="ml-auto" onClick={() => setPaper(true)}><FileText size={16} /> Statement to print or send</Button> : null}
          {balance > 0 && party.mobile && !muted ? (
            <a
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
              target="_blank"
              rel="noreferrer"
              href={waLink(party.mobile, `Namaste ${party.name}, ${settings.businessName} mein aapka ${formatINR(balance)} baaki hai. UPI: ${settings.upiVpa}. Dhanyavaad.`)}
            >
              <MessageCircle size={16} /> Remind on WhatsApp
            </a>
          ) : null}
        </div>
        {balance > 0 && (senior || !LIVE) ? (
          <p className="num text-xs text-slate-600">
            0-30 days {formatINR(age.d30, true)} · 31-60 {formatINR(age.d60, true)} · 61-90 {formatINR(age.d90, true)} · older {formatINR(age.older, true)}
          </p>
        ) : null}
        {buyer && balance > 0 ? (
          <section aria-label="Receive money" className="grid grid-cols-2 items-end gap-2 rounded-xl p-3 ring-1 ring-slate-200 sm:grid-cols-4">
            <Field label="Amount received"><RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label="How">
              <select className={inputClass} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="cash">{office ? 'Cash into a counter drawer' : 'Cash'}</option>
                {office ? <option value="home">Cash kept outside the counter</option> : null}
                <option value="upi">{LIVE ? 'UPI' : 'UPI or bank'}</option>
                {LIVE ? <option value="bank">Bank transfer or cheque</option> : null}
                <option value="card">Card</option>
              </select>
            </Field>
            <Field label={LIVE ? 'Reference (UPI, cheque)' : 'Note'}><input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <Button tone="primary" disabled={busy} onClick={LIVE ? receiveLive : receive}>{busy ? 'Saving…' : 'Receive'}</Button>
            {office && mode === 'cash' ? <CounterSelect label="Into the drawer of" counters={counters} value={deviceId} onChange={setDevice} /> : null}
          </section>
        ) : null}
        {LIVE && !full ? <p className="text-xs text-slate-500">{missing ? 'The full account could not be loaded. These are only the recent papers on this device; the balance above is right as of the last time the server was heard.' : 'Loading the full account…'}</p> : null}
        <Table
          rows={[...rows].reverse()}
          keyOf={(r) => r.id}
          empty="No entries yet."
          columns={[
            { head: 'Date', cell: (r) => formatDate(r.at) },
            { head: 'Entry', cell: (r) => r.text },
            { head: 'Given', right: true, cell: (r) => (r.debit ? formatINR(r.debit) : '') },
            { head: 'Received', right: true, cell: (r) => (r.credit ? formatINR(r.credit) : '') },
            { head: 'Balance', right: true, cell: (r) => formatINR(r.balance) },
          ]}
        />
      </div>
    </Modal>
  );
}

function PartyDialog({ party, kind, senior, notify, onClose }: { party: Party | undefined; kind: PartyKind; senior: boolean; notify: ModuleProps['notify']; onClose: () => void }) {
  const me = useMe();
  const saveParty = useData((s) => s.saveParty);
  const [p, setP] = useState<Omit<Party, 'id'> & { id?: string }>(party ?? { kind, name: '' });
  const [limit, setLimit] = useState(party?.creditLimit ? String(party.creditLimit / 100) : '');
  const [days, setDays] = useState(party?.creditDays ? String(party.creditDays) : '');
  const text = (key: 'name' | 'mobile' | 'gstin' | 'address') => ({ className: inputClass, value: p[key] ?? '', onChange: (e: { target: { value: string } }) => setP({ ...p, [key]: e.target.value }) });

  const { busy, run } = useChange(notify);
  const checked = (): Omit<Party, 'id'> & { id?: string } => {
    const { mobile: m, gstin: g, address: a, ...rest } = p;
    const mobile = m?.trim();
    const gstin = g?.trim().toUpperCase();
    if (mobile && !isValidMobile(mobile)) throw new Error('Mobile must be 10 digits, starting 6 to 9');
    if (gstin && !GSTIN.test(gstin)) throw new Error('This GSTIN is not in the right format');
    const creditLimit = limit.trim() ? parseRupees(limit) : 0;
    if (creditLimit === null || (days && !/^\d{1,3}$/.test(days))) throw new Error('Check the credit limit and days');
    return {
      ...rest,
      // The select shows A for a new retailer, so that is what is saved.
      ...(rest.kind === 'retailer' ? { priceList: rest.priceList ?? 'A' } : {}),
      ...(mobile ? { mobile } : {}),
      ...(gstin ? { gstin, stateCode: gstin.slice(0, 2) } : {}),
      ...(a?.trim() ? { address: a.trim() } : {}),
      ...(creditLimit || party?.creditLimit ? { creditLimit } : {}),
      ...(days ? { creditDays: Number(days) } : {}),
    };
  };
  const save = () => {
    if (LIVE && party) {
      return void run(async () => {
        const next = checked();
        if (!next.name.trim()) throw new Error('Enter the name');
        await theEngine().changeParty({ ...next, id: party.id });
        onClose();
        return `${next.name} saved`;
      });
    }
    attempt(notify, () => {
      saveParty(checked(), me.id);
      onClose();
      return `${p.name} saved`;
    });
  };

  return (
    <Modal title={party ? `Change ${party.name}` : 'Add a party'} onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button></div>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <select className={inputClass} value={p.kind} disabled={Boolean(party)} onChange={(e) => setP({ ...p, kind: e.target.value as PartyKind })}>
            {(senior ? KINDS : KINDS.slice(0, 1)).map((k) => (
              <option key={k.id} value={k.id}>{k.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Name"><input {...text('name')} autoFocus /></Field>
        <Field label="Mobile"><input {...text('mobile')} inputMode="numeric" maxLength={10} /></Field>
        <Field label="GSTIN (if any)"><input {...text('gstin')} /></Field>
        <Field label="Address" className="col-span-2"><input {...text('address')} /></Field>
        {senior && (p.kind === 'customer' || p.kind === 'retailer') ? (
          <>
            <Field label="Udhaar limit" hint="Empty means no udhaar"><RupeeInput value={limit} onChange={(e) => setLimit(e.target.value)} /></Field>
            <Field label="Days to pay"><input className={inputClass} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          </>
        ) : null}
        {senior && p.kind === 'retailer' ? (
          <>
            <Field label="Price list">
              <select className={inputClass} value={p.priceList ?? 'A'} onChange={(e) => setP({ ...p, priceList: e.target.value as PriceListId })}>
                {['A', 'B', 'C'].map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </Field>
            {LIVE && !p.gstin?.trim() ? (
              <Field label="State" hint="Needed for a wholesale invoice when there is no GSTIN">
                <select className={inputClass} value={p.stateCode ?? ''} onChange={(e) => setP({ ...p, stateCode: e.target.value })}>
                  <option value="">Choose…</option>
                  {Object.entries(STATES).filter(([code]) => code !== '97').sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                </select>
              </Field>
            ) : null}
            <Field label="Broker"><PartySelect label="Broker" kinds={['broker']} value={p.brokerId ?? ''} onChange={(brokerId) => setP({ ...p, brokerId })} /></Field>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
