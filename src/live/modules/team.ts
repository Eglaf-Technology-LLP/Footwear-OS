import type { AttendanceSum, PayRun, Punch, TeamRules } from '../../data/team';
import { useTeam } from '../../data/teamStore';
import type { LiveModule } from './types';

export interface SnapPunch { id: string; staff_id: string; day: string; kind: Punch['kind']; at: string }
export interface SnapRun {
  id: string; no: number; staff_id: string; month: string; at: string; by: string; monthly: number; attendance: AttendanceSum; cut: number; incentive: number; bonus: number;
  bonus_note: string; earned: number; advance_cut: number; net: number; paid_from: PayRun['paidBy']; sales: number; pairs: number; reversed_at: string | null;
  reversed_by: string | null; reverse_reason: string | null;
}
const iso = (t: string) => new Date(t).toISOString();

export const toPunch = (p: SnapPunch): Punch => ({ id: p.id, staffId: p.staff_id, day: p.day, kind: p.kind, at: iso(p.at) });
export const toRun = (r: SnapRun): PayRun => ({
  id: r.id, no: `P${String(r.no).padStart(4, '0')}`, staffId: r.staff_id, month: r.month, at: iso(r.at), by: r.by, monthly: r.monthly, attendance: r.attendance, cut: r.cut,
  incentive: r.incentive, bonus: r.bonus, bonusNote: r.bonus_note, earned: r.earned, advanceCut: r.advance_cut, net: r.net, paidBy: r.paid_from, sales: r.sales, pairs: r.pairs,
  ...(r.reversed_at ? { reversed: { at: iso(r.reversed_at), by: r.reversed_by ?? '', reason: r.reverse_reason ?? '' } } : {}),
});

/** Rules, who is in now, and the payslips this login may see. A month is asked for by useTeamMonth(). */
export const team: LiveModule<{ rules: TeamRules; punches: SnapPunch[]; runs: SnapRun[] }> = {
  name: 'team', counter: ['team'], office: ['team'], fn: 'live_team',
  fill: (a) => void useTeam.setState({ rules: a.rules, punches: a.punches.map(toPunch), runs: a.runs.map(toRun) }),
};
