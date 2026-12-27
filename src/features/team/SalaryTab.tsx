import { useState } from 'react';
import { Card, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { parseRupees } from '../../data/purchase';
import { useData } from '../../data/store';
import { monthName, rulesInWords, type PayFrom } from '../../data/team';
import { recordAdvance, runSalary, saveTerms, useTeam, type PaySheet } from '../../data/teamStore';
import type { Staff } from '../../data/types';
import { formatINR } from '../../domain/money';
import { recordAdvanceLive, runSalaryLive, saveTermsLive } from '../../live/actions/team';
import { useDrawer } from '../../live/useDrawer';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { Payslips } from './Payslips';

function PayFromSelect({ value, onChange }: { value: PayFrom; onChange: (v: PayFrom) => void }) {
  return (
    <Field label="Money">
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value as PayFrom)}>
        <option value="drawer">Cash from the counter drawer</option>
        <option value="outside">Cash, not from the drawer</option>
        <option value="upi">UPI or bank</option>
      </select>
    </Field>
  );
}

const amountOf = (text: string, what: string): number => {
  if (!text.trim()) return 0;
  const n = parseRupees(text);
  if (n === null) throw new Error(`Check the ${what}`);
  return n;
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-slate-600">{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

/** sheetOf: the figures of one person this month. Missing while the server has not answered. */
export function SalaryTab({ month, sheetOf, reload, notify }: { month: string; sheetOf: (staffId: string) => PaySheet | undefined; reload: () => void; notify: Notify }) {
  const me = useMe();
  const owner = me.role === 'owner';
  const rules = useTeam().rules;
  const people = useData().staff.filter((s) => s.role !== 'owner'); // whole stores: the sheets read bills and books
  const [paying, setPaying] = useState<Staff | null>(null);
  const [setting, setSetting] = useState<Staff | null>(null);
  const payingSheet = paying && sheetOf(paying.id);
  const settingSheet = setting && sheetOf(setting.id);

  return (
    <div className="space-y-4">
      <Advance people={people.filter((s) => !s.inactive && (owner || s.id !== me.id))} notify={notify} />
      {owner ? (
        <>
          <Card title="How salary is counted"><ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{rulesInWords(rules).map((r) => <li key={r}>{r}</li>)}</ul></Card>
          <div className="grid gap-3 md:grid-cols-2">
            {people.map((s) => {
              const p = sheetOf(s.id);
              if (!p || (s.inactive && !p.terms)) return null;
              return (
                <Card key={s.id} title={`${s.name}${s.inactive ? ' (left)' : ''}, ${monthName(month)}`}>
                  {p.run ? (
                    <div className="space-y-1 text-sm">
                      <Row label="Earned" value={formatINR(p.run.earned)} />
                      <Row label="Advance taken back" value={formatINR(p.run.advanceCut)} />
                      <p className="pt-1 font-medium text-emerald-700">Paid {formatINR(p.run.net)} ({p.run.no})</p>
                    </div>
                  ) : (
                    <div className="space-y-1 text-sm">
                      {p.terms ? (
                        <>
                          <Row label="Monthly salary" value={formatINR(p.terms.monthly)} />
                          <Row label={p.attendance.present + p.attendance.half === 0 ? 'No day present' : `Cut for ${p.halfDaysCut / 2} day(s)`} value={`-${formatINR(p.cut)}`} />
                        </>
                      ) : <p className="text-slate-500">Salary not set</p>}
                      <Row label={`Incentive on ${formatINR(p.own.sales, true)}`} value={formatINR(p.incentive)} />
                      <div className="flex justify-between border-t border-slate-100 pt-1 font-semibold"><span>Earned so far</span><span className="num">{formatINR(p.earned)}</span></div>
                      <Row label="Advance not yet returned" value={formatINR(p.advance)} />
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {p.run ? null : <Button tone="primary" disabled={!p.terms} onClick={() => setPaying(s)}>Pay {s.name}</Button>}
                    <Button tone="ghost" aria-label={`Salary of ${s.name}`} onClick={() => setSetting(s)}>{p.terms ? 'Change salary' : 'Set salary'}</Button>
                  </div>
                </Card>
              );
            })}
          </div>
          <Payslips notify={notify} />
        </>
      ) : null}
      {paying && payingSheet ? <PayDialog staff={paying} month={month} now={payingSheet} reload={reload} notify={notify} onClose={() => setPaying(null)} /> : null}
      {setting && settingSheet ? <TermsDialog staff={setting} month={month} terms={settingSheet.terms} notify={notify} onClose={() => setSetting(null)} /> : null}
    </div>
  );
}

function Advance({ people, notify }: { people: readonly Staff[]; notify: Notify }) {
  const me = useMe();
  const [staffId, setStaffId] = useState('');
  const [amount, setAmount] = useState('');
  const [direction, setDirection] = useState<'out' | 'in'>('out');
  const [from, setFrom] = useState<PayFrom>('drawer');
  const { busy, run } = useChange(notify);
  const drawer = useDrawer(direction === 'out' ? 'From the drawer of' : 'Into the drawer of', from === 'drawer');
  const typed = () => {
    if (!staffId) throw new Error('Choose the person');
    return { staffId, amount: amountOf(amount, 'amount'), direction, from };
  };
  const save = () => {
    if (LIVE) {
      void run(async () => {
        await recordAdvanceLive(typed(), drawer.deviceId);
        setAmount('');
        return 'Advance saved';
      });
    } else {
      attempt(notify, () => {
        const no = recordAdvance(typed(), me.id);
        setAmount('');
        return `Saved as ${no}`;
      });
    }
  };
  return (
    <Card title="Advance">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Who">
          <select className={inputClass} value={staffId} onChange={(e) => setStaffId(e.target.value)}>
            <option value="">Choose…</option>
            {people.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="What">
          <select className={inputClass} value={direction} onChange={(e) => setDirection(e.target.value as 'out' | 'in')}>
            <option value="out">Give an advance</option>
            <option value="in">Advance given back</option>
          </select>
        </Field>
        <Field label="Advance amount"><RupeeInput value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <PayFromSelect value={from} onChange={setFrom} />
        {drawer.choice}
        <Button tone="primary" disabled={busy} onClick={save}>
          Save advance
        </Button>
      </div>
      <p className="mt-2 text-xs text-slate-500">The drawer list shows only a number, not the name. Advances are taken back when the salary is paid.</p>
    </Card>
  );
}

function PayDialog({ staff, month, now, reload, notify, onClose }: { staff: Staff; month: string; now: PaySheet; reload: () => void; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const [first] = useState(now);
  // Live, a sale or an advance at the counter can change the figures while this is open.
  const sheet = LIVE ? now : first;
  const [bonus, setBonus] = useState('');
  const [bonusNote, setBonusNote] = useState('');
  const canTake = Math.max(0, Math.min(sheet.advance, sheet.earned));
  const [advance, setAdvance] = useState(canTake > 0 ? String(canTake / 100) : '');
  const [from, setFrom] = useState<PayFrom>('drawer');
  const { busy, run } = useChange(notify);
  const net = sheet.earned + (parseRupees(bonus) ?? 0) - (parseRupees(advance) ?? 0);
  const drawer = useDrawer('From the drawer of', from === 'drawer' && net > 0);
  const typed = () => ({ staffId: staff.id, month, bonus: amountOf(bonus, 'bonus'), bonusNote, advanceCut: amountOf(advance, 'advance'), from });
  const pay = async () => {
    const ok = LIVE
      ? await run(async () => {
          const input = typed();
          await runSalaryLive(input, sheet.earned + input.bonus - input.advanceCut, drawer.deviceId);
          return 'Salary paid. The payslip is below.';
        })
      : attempt(notify, () => `Salary paid, payslip ${runSalary(typed(), me.id).no}`);
    if (ok) onClose();
    else if (LIVE) reload();
  };
  return (
    <Modal
      title={`Salary of ${staff.name}, ${monthName(month)}`}
      size="sm"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm">To pay <b className="num">{formatINR(net)}</b></span>
          <Button tone="success" disabled={busy || Boolean(sheet.run)} onClick={() => void pay()}>Pay salary</Button>
        </div>
      }
    >
      <div className="space-y-3">
        {sheet.run ? <p role="alert" className="text-sm text-rose-700">This salary is already paid ({sheet.run.no}).</p> : null}
        <p className="text-sm">Earned {formatINR(sheet.earned)}: salary {formatINR(sheet.terms?.monthly ?? 0)}, cut {formatINR(sheet.cut)}, incentive {formatINR(sheet.incentive)}</p>
        <Field label="Bonus (optional)"><RupeeInput value={bonus} onChange={(e) => setBonus(e.target.value)} /></Field>
        {bonus.trim() ? <Field label="Bonus for"><input className={inputClass} value={bonusNote} onChange={(e) => setBonusNote(e.target.value)} placeholder="Diwali" /></Field> : null}
        <Field label="Take back from advance" hint={`Advance now ${formatINR(sheet.advance)}`}><RupeeInput value={advance} onChange={(e) => setAdvance(e.target.value)} /></Field>
        <PayFromSelect value={from} onChange={setFrom} />
        {drawer.choice}
      </div>
    </Modal>
  );
}

function TermsDialog({ staff, month, terms: old, notify, onClose }: { staff: Staff; month: string; terms: PaySheet['terms']; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const [monthly, setMonthly] = useState(old ? String(old.monthly / 100) : '');
  const [fromMonth, setFromMonth] = useState(month);
  const [joinedOn, setJoinedOn] = useState(old?.joinedOn ?? '');
  const { busy, run } = useChange(notify);
  const save = async () => {
    const typed = () => ({ staffId: staff.id, monthly: amountOf(monthly, 'salary'), fromMonth, joinedOn });
    const ok = LIVE ? await run(async () => (await saveTermsLive(typed()), 'Salary set')) : attempt(notify, () => (saveTerms(typed(), me.id), 'Salary set'));
    if (ok) onClose();
  };
  return (
    <Modal
      title={`Salary of ${staff.name}`}
      size="sm"
      onClose={onClose}
      footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void save()}>Save salary</Button></div>}
    >
      <div className="space-y-3">
        <Field label="Monthly salary"><RupeeInput value={monthly} onChange={(e) => setMonthly(e.target.value)} /></Field>
        <Field label="From month"><input type="month" className={inputClass} value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} /></Field>
        <Field label="Joined on (optional)" hint="Days before joining are not paid"><input type="date" className={inputClass} value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
