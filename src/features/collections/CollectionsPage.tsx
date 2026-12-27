import { useMemo, useState } from 'react';
import { BellOff, FileText, MessageCircle, Phone, PhoneCall } from 'lucide-react';
import { Card, Page, Tabs, useChange, useMe, waLink, type ModuleProps } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Modal, Stat } from '../../components/ui';
import { allVouchers } from '../../data/books';
import { callList, debtRow, debtsOf, reminderText, type CallList, type CollectionNote, type DebtRow, type Language } from '../../data/collect';
import { LIVE } from '../../data/mode';
import { dayOf } from '../../data/period';
import { localDay, parseRupees } from '../../data/purchase';
import { count, namesOf } from '../../data/reports';
import { useSelling } from '../../data/sellingStore';
import { useData } from '../../data/store';
import type { Party } from '../../data/types';
import { formatINR } from '../../domain/money';
import { go } from '../../lib/router';
import { formatDate, formatDateTime } from '../../lib/util';
import { saveNote } from '../../live/actions/selling';
import { StatementDialog } from '../parties/StatementDialog';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

type Row = DebtRow & { party: Party };

function useDebts(): Row[] {
  const data = useData();
  const live = useSelling((s) => s.debts);
  const notes = useSelling((s) => s.notes);
  return useMemo(() => {
    const today = localDay();
    const debts = LIVE ? (live ?? []) : debtsOf(allVouchers(data), data.parties, notes);
    return debts.flatMap((d) => {
      const party = data.parties.find((p) => p.id === d.partyId);
      return party ? [{ ...debtRow(d, today), party }] : [];
    });
  }, [data, live, notes]);
}
const day = (d: string) => formatDate(`${d}T12:00:00`);

/** Who owes, since when, what they said, and the next call. */
export function CollectionsPage({ notify }: ModuleProps) {
  const rows = useDebts();
  const today = localDay();
  const [list, setList] = useState<CallList>('late');
  const [open, setOpen] = useState<string | null>(null);
  const [queue, setQueue] = useState<Row[] | null>(null);
  const shown = callList(rows, list, today) as Row[];
  const sum = (pick: (r: Row) => number, of: readonly Row[] = rows) => of.reduce((a, r) => a + pick(r), 0);
  const promised = callList(rows, 'today', today);
  const current = rows.find((r) => r.partyId === open);
  // Not twice on one day, and never those who asked for no reminder.
  const toRemind = shown.filter((r) => r.party.mobile && !r.muted && !(r.reminded && dayOf(r.reminded) === today));

  const columns: ReportColumn<Row>[] = [
    { head: 'Name', value: (r) => r.party.name },
    { head: 'Mobile', value: (r) => r.party.mobile ?? '' },
    { head: 'Owes', kind: 'money', total: true, value: (r) => r.owed },
    { head: 'Past its day', kind: 'money', total: true, value: (r) => r.overdue },
    { head: 'Days late', kind: 'number', value: (r) => r.lateDays },
    { head: '0-30 days', kind: 'money', total: true, value: (r) => r.age.d30 },
    { head: '31-60', kind: 'money', total: true, value: (r) => r.age.d60 },
    { head: '61-90', kind: 'money', total: true, value: (r) => r.age.d90 },
    { head: 'Over 90', kind: 'money', total: true, value: (r) => r.age.older },
    { head: 'Last paid', kind: 'date', value: (r) => (r.lastPaid ? dayOf(r.lastPaid.at) : null) },
    { head: 'Promised for', kind: 'date', value: (r) => r.promise?.promisedOn ?? null },
    { head: 'Reminded', kind: 'text', value: (r) => (r.muted ? 'Do not remind' : r.reminded ? formatDate(r.reminded) : '') },
  ];

  return (
    <Page icon={PhoneCall} title="Collections" hint="Udhaar by age and day to pay. Money received clears the oldest bill first." actions={<Button onClick={() => go('parties')}>All parties</Button>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Customers owe us" value={formatINR(sum((r) => r.owed), true)} hint={count(rows.length, 'customer')} />
        <Stat label="Past its day" value={formatINR(sum((r) => r.overdue), true)} hint={count(rows.filter((r) => r.overdue > 0).length, 'customer')} {...(sum((r) => r.overdue) ? { tone: 'bad' as const } : {})} />
        <Stat label="Older than 90 days" value={formatINR(sum((r) => r.age.older), true)} />
        <Stat label="Promised for today or before" value={String(promised.length)} hint={formatINR(sum((r) => r.promise?.amount ?? r.owed, promised as Row[]), true)} />
      </div>
      <Tabs value={list} onChange={setList} options={[{ id: 'today', label: `Promised for today (${promised.length})` }, { id: 'late', label: 'Past the day to pay' }, { id: 'all', label: 'Everyone who owes' }]} />
      <ReportTable
        title="Udhaar" subtitle={`On ${day(today)}`} file={`udhaar-${today}`} rows={shown} columns={columns} keyOf={(r) => r.partyId} onOpen={(r) => setOpen(r.partyId)}
        empty={list === 'today' ? 'Nobody promised to pay by today.' : list === 'late' ? 'Nothing is past its day.' : 'Nobody owes anything.'}
      >
        {toRemind.length > 0 ? <Button tone="success" onClick={() => setQueue(toRemind)}><MessageCircle size={16} /> Remind {count(toRemind.length, 'customer')} one by one</Button> : null}
      </ReportTable>
      {current ? <PersonDialog row={current} notify={notify} onClose={() => setOpen(null)} /> : null}
      {queue ? <Reminders queue={queue} notify={notify} onClose={() => setQueue(null)} /> : null}
    </Page>
  );
}

function useReminder(row: Row, language: Language) {
  const { businessName, phone, upiVpa } = useData((s) => s.settings);
  return reminderText(row, row.party.name, { businessName, phone, upiVpa }, language, localDay());
}

const green = 'inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700';

function LanguageSelect({ value, onChange }: { value: Language; onChange: (l: Language) => void }) {
  return (
    <select aria-label="Language of the message" className={`${inputClass} !w-auto`} value={value} onChange={(e) => onChange(e.target.value as Language)}>
      <option value="hinglish">Hinglish</option>
      <option value="english">English</option>
    </select>
  );
}

/** WhatsApp opens for one customer after another; the person presses send there. */
function Reminders({ queue, notify, onClose }: { queue: Row[]; notify: ModuleProps['notify']; onClose: () => void }) {
  const me = useMe();
  const [at, setAt] = useState(0);
  const [language, setLanguage] = useState<Language>('hinglish');
  const row = queue[Math.min(at, queue.length - 1)]!;
  const text = useReminder(row, language);
  const next = () => (at + 1 < queue.length ? setAt(at + 1) : onClose());
  const sent = () => {
    saveNote({ partyId: row.partyId, by: me.id, kind: 'reminded' }).catch((e: unknown) => notify(`The reminder to ${row.party.name} was not written down: ${e instanceof Error ? e.message : 'no answer'}`, 'error'));
    // After the click has opened WhatsApp for this one
    window.setTimeout(next, 0);
  };
  return (
    <Modal
      title={`Reminder ${at + 1} of ${queue.length}: ${row.party.name}`}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <LanguageSelect value={language} onChange={setLanguage} />
          <Button onClick={next}>Skip</Button>
          <a className={green} target="_blank" rel="noreferrer" href={waLink(row.party.mobile!, text)} onClick={sent}><MessageCircle size={16} /> Open WhatsApp, then next</a>
        </div>
      }
    >
      <pre className="rounded-xl bg-emerald-50 p-3 font-sans text-sm break-words whitespace-pre-line">{text}</pre>
    </Modal>
  );
}

function PersonDialog({ row, notify, onClose }: { row: Row; notify: ModuleProps['notify']; onClose: () => void }) {
  const me = useMe();
  const staff = useData((s) => s.staff);
  const locations = useData((s) => s.locations);
  const names = namesOf({ staff, locations });
  const today = localDay();
  const { busy, run } = useChange(notify);
  const [language, setLanguage] = useState<Language>('hinglish');
  const [note, setNote] = useState('');
  const [on, setOn] = useState('');
  const [amount, setAmount] = useState('');
  const [statement, setStatement] = useState(false);
  const text = useReminder(row, language);
  const { party } = row;
  const save = (n: Omit<CollectionNote, 'id' | 'at' | 'by' | 'partyId'>, done: string) =>
    run(async () => {
      await saveNote({ ...n, partyId: row.partyId, by: me.id });
      setNote('');
      setOn('');
      setAmount('');
      return done;
    });
  const said: Record<CollectionNote['kind'], (n: CollectionNote) => string> = {
    note: (n) => n.note ?? '', reminded: () => 'Reminder opened in WhatsApp', mute: () => 'Do not remind', unmute: () => 'Reminders allowed again',
    promise: (n) => `Promised ${n.amount ? formatINR(n.amount) : 'to pay'} for ${day(n.promisedOn!)}${n.note ? `: ${n.note}` : ''}`,
  };
  if (statement) return <StatementDialog party={party} onClose={() => setStatement(false)} />;
  return (
    <Modal title={party.name} size="lg" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="num mr-auto text-lg font-semibold text-rose-700">Owes {formatINR(row.owed)}{row.overdue ? <span className="block text-xs font-normal text-slate-600">{formatINR(row.overdue)} past its day, {count(row.lateDays, 'day')} late</span> : null}</span>
          {party.mobile ? <a className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700" href={`tel:+91${party.mobile}`}><Phone size={16} /> Call</a> : null}
          <Button onClick={() => setStatement(true)}><FileText size={16} /> Statement</Button>
          <Button disabled={busy} onClick={() => void save({ kind: row.muted ? 'unmute' : 'mute' }, row.muted ? 'Reminders allowed again' : `${party.name} gets no more reminders`)}><BellOff size={16} /> {row.muted ? 'Allow reminders' : 'Do not remind'}</Button>
        </div>
        {party.mobile && !row.muted ? (
          <div className="rounded-xl bg-emerald-50 p-3 text-sm">
            <pre className="font-sans break-words whitespace-pre-line">{text}</pre>
            <div className="mt-2 flex flex-wrap gap-2">
              <LanguageSelect value={language} onChange={setLanguage} />
              <a className={green} target="_blank" rel="noreferrer" href={waLink(party.mobile, text)} onClick={() => void save({ kind: 'reminded' }, 'Reminder written down')}><MessageCircle size={16} /> Remind on WhatsApp</a>
            </div>
          </div>
        ) : null}
        {party.mobile ? null : <p className="text-sm text-slate-600">No mobile number is saved for {party.name}.</p>}

        <Card title="What did they say?">
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-4">
            <Field label="Will pay on"><input type="date" min={today} className={inputClass} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
            <Field label="How much, if said"><RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label="Note" className="col-span-2"><input className={inputClass} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          <div className="mt-2 flex justify-end">
            <Button
              tone="primary" disabled={busy || (!on && !note.trim())}
              onClick={() => {
                const paise = amount.trim() ? parseRupees(amount) : null;
                if (amount.trim() && (!paise || !on)) return notify(on ? 'Check the amount' : 'Choose the day as well', 'error');
                void save({ kind: on ? 'promise' : 'note', ...(on ? { promisedOn: on } : {}), ...(paise ? { amount: paise } : {}), ...(note.trim() ? { note: note.trim() } : {}) }, on ? 'Promise saved' : 'Note saved');
              }}
            >
              {on ? 'Save promise' : 'Save note'}
            </Button>
          </div>
        </Card>
        <Card title="Open bills">
          <ul className="divide-y divide-slate-100 text-sm">
            {row.open.map((o) => (
              <li key={o.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{o.text}<span className="block text-xs text-slate-500">{formatDate(o.at)}, to pay by {day(o.dueOn)}</span></span><span className={`num text-right font-semibold ${o.dueOn < today ? 'text-rose-700' : ''}`}>{formatINR(o.left)}{o.left < o.amount ? <span className="block text-xs font-normal text-slate-500">of {formatINR(o.amount)}</span> : null}</span></li>
            ))}
          </ul>
          {row.lastPaid ? <p className="mt-1 text-xs text-slate-600">Last paid {formatINR(row.lastPaid.amount)} on {formatDate(row.lastPaid.at)}. To take money, open Parties and udhaar.</p> : <p className="mt-1 text-xs text-slate-600">Nothing was paid back yet.</p>}
        </Card>
        {row.notes.length > 0 ? (
          <Card title="So far">
            <ul className="space-y-1 text-sm">{row.notes.map((n) => <li key={n.id}><span className="text-xs text-slate-500">{formatDateTime(n.at)}, {names.staff(n.by)}:</span> {said[n.kind](n)}</li>)}</ul>
          </Card>
        ) : null}
      </div>
    </Modal>
  );
}
