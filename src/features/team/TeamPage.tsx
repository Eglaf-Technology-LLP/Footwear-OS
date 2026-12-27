import { useState } from 'react';
import { LogIn, LogOut, Users } from 'lucide-react';
import { Card, Page, Tabs, attempt, useChange, useMe, useSenior, type ModuleProps } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { localDay, parseRupees } from '../../data/purchase';
import { useData } from '../../data/store';
import { canSeePay, canSeeWork, dayRecord, incentiveOf, monthName, rulesInWords, salesByMonth } from '../../data/team';
import { paySheet, punch, saveTarget, useTeam, type PaySheet } from '../../data/teamStore';
import { formatINR } from '../../domain/money';
import { formatTime } from '../../lib/util';
import { punchLive, saveTargetLive, useTeamMonth, type PersonMonth } from '../../live/actions/team';
import { isCounter, useLive } from '../../live/engine';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { AttendanceTab } from './AttendanceTab';
import { Payslips } from './Payslips';
import { RulesTab } from './RulesTab';
import { SalaryTab } from './SalaryTab';

type Tab = 'me' | 'attendance' | 'targets' | 'salary' | 'rules';

export function TeamPage({ notify }: ModuleProps) {
  const me = useMe();
  const team = useTeam();
  const senior = useSenior();
  // Pay is never sent to a counter, not even with the owner's PIN: everyone can read that screen.
  const counter = useLive((s) => LIVE && isCounter(s));
  const [tab, setTab] = useState<Tab>(me.role === 'owner' ? 'attendance' : 'me');
  const { busy, run } = useChange(notify);
  const today = localDay();
  const [month, setMonth] = useState(today.slice(0, 7));

  const { people, error, reload } = useTeamMonth(month, LIVE);
  useData(); // the figures below read the books: draw again when they change
  const sheetOf = (staffId: string) => (LIVE ? people?.get(staffId)?.sheet : canSeePay(me, staffId) ? paySheet(me.id, staffId, month) : undefined);
  const ready = !LIVE || people !== null;
  const press = (kind: 'in' | 'out') => {
    const text = (at: string) => (kind === 'in' ? `${me.name} checked in at ${formatTime(at)}` : `${me.name} checked out`);
    if (LIVE) void run(async () => text(await punchLive(kind, me.id)));
    else attempt(notify, () => text(punch(kind, me.id).at));
  };

  const tabs: { id: Tab; label: string }[] = [
    ...(me.role !== 'owner' ? [{ id: 'me' as const, label: 'My page' }] : []),
    ...(senior ? [{ id: 'attendance' as const, label: 'Attendance' }, { id: 'targets' as const, label: LIVE && me.role === 'manager' ? 'Sales' : 'Targets' }] : []),
    ...(senior && me.role === 'owner' ? [{ id: 'salary' as const, label: 'Salary and advance' }, { id: 'rules' as const, label: 'Rules' }] : []),
    ...(senior && me.role === 'manager' ? [{ id: 'salary' as const, label: 'Give advance' }] : []),
  ];
  const last = team.punches.filter((p) => p.staffId === me.id && p.kind === 'in').at(-1);
  const stillIn = last && !team.punches.some((p) => p.staffId === me.id && p.kind === 'out' && p.day === last.day) && Date.now() - Date.parse(last.at) < 18 * 3_600_000;
  const doneToday = Boolean(dayRecord(me.id, today, team.punches, team.corrections, team.rules).in);

  return (
    <Page
      icon={Users}
      title="Staff"
      hint={`${me.name} is at the device`}
      actions={
        me.role === 'owner' ? null : stillIn ? (
          <Button tone="warning" disabled={busy} onClick={() => press('out')}><LogOut size={16} /> Check out</Button>
        ) : (
          <Button tone="success" disabled={doneToday || busy} onClick={() => press('in')}><LogIn size={16} /> {doneToday ? 'Done for today' : 'Check in'}</Button>
        )
      }
    >
      {tabs.length > 1 ? <Tabs value={tab} onChange={setTab} options={tabs} /> : null}
      {counter && me.role === 'owner' ? <Card><p className="text-sm text-slate-700">Attendance of everyone, targets and salary open on your own login, not on a counter.</p></Card> : null}
      {tab !== 'rules' && !(counter && me.role === 'owner') ? (
        <Field label="Month" className="max-w-48"><input type="month" className={inputClass} value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
      ) : null}
      {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
      {ready || error || tab === 'rules' ? null : <p role="status" className="text-sm text-slate-600">Loading…</p>}
      {tab === 'me' && me.role !== 'owner' && ready ? <MyPage month={month} sheet={sheetOf(me.id)} mine={people?.get(me.id)} notify={notify} /> : null}
      {tab === 'attendance' && senior && ready ? <AttendanceTab month={month} people={people} notify={notify} /> : null}
      {tab === 'targets' && senior && ready ? <Targets month={month} people={people} notify={notify} /> : null}
      {tab === 'salary' && senior && ready ? <SalaryTab month={month} sheetOf={sheetOf} reload={reload} notify={notify} /> : null}
      {tab === 'rules' && senior && me.role === 'owner' ? <RulesTab {...(LIVE ? { key: JSON.stringify(team.rules) } : {})} notify={notify} /> : null}
    </Page>
  );
}

function Bar({ sales, target }: { sales: number; target: number }) {
  if (!target) return <p className="text-xs text-slate-500">No target set</p>;
  const pct = Math.max(0, Math.floor((sales * 100) / target));
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
      <p className="num mt-1 text-xs text-slate-600">{pct}% of {formatINR(target, true)}{sales < target ? `, ${formatINR(target - sales, true)} to go` : ', target reached'}</p>
    </div>
  );
}

function MyPage({ month, sheet, mine, notify }: { month: string; sheet: PaySheet | undefined; mine: PersonMonth | undefined; notify: ModuleProps['notify'] }) {
  const me = useMe();
  const team = useTeam();
  const rules = <Card title="How it is counted"><ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{rulesInWords(team.rules).map((r) => <li key={r}>{r}</li>)}</ul></Card>;
  // On a counter: attendance only.
  const a = sheet?.attendance ?? mine?.attendance;
  if (!a) return null;
  if (!sheet) {
    return (
      <div className="space-y-4">
        <Stat label={`Days present, ${monthName(month)}`} value={String(a.present)} hint={`${a.half} half, ${a.away} off, ${a.late} late`} />
        <p className="text-sm text-slate-600">Sales, incentive and salary are not shown on a counter. Ask the owner for them.</p>
        {rules}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Card title={`My sales, ${monthName(month)}`}>
        <p className="num mb-2 text-2xl font-semibold">{formatINR(sheet.own.sales, true)} <span className="text-sm font-normal text-slate-500">{sheet.own.pairs} pairs</span></p>
        <Bar sales={sheet.own.sales} target={LIVE ? (mine?.target ?? 0) : (team.targets[`${me.id}|${month}`] ?? 0)} />
      </Card>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Days present" value={String(a.present)} hint={`${a.half} half, ${a.away} off, ${a.late} late`} />
        <Stat label="Incentive so far" value={formatINR(sheet.incentive, true)} />
        <Stat label="Advance to return" value={formatINR(sheet.advance, true)} />
        <Stat
          label={sheet.run ? 'Salary paid' : 'Salary so far'}
          value={sheet.run ? formatINR(sheet.run.net, true) : sheet.terms ? formatINR(sheet.earned, true) : 'Not set'}
          {...(!sheet.run && sheet.cut ? { hint: `after a cut of ${formatINR(sheet.cut, true)}` } : {})}
        />
      </div>
      {rules}
      <Payslips staffId={me.id} notify={notify} />
    </div>
  );
}

function Targets({ month, people: live, notify }: { month: string; people: ReadonlyMap<string, PersonMonth> | null; notify: ModuleProps['notify'] }) {
  const me = useMe();
  const team = useTeam();
  const data = useData();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const { busy, run } = useChange(notify);
  const sales = salesByMonth(data, team.runs, team.rules);
  const people = data.staff.filter((s) => !s.inactive && s.role !== 'owner' && canSeeWork(me, s.id));
  const save = (staffId: string, text: string) => {
    const typedAmount = () => {
      const amount = parseRupees(text);
      if (amount === null) throw new Error('Enter the target');
      return amount;
    };
    const done = () => {
      setTyped((t) => ({ ...t, [`${staffId}|${month}`]: '' }));
      return 'Target saved';
    };
    if (LIVE) {
      void run(async () => {
        await saveTargetLive(staffId, month, typedAmount());
        return done();
      });
    } else {
      attempt(notify, () => {
        saveTarget(staffId, month, typedAmount(), me.id);
        return done();
      });
    }
  };
  if (people.length === 0) return <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500 ring-1 ring-slate-200">Add your staff in Settings first</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {people.map((s) => {
        const key = `${s.id}|${month}`;
        const person = live?.get(s.id);
        const own = (LIVE ? person?.own : sales.get(key)) ?? { sales: 0, pairs: 0, oldPairs: 0 };
        const text = typed[key] ?? '';
        return (
          <Card key={s.id} title={s.name}>
            <p className="num mb-2 text-lg font-semibold">{formatINR(own.sales, true)} <span className="text-sm font-normal text-slate-500">{own.pairs} pairs</span></p>
            {LIVE && person?.target === undefined ? null : <Bar sales={own.sales} target={(LIVE ? person?.target : team.targets[key]) ?? 0} />}
            {me.role === 'owner' ? (
              <>
                <p className="num mt-2 text-xs text-slate-600">Incentive {formatINR(incentiveOf(own, team.rules))}</p>
                <div className="mt-2 flex items-end gap-2">
                  <Field label={`Target of ${s.name}`} className="flex-1"><RupeeInput value={text} onChange={(e) => setTyped({ ...typed, [key]: e.target.value })} /></Field>
                  <Button
                    aria-label={`Set target of ${s.name}`}
                    disabled={busy}
                    onClick={() => save(s.id, text)}
                  >
                    Set
                  </Button>
                </div>
              </>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}
