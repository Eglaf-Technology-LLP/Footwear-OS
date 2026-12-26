import type { Voucher } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import type { StaffRole } from '../domain/pricing';
import { returnAmount } from '../domain/returns';
import { localDay } from './purchase';
import type { Batch, Bill, SalesReturn, Staff } from './types';

/* Attendance, incentive and salary rules. No React, no storage. Days are YYYY-MM-DD, months YYYY-MM. */

export interface TeamRules {
  /** Local time, HH:MM. */
  shiftStart: string;
  graceMinutes: number;
  /** A day shorter than this, in and out, is a half day. 0: never. */
  halfDayHours: number;
  /** Weekly offs and leave together. */
  paidDaysOff: number;
  /** Every so many late marks cost half a day. 0: late marks are only shown. */
  latesPerHalfDay: number;
  /** Hundredths of a percent of own sales: 150 = 1.5%. */
  incentiveBps: number;
  perPair: Paise;
  oldLotDays: number;
  oldLotPerPair: Paise;
  /** Online and wholesale bills count too. */
  allChannels: boolean;
}

/** No incentive until the owner sets one: staff read these rules as a promise. */
export const DEFAULT_RULES: TeamRules = {
  shiftStart: '10:30', graceMinutes: 10, halfDayHours: 4, paidDaysOff: 4, latesPerHalfDay: 0,
  incentiveBps: 0, perPair: 0, oldLotDays: 90, oldLotPerPair: 0, allChannels: false,
};

export interface Punch {
  id: string;
  staffId: string;
  day: string;
  kind: 'in' | 'out';
  at: string;
}

export type DayStatus = 'present' | 'half' | 'absent';

/** Replaces what the punches say for one day. The newest one counts; older ones are kept. */
export interface Correction {
  id: string;
  staffId: string;
  day: string;
  status: DayStatus;
  /** The late mark is taken off or put on by hand. */
  late: boolean;
  reason: string;
  by: string;
  at: string;
}

export interface DayRecord {
  day: string;
  status: DayStatus | 'none';
  late: boolean;
  in?: string;
  out?: string;
  correction?: Correction;
}

export function minutesLate(inAt: string, rules: Pick<TeamRules, 'shiftStart' | 'graceMinutes'>): number {
  const d = new Date(inAt);
  const [h = 0, m = 0] = rules.shiftStart.split(':').map(Number);
  const late = d.getHours() * 60 + d.getMinutes() - (h * 60 + m);
  return late > rules.graceMinutes ? late : 0;
}

export function dayRecord(staffId: string, day: string, punches: readonly Punch[], corrections: readonly Correction[], rules: TeamRules): DayRecord {
  const mine = punches.filter((p) => p.staffId === staffId && p.day === day);
  const inAt = mine.find((p) => p.kind === 'in')?.at;
  const outAt = mine.find((p) => p.kind === 'out')?.at;
  const times = { ...(inAt ? { in: inAt } : {}), ...(outAt ? { out: outAt } : {}) };
  const correction = corrections.filter((c) => c.staffId === staffId && c.day === day).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  if (correction) return { day, status: correction.status, late: correction.late, ...times, correction };
  if (!inAt) return { day, status: 'none', late: false };
  const short = outAt !== undefined && Date.parse(outAt) - Date.parse(inAt) < rules.halfDayHours * 3_600_000;
  return { day, status: short ? 'half' : 'present', late: minutesLate(inAt, rules) > 0, ...times };
}

export function daysOfMonth(month: string): string[] {
  const [y = 0, m = 0] = month.split('-').map(Number);
  return Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

export function nextMonth(month: string): string {
  const [y = 0, m = 0] = month.split('-').map(Number);
  return localDay(new Date(y, m, 1)).slice(0, 7);
}

export const monthName = (month: string): string => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(new Date(`${month}-15T12:00:00`));

export interface AttendanceSum {
  present: number;
  half: number;
  /** Absent or never marked, up to today, from the joining day. */
  away: number;
  late: number;
  /** Days of the month before joining. */
  notJoined: number;
}

export function sumAttendance(month: string, records: readonly DayRecord[], today: string, joinedOn?: string): AttendanceSum {
  const s: AttendanceSum = { present: 0, half: 0, away: 0, late: 0, notJoined: 0 };
  for (const day of daysOfMonth(month)) {
    if (day > today) continue;
    if (joinedOn && day < joinedOn) {
      s.notJoined += 1;
      continue;
    }
    const r = records.find((x) => x.day === day);
    if (r?.status === 'present') s.present += 1;
    else if (r?.status === 'half') s.half += 1;
    else s.away += 1;
    if (r?.late && r.status !== 'absent') s.late += 1;
  }
  return s;
}

/** Counted in half days so there are no fractions. */
export function salaryCut(monthly: Paise, a: AttendanceSum, rules: TeamRules): { halfDays: number; amount: Paise } {
  if (a.present + a.half === 0) return { halfDays: 60, amount: monthly };
  const lateHalves = rules.latesPerHalfDay > 0 ? Math.floor(a.late / rules.latesPerHalfDay) : 0;
  const halfDays = a.notJoined * 2 + Math.max(0, a.away * 2 + a.half - rules.paidDaysOff * 2) + lateHalves;
  return { halfDays, amount: Math.min(monthly, Math.round((monthly * halfDays) / 60)) };
}

export function rulesInWords(r: TeamRules): string[] {
  return [
    `One day's pay is the monthly salary divided by 30. The first ${r.paidDaysOff} days off in a month (weekly off and leave together) are paid; every day after that cuts one day's pay, a half day cuts half.`,
    `Shift starts at ${r.shiftStart}. Coming more than ${r.graceMinutes} minutes after that is a late mark.${r.latesPerHalfDay > 0 ? ` Every ${r.latesPerHalfDay} late marks cut half a day's pay.` : ' Late marks do not cut pay.'}`,
    ...(r.halfDayHours > 0 ? [`Less than ${r.halfDayHours} hours between check in and check out is a half day.`] : []),
    r.incentiveBps + r.perPair + r.oldLotPerPair === 0 ? 'No incentive is set.' : `Incentive: ${r.incentiveBps / 100}% of own sales (bill value with GST)${r.perPair ? `, ${formatINR(r.perPair)} for every pair` : ''}${r.oldLotPerPair ? `, ${formatINR(r.oldLotPerPair)} extra for every pair from a lot older than ${r.oldLotDays} days` : ''}. Returned and cancelled pairs do not count. ${r.allChannels ? 'Online and wholesale bills count too.' : 'Online and wholesale bills do not count.'}`,
  ];
}

// ------------------------------------------------------------------------------------ sales

export interface PayRun {
  id: string;
  no: string;
  staffId: string;
  month: string;
  at: string;
  by: string;
  monthly: Paise;
  attendance: AttendanceSum;
  cut: Paise;
  incentive: Paise;
  bonus: Paise;
  bonusNote: string;
  earned: Paise;
  advanceCut: Paise;
  net: Paise;
  paidBy: PayFrom;
  sales: Paise;
  pairs: number;
  reversed?: { at: string; by: string; reason: string };
}
export type PayFrom = 'drawer' | 'outside' | 'upi';

export interface OwnSales {
  sales: Paise;
  pairs: number;
  oldPairs: number;
}

/**
 * Sales of each person per month, less returns and cancellations. A returned pair is taken off the
 * month it was sold in; if that month's salary was already paid, off the first month not yet paid.
 * Key: staffId|month.
 */
export function salesByMonth(
  d: { bills: readonly Bill[]; salesReturns: readonly SalesReturn[]; batches: readonly Batch[] },
  runs: readonly PayRun[],
  rules: Pick<TeamRules, 'oldLotDays' | 'allChannels'>,
): Map<string, OwnSales> {
  const received = new Map(d.batches.map((b) => [b.id, Date.parse(b.receivedAt)]));
  const paidAt = new Map(runs.filter((r) => !r.reversed).map((r) => [`${r.staffId}|${r.month}`, r.at]));
  const out = new Map<string, OwnSales>();
  const add = (staffId: string, soldAt: string, at: string, sales: Paise, pairs: number, batchId: string) => {
    let month = localDay(new Date(soldAt)).slice(0, 7);
    for (let paid = paidAt.get(`${staffId}|${month}`); paid !== undefined && paid <= at; paid = paidAt.get(`${staffId}|${month}`)) month = nextMonth(month);
    const row = out.get(`${staffId}|${month}`) ?? { sales: 0, pairs: 0, oldPairs: 0 };
    const old = Date.parse(soldAt) - (received.get(batchId) ?? Date.parse(soldAt)) > rules.oldLotDays * 86_400_000;
    out.set(`${staffId}|${month}`, { sales: row.sales + sales, pairs: row.pairs + pairs, oldPairs: row.oldPairs + (old ? pairs : 0) });
  };
  for (const b of d.bills) {
    if (!rules.allChannels && (b.channel === 'online' || b.channel === 'wholesale')) continue;
    for (const l of b.lines) {
      add(l.salespersonId, b.billedAt, b.billedAt, l.gross, l.qty, l.batchId);
      if (b.status === 'cancelled') add(l.salespersonId, b.billedAt, b.cancelledAt ?? b.billedAt, -l.gross, -l.qty, l.batchId);
    }
    const back = new Map<number, number>();
    for (const r of d.salesReturns.filter((x) => x.billId === b.id).sort((x, y) => x.at.localeCompare(y.at))) {
      for (const x of r.lines) {
        const l = b.lines[x.billLine];
        if (!l) continue;
        const earlier = back.get(x.billLine) ?? 0;
        add(l.salespersonId, b.billedAt, r.at, -returnAmount(l, earlier, x.qty).gross, -x.qty, l.batchId);
        back.set(x.billLine, earlier + x.qty);
      }
    }
  }
  return out;
}

export function incentiveOf(s: OwnSales, r: TeamRules): Paise {
  // Can be below zero when pairs of an already paid month came back.
  return Math.round((s.sales * r.incentiveBps) / 10_000) + s.pairs * r.perPair + s.oldPairs * r.oldLotPerPair;
}

// ------------------------------------------------------------------------------------ pay

/** A person's terms from a month on. Newer rows replace older ones for later months. */
export interface PayTerms {
  id: string;
  staffId: string;
  monthly: Paise;
  fromMonth: string;
  joinedOn?: string;
  by: string;
  at: string;
}

export function termsFor(terms: readonly PayTerms[], staffId: string, month: string): PayTerms | undefined {
  return terms.filter((t) => t.staffId === staffId && t.fromMonth <= month).sort((a, b) => a.fromMonth.localeCompare(b.fromMonth) || a.at.localeCompare(b.at)).at(-1);
}

export function advanceBalance(vouchers: readonly Voucher[], staffId: string): Paise {
  let sum = 0;
  for (const v of vouchers) for (const l of v.lines) if (l.account === 'staff_advance' && l.partyId === staffId) sum += l.amount;
  return sum;
}

/** The owner sees every salary. Everyone else, a manager too, sees only their own. */
export const canSeePay = (viewer: { id: string; role: StaffRole }, staffId: string): boolean => viewer.role === 'owner' || viewer.id === staffId;
export const canSeeWork = (viewer: { id: string; role: StaffRole }, staffId: string): boolean => viewer.role === 'manager' || canSeePay(viewer, staffId);

export function payslipText(run: PayRun, staff: Pick<Staff, 'name'>, shop: string): string {
  const a = run.attendance;
  return [
    `${shop}: payslip ${run.no}`,
    `${staff.name}, ${monthName(run.month)}`,
    `Days: ${a.present} present, ${a.half} half, ${a.away} off or absent, ${a.late} late`,
    `Salary: ${formatINR(run.monthly)}`,
    ...(run.cut ? [`Cut for days off: -${formatINR(run.cut)}`] : []),
    `Incentive on ${formatINR(run.sales)} (${run.pairs} pairs): ${formatINR(run.incentive)}`,
    ...(run.bonus ? [`Bonus (${run.bonusNote}): ${formatINR(run.bonus)}`] : []),
    ...(run.advanceCut ? [`Advance taken back: -${formatINR(run.advanceCut)}`] : []),
    `Paid: ${formatINR(run.net)} by ${run.paidBy === 'upi' ? 'UPI or bank' : 'cash'}`,
  ].join('\n');
}
