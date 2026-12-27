import { useCallback, useEffect, useState } from 'react';
import type { AttendanceSum, Correction, DayStatus, OwnSales, PayFrom, PayTerms, Punch, TeamRules } from '../../data/team';
import { useTeam, type PaySheet, type SalaryInput } from '../../data/teamStore';
import { theEngine } from '../account';
import { ServerError } from '../api';
import { useLive } from '../engine';
import { toPunch, toRun, type SnapPunch, type SnapRun } from '../modules/team';

/* Attendance and pay that the server saves. The screens call these inside useChange(). */

/** One person's month as the server counts it. What this login may not see is missing. */
export interface PersonMonth {
  attendance: AttendanceSum;
  punches: Punch[];
  corrections: Correction[];
  own?: OwnSales;
  /** Only for the owner and the person. null: no target set. */
  target?: number | null;
  sheet?: PaySheet;
}
interface MonthRow {
  staff_id: string; attendance: AttendanceSum; punches: SnapPunch[];
  corrections: { id: string; staff_id: string; day: string; status: DayStatus; late: boolean; reason: string; by: string; at: string }[];
  sales?: number; pairs?: number; old_pairs?: number; target?: number | null;
  terms?: { id: string; monthly: number; from_month: string; joined_on: string | null; by: string; at: string } | null;
  pay?: { half_days_cut: number; cut: number; incentive: number; earned: number; advance: number };
  run?: SnapRun | null;
}

function toMonth(r: MonthRow): PersonMonth {
  const own = r.sales === undefined ? undefined : { sales: r.sales, pairs: r.pairs ?? 0, oldPairs: r.old_pairs ?? 0 };
  const terms: PayTerms | undefined = r.terms
    ? { id: r.terms.id, staffId: r.staff_id, monthly: r.terms.monthly, fromMonth: r.terms.from_month, by: r.terms.by, at: r.terms.at, ...(r.terms.joined_on ? { joinedOn: r.terms.joined_on } : {}) }
    : undefined;
  return {
    attendance: r.attendance, punches: r.punches.map(toPunch),
    corrections: r.corrections.map((c) => ({ id: c.id, staffId: c.staff_id, day: c.day, status: c.status, late: c.late, reason: c.reason, by: c.by, at: new Date(c.at).toISOString() })),
    ...(own ? { own } : {}), ...(r.target !== undefined ? { target: r.target } : {}),
    ...(r.pay && own ? {
      sheet: {
        terms, attendance: r.attendance, own, halfDaysCut: r.pay.half_days_cut, cut: r.pay.cut, incentive: r.pay.incentive, earned: r.pay.earned, advance: r.pay.advance,
        run: r.run ? toRun(r.run) : undefined,
      },
    } : {}),
  };
}

export async function teamMonth(month: string): Promise<Map<string, PersonMonth>> {
  const rows = await theEngine().query<MonthRow[]>('team_month', { p_month: `${month}-01` });
  return new Map(rows.map((r) => [r.staff_id, toMonth(r)]));
}

/** Asked again after every change of the shop. While a newer answer is on its way the last one stays. */
export function useTeamMonth(month: string, on: boolean): { people: Map<string, PersonMonth> | null; error: string; reload: () => void } {
  const stamp = useLive((s) => s.snapshot?.stamp);
  const [turn, setTurn] = useState(0);
  const [got, setGot] = useState<{ month: string; people: Map<string, PersonMonth> } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!on) return;
    let gone = false;
    teamMonth(month).then(
      (people) => {
        if (gone) return;
        setGot({ month, people });
        setError('');
      },
      (e: unknown) => {
        if (!gone) setError(e instanceof ServerError && !e.refused ? 'No internet. Attendance and pay are counted on the server.' : e instanceof Error ? e.message : 'Not loaded');
      },
    );
    return () => void (gone = true);
  }, [month, on, stamp, turn]);
  const reload = useCallback(() => setTurn((n) => n + 1), []);
  return { people: got?.month === month ? got.people : null, error, reload };
}

export async function punchLive(kind: 'in' | 'out', staffId: string): Promise<string> {
  const day = new Date().toDateString(); // so a try of yesterday is not taken for today's
  const { answer } = await theEngine().post<string>('punch', { kind, staffId, day }, (api, id) => api.call('punch', { p_id: id, p_kind: kind, p_staff: staffId }));
  return new Date(answer).toISOString();
}

const needReason = (reason: string) => {
  if (reason.trim().length < 3) throw new Error('Give a reason');
};

export async function correctDayLive(input: { staffId: string; day: string; status: DayStatus; late: boolean; reason: string }): Promise<void> {
  needReason(input.reason);
  await theEngine().post('attendance', input, (api, id) =>
    api.call('correct_attendance', { p: { id, staff_id: input.staffId, day: input.day, status: input.status, late: input.late, reason: input.reason } }));
}

export async function markRestPresentLive(staffId: string, month: string, reason: string): Promise<number> {
  needReason(reason);
  const { answer } = await theEngine().post<number>('attendance month', { staffId, month, reason }, (api, id) =>
    api.call('mark_rest_present', { p: { id, staff_id: staffId, month: `${month}-01`, reason } }));
  return answer;
}

export async function saveRulesLive(rules: TeamRules): Promise<void> {
  await theEngine().post('team rules', rules, (api) => api.call('save_team_rules', { p: rules }));
}

export async function saveTargetLive(staffId: string, month: string, amount: number): Promise<void> {
  await theEngine().post('target', { staffId, month, amount }, (api) => api.call('set_staff_target', { p_staff: staffId, p_month: `${month}-01`, p_amount: amount }));
}

export async function saveTermsLive(input: { staffId: string; monthly: number; fromMonth: string; joinedOn: string }): Promise<void> {
  if (!(input.monthly > 0)) throw new Error('Enter the monthly salary');
  if (!/^\d{4}-\d{2}$/.test(input.fromMonth)) throw new Error('Choose the month it starts');
  await theEngine().post('salary terms', input, (api, id, s) =>
    api.insert('staff_pay_terms', {
      id, business_id: s.business.id, staff_id: input.staffId, monthly: input.monthly, from_month: `${input.fromMonth}-01`, joined_on: input.joinedOn || null,
    }).catch((e: unknown) => {
      // The answer of the first try was lost, but it was saved.
      if (!(e instanceof ServerError && e.code === '23505' && e.message.includes('staff_pay_terms_pkey'))) throw e;
    }));
}

/** deviceId: the counter whose drawer the cash goes through. */
function payOf(from: PayFrom, deviceId: string): Record<string, unknown> {
  const shift = theEngine().openShift(deviceId);
  if (from === 'drawer' && !shift) throw new Error('No counter has an open shift. Choose "Cash, not from the drawer" if it did not go through one.');
  return { how: { drawer: 'cash', outside: 'home', upi: 'upi' }[from], ...(from === 'drawer' ? { shift_id: shift } : {}) };
}

export async function recordAdvanceLive(input: { staffId: string; amount: number; direction: 'out' | 'in'; from: PayFrom }, deviceId: string): Promise<void> {
  if (!(input.amount > 0)) throw new Error('Enter an amount');
  await theEngine().post('money advance', { ...input, deviceId }, (api, id, s) =>
    api.call('save_money', {
      p: { id, business_id: s.business.id, kind: input.direction === 'out' ? 'staff_advance' : 'staff_advance_back', person_id: input.staffId, amount: input.amount, pay: payOf(input.from, deviceId) },
    }));
}

/** expected: the net the owner sees; the server refuses when its own figure is another. */
export async function runSalaryLive(input: SalaryInput, expected: number, deviceId: string): Promise<string> {
  const { answer } = await theEngine().post<string>('salary', { ...input, expected, deviceId }, (api, id, s) =>
    api.call('run_salary', {
      p: {
        id, business_id: s.business.id, staff_id: input.staffId, month: `${input.month}-01`, bonus: input.bonus, bonus_note: input.bonusNote, advance_cut: input.advanceCut, expected,
        pay: expected > 0 ? payOf(input.from, deviceId) : { how: 'home' },
      },
    }));
  return answer;
}

export async function reverseSalaryLive(runId: string, reason: string, deviceId: string): Promise<void> {
  needReason(reason);
  await theEngine().post('undo salary', { runId }, async (api) => {
    const run = useTeam.getState().runs.find((r) => r.id === runId);
    if (run?.reversed) return; // the answer of the first try was lost
    const pay = run && run.net > 0 && run.paidBy === 'drawer' ? payOf('drawer', deviceId) : {};
    await api.call('reverse_salary', { p_run: runId, p_reason: reason, p_shift: pay.shift_id ?? null });
  });
}

