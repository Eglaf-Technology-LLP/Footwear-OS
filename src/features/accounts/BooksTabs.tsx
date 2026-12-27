import { useState } from 'react';
import { Button, Modal, Stat } from '../../components/ui';
import { Table, attempt, downloadFile, toCsv, useChange, useMe, type Notify } from '../../components/kit';
import { ledgerView, movedDrawerCash, reversalState, reverseEntry } from '../../data/accounts';
import { LIVE } from '../../data/mode';
import { inPeriod, type Period } from '../../data/period';
import { useData } from '../../data/store';
import { ACCOUNTS, type AccountId, type Voucher } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { formatDateTime } from '../../lib/util';
import { reverseEntry as reverseLive } from '../../live/actions/money';
import type { BookEntry } from '../../live/papers';
import { useDrawer } from '../../live/useDrawer';
import { Field, inputClass } from '../stockin/Field';

interface Books {
  vouchers: readonly Voucher[];
  period: Period;
}

const money = (n: number) => (n ? formatINR(n) : '');
/** Plus and minus mean little on paper: Dr and Cr say who owes. */
const side = (n: number) => (n === 0 ? formatINR(0) : `${formatINR(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`);

export function DayBook({ vouchers, period, notify }: Books & { notify: Notify }) {
  const me = useMe();
  const stored = useData((s) => s.vouchers);
  const moves = useData((s) => s.cashMovements);
  const parties = useData((s) => s.parties);
  const staff = useData((s) => s.staff);
  const [wrong, setWrong] = useState<Voucher | null>(null);
  const [reason, setReason] = useState('');
  const { busy, run } = useChange(notify);
  const stateOf = (v: Voucher) => (LIVE ? (v as BookEntry).state : reversalState(v, stored));
  const inDrawer = wrong !== null && (LIVE ? (wrong as BookEntry).drawer : movedDrawerCash(wrong, moves));
  const drawer = useDrawer(inDrawer, 'Drawer the cash goes through');
  const saveLive = async (entry: Voucher) => {
    const ok = await run(async () => {
      await reverseLive(entry.id, reason, inDrawer ? drawer.deviceId : undefined);
      return 'Reversed. Both entries stay in the books.';
    });
    if (ok) setWrong(null);
  };
  const rows = vouchers.filter((v) => inPeriod(v.at, period)).reverse();
  const name = (id: string | undefined) => (parties.find((p) => p.id === id) ?? staff.find((p) => p.id === id))?.name;

  return (
    <>
      <Table
        rows={rows}
        keyOf={(v) => v.id}
        empty="Nothing in this period."
        columns={[
          { head: 'When', cell: (v) => <span className="whitespace-nowrap">{formatDateTime(v.at)}</span> },
          { head: 'What', cell: (v) => <span className="block min-w-40">{v.text}</span> },
          {
            head: 'Accounts',
            cell: (v) => (
              <ul className="min-w-56 text-xs">
                {v.lines.map((l, i) => (
                  <li key={i} className="num flex justify-between gap-3">
                    <span>{ACCOUNTS[l.account].name}{name(l.partyId) ? ` (${name(l.partyId)})` : ''}</span>
                    <span className="whitespace-nowrap">{side(l.amount)}</span>
                  </li>
                ))}
              </ul>
            ),
          },
          {
            head: '',
            cell: (v) => {
              const state = stateOf(v);
              if (state === 'open') return <Button onClick={() => { setWrong(v); setReason(''); }} aria-label={`Reverse ${v.text}`}>Reverse</Button>;
              return <span className="text-xs text-slate-500">{state === 'reversed' ? 'Reversed' : state === 'is_reversal' ? 'Reversal' : ''}</span>;
            },
          },
        ]}
      />
      {wrong ? (
        <Modal title="Reverse a wrong entry" onClose={() => setWrong(null)} size="sm">
          <form
            className="space-y-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (LIVE) return void saveLive(wrong);
              if (attempt(notify, () => { reverseEntry(wrong.id, reason, me.id); return 'Reversed. Both entries stay in the books.'; })) setWrong(null);
            }}
          >
            <p>{wrong.text}</p>
            <p className="text-slate-600">
              An opposite entry is added with today's date.
              {inDrawer ? ' It moved cash in the counter drawer, so the drawer changes too. Move the real cash as well.' : ''}
            </p>
            {wrong.refId ? <p className="rounded-lg bg-amber-50 p-2 text-amber-900">This entry belongs to a record on another page (salary, order, lot…). Reversing it here changes the money only. Check that page too.</p> : null}
            {drawer.field}
            <Field label="What was wrong?">
              <input autoFocus className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Button type="submit" tone="danger" disabled={busy}>Reverse entry</Button>
          </form>
        </Modal>
      ) : null}
    </>
  );
}

export function LedgerTab({ vouchers, period, fixed }: Books & { fixed?: AccountId }) {
  const parties = useData((s) => s.parties);
  const staff = useData((s) => s.staff);
  const [choice, setChoice] = useState<string>('a:sales');
  const picked = fixed ? `a:${fixed}` : choice;
  const id = picked.slice(2);
  const isParty = picked.startsWith('p:');
  const view = ledgerView(vouchers, period, (l) => (isParty ? l.partyId === id : l.account === id));
  const title = isParty ? ((parties.find((p) => p.id === id) ?? staff.find((p) => p.id === id))?.name ?? '') : ACCOUNTS[id as AccountId].name;

  return (
    <>
      {fixed ? null : (
        <Field label="Account or person" className="max-w-sm">
          <select className={inputClass} value={choice} onChange={(e) => setChoice(e.target.value)}>
            <optgroup label="Accounts">
              {(Object.keys(ACCOUNTS) as AccountId[]).map((a) => <option key={a} value={`a:${a}`}>{ACCOUNTS[a].name}</option>)}
            </optgroup>
            <optgroup label="People">
              {parties.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}
            </optgroup>
            <optgroup label="Staff">
              {staff.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}
            </optgroup>
          </select>
        </Field>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="At the start" value={side(view.opening)} />
        <Stat label={fixed ? 'Came in' : 'Debit'} value={formatINR(view.debit)} />
        <Stat label={fixed ? 'Went out' : 'Credit'} value={formatINR(view.credit)} />
        <Stat label="At the end" value={side(view.closing)} />
      </div>
      {fixed === 'cash' && (view.closing < 0 || view.opening < 0) ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Cash is below zero, which cannot be. Enter the cash you started with as "Owner put money in".</p>
      ) : null}
      <div className="flex justify-end">
        <Button
          onClick={() =>
            downloadFile(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${period.from}-to-${period.to}.csv`, toCsv([
              ['Date', 'What', 'Against', 'Debit', 'Credit', 'Balance'],
              ['', 'At the start', '', '', '', view.opening / 100],
              ...view.rows.map((r) => [formatDateTime(r.voucher.at), r.voucher.text, r.against, Math.max(0, r.amount) / 100, Math.max(0, -r.amount) / 100, r.balance / 100]),
            ]))
          }
        >
          Download CSV
        </Button>
      </div>
      <Table
        rows={view.rows}
        keyOf={(r) => r.voucher.id}
        empty="Nothing in this period."
        columns={[
          { head: 'When', cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.voucher.at)}</span> },
          { head: 'What', cell: (r) => <span className="block min-w-40">{r.voucher.text}<span className="block text-xs text-slate-500">{r.against}</span></span> },
          { head: fixed ? 'In' : 'Debit', right: true, cell: (r) => money(Math.max(0, r.amount)) },
          { head: fixed ? 'Out' : 'Credit', right: true, cell: (r) => money(Math.max(0, -r.amount)) },
          { head: 'Balance', right: true, cell: (r) => <span className="whitespace-nowrap">{side(r.balance)}</span> },
        ]}
      />
    </>
  );
}
