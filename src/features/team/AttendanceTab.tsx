import { useState } from 'react';
import { Card, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { dayRecord, daysOfMonth, monthName, sumAttendance, termsFor, type DayRecord, type DayStatus } from '../../data/team';
import { correctDay, markRestPresent, useTeam } from '../../data/teamStore';
import type { Staff } from '../../data/types';
import { formatDate, formatTime } from '../../lib/util';
import { correctDayLive, markRestPresentLive, type PersonMonth } from '../../live/actions/team';
import { Field, inputClass } from '../stockin/Field';

const LOOK: Record<DayRecord['status'], { letter: string; cls: string; word: string }> = {
  present: { letter: 'P', cls: 'bg-emerald-100 text-emerald-900', word: 'present' },
  half: { letter: '½', cls: 'bg-amber-100 text-amber-900', word: 'half day' },
  absent: { letter: 'A', cls: 'bg-rose-100 text-rose-900', word: 'absent' },
  none: { letter: '·', cls: 'bg-slate-100 text-slate-500', word: 'not marked' },
};

/** people: the month as the server counted it, on the live shop. */
export function AttendanceTab({ month, people, notify }: { month: string; people: ReadonlyMap<string, PersonMonth> | null; notify: Notify }) {
  const me = useMe();
  const team = useTeam();
  const staff = useData((s) => s.staff).filter((s) => !s.inactive && s.role !== 'owner');
  const today = localDay();
  const [edit, setEdit] = useState<{ staff: Staff; rec: DayRecord } | null>(null);
  const [fill, setFill] = useState<Staff | null>(null);
  const [status, setStatus] = useState<DayStatus>('present');
  const [late, setLate] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, run } = useChange(notify);

  const saveDay = async (staffId: string, day: string) => {
    const input = { staffId, day, status, late, reason };
    const ok = LIVE ? await run(async () => (await correctDayLive(input), 'Attendance corrected')) : attempt(notify, () => (correctDay(input, me.id), 'Attendance corrected'));
    if (ok) setEdit(null);
  };
  const saveRest = async (staffId: string) => {
    const text = (n: number) => `${n} days set to present`;
    const ok = LIVE ? await run(async () => text(await markRestPresentLive(staffId, month, reason))) : attempt(notify, () => text(markRestPresent(staffId, month, reason, me.id)));
    if (ok) setFill(null);
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">P present, ½ half day, A absent, · not marked (counts as a day off). A red dot is a late mark. Press a day to correct it.</p>
      {staff.length === 0 ? <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500 ring-1 ring-slate-200">Add your staff in Settings first</p> : null}
      {staff.map((s) => {
        const p = people?.get(s.id);
        if (LIVE && !p) return null;
        const days = daysOfMonth(month).map((d) => dayRecord(s.id, d, p?.punches ?? team.punches, p?.corrections ?? team.corrections, team.rules));
        const sum = p?.attendance ?? sumAttendance(month, days, today, termsFor(team.terms, s.id, month)?.joinedOn);
        const now = days.find((d) => d.day === today);
        const locked = me.role === 'manager' && s.id === me.id;
        return (
          <Card key={s.id} title={s.name}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
              <span>
                {sum.present} present, {sum.half} half, {sum.away} off, {sum.late} late
                {now?.in ? ` · today in ${formatTime(now.in)}${now.out ? `, out ${formatTime(now.out)}` : ''}` : ''}
              </span>
              {!locked ? <Button tone="ghost" onClick={() => { setFill(s); setReason(''); }}>Mark the rest present</Button> : null}
            </div>
            <div className="flex flex-wrap gap-1">
              {days.map((d) => (
                <button
                  key={d.day}
                  type="button"
                  disabled={d.day > today || locked}
                  aria-label={`${s.name} ${d.day}: ${LOOK[d.status].word}${d.late ? ', late' : ''}`}
                  title={d.correction ? `Corrected: ${d.correction.reason}` : ''}
                  onClick={() => { setEdit({ staff: s, rec: d }); setStatus(d.status === 'none' ? 'present' : d.status); setLate(d.late); setReason(''); }}
                  className={`relative w-9 rounded-lg py-1 text-center text-xs disabled:opacity-50 ${LOOK[d.status].cls} ${d.correction ? 'ring-1 ring-slate-400' : ''}`}
                >
                  <span className="num block text-[10px] opacity-70">{Number(d.day.slice(8))}</span>
                  <span className="font-semibold">{LOOK[d.status].letter}</span>
                  {d.late ? <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-rose-600" /> : null}
                </button>
              ))}
            </div>
          </Card>
        );
      })}
      {edit ? (
        <Modal
          title={`${edit.staff.name}, ${formatDate(`${edit.rec.day}T12:00:00`)}`}
          size="sm"
          onClose={() => setEdit(null)}
          footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void saveDay(edit.staff.id, edit.rec.day)}>Save correction</Button></div>}
        >
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              {edit.rec.in ? `In ${formatTime(edit.rec.in)}, ${edit.rec.out ? `out ${formatTime(edit.rec.out)}` : 'no check out'}` : 'No check in'}
              {edit.rec.correction ? `. Corrected before: ${edit.rec.correction.reason}` : ''}
            </p>
            <Field label="The day was">
              <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as DayStatus)}>
                <option value="present">Present</option>
                <option value="half">Half day</option>
                <option value="absent">Absent or leave</option>
              </select>
            </Field>
            {status !== 'absent' ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} /> Late mark</label> : null}
            <Field label="Reason"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Forgot to check in" /></Field>
          </div>
        </Modal>
      ) : null}
      {fill ? (
        <Modal
          title={`${fill.name}, ${monthName(month)}`}
          size="sm"
          onClose={() => setFill(null)}
          footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void saveRest(fill.id)}>Set to present</Button></div>}
        >
          <p className="mb-3 text-sm text-slate-700">Every day with no mark, up to today, becomes present. Correct the days off after that.</p>
          <Field label="Reason"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Register was on paper" /></Field>
        </Modal>
      ) : null}
    </div>
  );
}
