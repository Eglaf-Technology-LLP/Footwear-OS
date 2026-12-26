import { useState } from 'react';
import { Button } from '../../components/ui';
import { Card, attempt, useMe, type Notify } from '../../components/kit';
import { ENTRY_KINDS, drawerCash, saveEntry, sortCash, unsortedCash, type EntryKind, type EntryMode } from '../../data/accounts';
import { parseRupees } from '../../data/purchase';
import { useData } from '../../data/store';
import { ACCOUNTS, type AccountId } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { formatDateTime } from '../../lib/util';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

const HEADINGS: Record<'in' | 'out', AccountId[]> = {
  out: ['other_expense', 'transport', 'electricity', 'rent', 'capital', 'bank'],
  in: ['capital', 'bank', 'other_income'],
};
const HEADING_TEXT: Partial<Record<AccountId, { in: string; out: string }>> = {
  capital: { in: 'Owner put money in', out: 'Owner took money' },
  bank: { in: 'Taken from bank', out: 'Deposited in bank' },
};

export function EntryTab({ notify }: { notify: Notify }) {
  const me = useMe();
  const data = useData();
  const [kind, setKind] = useState<EntryKind>('rent');
  const [mode, setMode] = useState<EntryMode>('drawer');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [headings, setHeadings] = useState<Record<string, AccountId>>({});
  const info = ENTRY_KINDS[kind];
  const drawer = drawerCash(data);
  const unsorted = unsortedCash(data);
  const comesIn = info.direction === 'in';
  const modeShown = info.cashOnly && mode === 'bank' ? 'drawer' : mode;

  const save = () =>
    attempt(notify, () => {
      saveEntry({ kind, mode: modeShown, amount: parseRupees(amount), note }, me.id);
      setAmount('');
      setNote('');
      return `${info.label} saved`;
    });

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card title="New entry">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label="What is it?">
            <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as EntryKind)}>
              <optgroup label="Expenses">
                {(Object.keys(ENTRY_KINDS) as EntryKind[]).filter((k) => ENTRY_KINDS[k].expense).map((k) => <option key={k} value={k}>{ENTRY_KINDS[k].label}</option>)}
              </optgroup>
              <optgroup label="Other money">
                {(Object.keys(ENTRY_KINDS) as EntryKind[]).filter((k) => !ENTRY_KINDS[k].expense).map((k) => <option key={k} value={k}>{ENTRY_KINDS[k].label}</option>)}
              </optgroup>
            </select>
          </Field>
          <Field label={comesIn ? 'Money goes to' : 'Paid from'} hint={modeShown === 'drawer' ? (drawer === null ? 'No shift is open' : `The drawer should have ${formatINR(drawer)}`) : undefined}>
            <select className={inputClass} value={modeShown} onChange={(e) => setMode(e.target.value as EntryMode)}>
              <option value="drawer">Counter drawer</option>
              <option value="outside">Cash kept outside the drawer</option>
              {info.cashOnly ? null : <option value="bank">UPI or bank</option>}
            </select>
          </Field>
          <Field label="Amount">
            <RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Note">
            <input className={inputClass} value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder="December rent, bill 4521…" />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" tone="primary">Save entry</Button>
            <p className="mt-2 text-xs text-slate-500">The entry gets today's date. A wrong entry is reversed in the Day book, never deleted. Salary, karigar and vendor payments have their own pages.</p>
          </div>
        </form>
      </Card>

      <Card title="Counter cash not sorted yet">
        <p className="mb-2 text-xs text-slate-500">Cash the staff put in or took out of the drawer. Choose the heading so that the profit is right.</p>
        {unsorted.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">Nothing to sort.</p> : null}
        <ul className="divide-y divide-slate-100">
          {unsorted.map((m) => {
            const options = HEADINGS[m.kind];
            const chosen = headings[m.id] ?? options[0]!;
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="min-w-40 flex-1">
                  <b className="num">{m.kind === 'out' ? 'Out' : 'In'} {formatINR(m.amount)}</b> {m.reason}
                  <span className="block text-xs text-slate-500">{formatDateTime(m.at)}, {data.staff.find((s) => s.id === m.staffId)?.name}</span>
                </span>
                <select aria-label={`Heading for ${m.reason}`} className={`${inputClass} !w-auto`} value={chosen} onChange={(e) => setHeadings({ ...headings, [m.id]: e.target.value as AccountId })}>
                  {options.map((a) => <option key={a} value={a}>{HEADING_TEXT[a]?.[m.kind] ?? ACCOUNTS[a].name}</option>)}
                </select>
                <Button onClick={() => attempt(notify, () => { sortCash(m.id, chosen, me.id); return 'Sorted'; })}>Sort</Button>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
