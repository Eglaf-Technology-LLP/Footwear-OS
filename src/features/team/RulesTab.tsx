import { useState } from 'react';
import { Card, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { parseRupees } from '../../data/purchase';
import { rulesInWords, type TeamRules } from '../../data/team';
import { saveRules, useTeam } from '../../data/teamStore';
import { saveRulesLive } from '../../live/actions/team';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

export function RulesTab({ notify }: { notify: Notify }) {
  const me = useMe();
  const rules = useTeam((s) => s.rules);
  const [f, setF] = useState(() => ({
    shiftStart: rules.shiftStart, grace: String(rules.graceMinutes), half: String(rules.halfDayHours), off: String(rules.paidDaysOff), lates: String(rules.latesPerHalfDay),
    percent: String(rules.incentiveBps / 100), perPair: String(rules.perPair / 100), oldDays: String(rules.oldLotDays), oldPair: String(rules.oldLotPerPair / 100), all: rules.allChannels,
  }));
  const { busy, run } = useChange(notify);
  const typed = (): TeamRules => {
    const whole = (t: string) => (/^\d{1,4}$/.test(t.trim()) ? Number(t) : NaN);
    return {
      shiftStart: f.shiftStart, graceMinutes: whole(f.grace), halfDayHours: whole(f.half), paidDaysOff: whole(f.off), latesPerHalfDay: whole(f.lates),
      // 1.5 percent is 150 hundredths, the same step as rupees to paise.
      incentiveBps: parseRupees(f.percent) ?? NaN, perPair: parseRupees(f.perPair) ?? NaN, oldLotDays: whole(f.oldDays), oldLotPerPair: parseRupees(f.oldPair) ?? NaN, allChannels: f.all,
    };
  };
  const save = () => {
    if (LIVE) void run(async () => (await saveRulesLive(typed()), 'Rules saved'));
    else attempt(notify, () => (saveRules(typed(), me.id), 'Rules saved'));
  };
  const number = (label: string, key: 'grace' | 'half' | 'off' | 'lates' | 'percent' | 'oldDays', hint?: string) => (
    <Field label={label} {...(hint ? { hint } : {})}><input className={`num ${inputClass}`} inputMode="decimal" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} /></Field>
  );
  return (
    <div className="space-y-4">
      <Card title="Attendance and salary">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Shift starts at"><input type="time" className={inputClass} value={f.shiftStart} onChange={(e) => setF({ ...f, shiftStart: e.target.value })} /></Field>
          {number('Late after (minutes)', 'grace')}
          {number('Half day if less than (hours)', 'half', '0 = never')}
          {number('Paid days off in a month', 'off', 'Weekly off and leave together')}
          {number('Late marks that cut half a day', 'lates', '0 = late marks do not cut pay')}
        </div>
      </Card>
      <Card title="Incentive">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {number('Percent of own sales', 'percent')}
          <Field label="For every pair"><RupeeInput value={f.perPair} onChange={(e) => setF({ ...f, perPair: e.target.value })} /></Field>
          {number('Old lot is older than (days)', 'oldDays')}
          <Field label="Extra for a pair of an old lot"><RupeeInput value={f.oldPair} onChange={(e) => setF({ ...f, oldPair: e.target.value })} /></Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.all} onChange={(e) => setF({ ...f, all: e.target.checked })} /> Online and wholesale bills count too</label>
      </Card>
      <Button tone="primary" disabled={busy} onClick={save}>Save rules</Button>
      <Card title="Staff read this"><ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{rulesInWords(rules).map((r) => <li key={r}>{r}</li>)}</ul></Card>
      <p className="text-xs text-slate-500">New rules also change months that are not paid yet. Paid months stay as they were.</p>
    </div>
  );
}
