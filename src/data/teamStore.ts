import type { Paise } from '../domain/money';
import { nowIso, uid } from '../lib/util';
import { allVouchers } from './books';
import { createModuleStore } from './moduleStore';
import { localDay } from './purchase';
import { findOpenShift } from './selectors';
import { useCounter, useData } from './store';
import {
  DEFAULT_RULES, advanceBalance, canSeePay, dayRecord, daysOfMonth, incentiveOf, monthName, salaryCut, salesByMonth, sumAttendance, termsFor,
  type AttendanceSum, type Correction, type DayStatus, type OwnSales, type PayFrom, type PayRun, type PayTerms, type Punch, type TeamRules,
} from './team';
import type { Staff } from './types';

interface TeamState {
  rules: TeamRules;
  punches: Punch[];
  corrections: Correction[];
  terms: PayTerms[];
  /** staffId|month → sales target. */
  targets: Record<string, Paise>;
  runs: PayRun[];
  /** Numbers of staff payments, so the drawer list needs no names. */
  seq: number;
}

export const useTeam = createModuleStore<TeamState>('team', () => ({ rules: DEFAULT_RULES, punches: [], corrections: [], terms: [], targets: {}, runs: [], seq: 0 }));

const log = (text: string, staffId: string) => useData.getState().log('module', text, staffId);
function person(id: string): Staff {
  const s = useData.getState().staff.find((x) => x.id === id);
  if (!s) throw new Error('This person is not in the staff list');
  return s;
}
function requireOwner(id: string, what: string): void {
  if (person(id).role !== 'owner') throw new Error(`Only the owner can ${what}`);
}
const paidRun = (staffId: string, month: string) => useTeam.getState().runs.find((r) => r.staffId === staffId && r.month === month && !r.reversed);

/** Only the person whose PIN is active may check in: nobody marks a friend present. */
export function punch(kind: 'in' | 'out', staffId: string, now = new Date()): Punch {
  const me = person(staffId);
  if (useCounter.getState().activeStaffId !== staffId || me.inactive) throw new Error('Enter your own PIN first');
  const mine = useTeam.getState().punches.filter((p) => p.staffId === staffId);
  const lastIn = mine.filter((p) => p.kind === 'in').sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  const closed = lastIn && mine.some((p) => p.kind === 'out' && p.day === lastIn.day);
  let day = localDay(now);
  if (kind === 'in') {
    if (mine.some((p) => p.day === day)) throw new Error('You already checked in today. The owner or a manager can correct it.');
  } else {
    // A late evening can end after midnight.
    if (!lastIn || closed || now.getTime() - Date.parse(lastIn.at) > 18 * 3_600_000) throw new Error('Check in first');
    day = lastIn.day;
  }
  const p: Punch = { id: uid(), staffId, day, kind, at: now.toISOString() };
  useTeam.setState((s) => ({ punches: [...s.punches, p] }));
  return p;
}

function checkCorrector(staffId: string, by: string, reason: string): void {
  const boss = person(by);
  person(staffId);
  if (boss.role !== 'owner' && boss.role !== 'manager') throw new Error('Only the owner or a manager can correct attendance');
  if (boss.role === 'manager' && staffId === by) throw new Error('The owner corrects your own attendance');
  if (reason.trim().length < 3) throw new Error('Give a reason');
}

export function correctDay(input: { staffId: string; day: string; status: DayStatus; late: boolean; reason: string }, by: string, today = localDay()): void {
  checkCorrector(input.staffId, by, input.reason);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day) || input.day > today) throw new Error('Choose a day up to today');
  if (paidRun(input.staffId, input.day.slice(0, 7))) throw new Error('The salary of this month is already paid');
  const c: Correction = { ...input, late: input.late && input.status !== 'absent', reason: input.reason.trim(), id: uid(), by, at: nowIso() };
  useTeam.setState((s) => ({ corrections: [...s.corrections, c] }));
  log(`Attendance of ${person(input.staffId).name} on ${input.day}: ${input.status}${c.late ? ', late' : ''} (${c.reason})`, by);
}

/** For the months before check in was used: every day with no mark becomes present. */
export function markRestPresent(staffId: string, month: string, reason: string, by: string, today = localDay()): number {
  checkCorrector(staffId, by, reason);
  if (paidRun(staffId, month)) throw new Error('The salary of this month is already paid');
  const s = useTeam.getState();
  const joined = termsFor(s.terms, staffId, month)?.joinedOn;
  const at = nowIso();
  const rows = daysOfMonth(month)
    .filter((day) => day <= today && (!joined || day >= joined) && dayRecord(staffId, day, s.punches, s.corrections, s.rules).status === 'none')
    .map((day): Correction => ({ id: uid(), staffId, day, status: 'present', late: false, reason: reason.trim(), by, at }));
  if (rows.length === 0) throw new Error('Every day is already marked');
  useTeam.setState({ corrections: [...s.corrections, ...rows] });
  log(`${rows.length} unmarked days of ${person(staffId).name} in ${month} set to present (${reason.trim()})`, by);
  return rows.length;
}

export function saveRules(rules: TeamRules, by: string): void {
  requireOwner(by, 'change the rules');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(rules.shiftStart)) throw new Error('Check the shift time');
  const whole: (keyof TeamRules)[] = ['graceMinutes', 'halfDayHours', 'paidDaysOff', 'latesPerHalfDay', 'incentiveBps', 'perPair', 'oldLotDays', 'oldLotPerPair'];
  if (whole.some((k) => !Number.isSafeInteger(rules[k]) || (rules[k] as number) < 0)) throw new Error('Check the numbers in the rules');
  if (rules.incentiveBps > 5_000) throw new Error('The incentive cannot be more than 50% of sales');
  if (rules.paidDaysOff > 15) throw new Error('Paid days off can be 0 to 15');
  useTeam.setState({ rules });
  log('Attendance and incentive rules changed', by);
}

export function saveTerms(input: { staffId: string; monthly: Paise; fromMonth: string; joinedOn: string }, by: string): void {
  requireOwner(by, 'set salaries');
  const who = person(input.staffId);
  if (!Number.isSafeInteger(input.monthly) || input.monthly <= 0) throw new Error('Enter the monthly salary');
  if (!/^\d{4}-\d{2}$/.test(input.fromMonth)) throw new Error('Choose the month it starts');
  if (useTeam.getState().runs.some((r) => r.staffId === who.id && !r.reversed && r.month >= input.fromMonth)) throw new Error('A salary from this month on is already paid. Choose a later month.');
  const row: PayTerms = { id: uid(), staffId: who.id, monthly: input.monthly, fromMonth: input.fromMonth, by, at: nowIso(), ...(input.joinedOn ? { joinedOn: input.joinedOn } : {}) };
  useTeam.setState((s) => ({ terms: [...s.terms, row] }));
  log(`Salary of ${who.name} set from ${input.fromMonth}`, by);
}

export function saveTarget(staffId: string, month: string, amount: Paise, by: string): void {
  requireOwner(by, 'set targets');
  const who = person(staffId);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Enter the target');
  useTeam.setState((s) => ({ targets: { ...s.targets, [`${staffId}|${month}`]: amount } }));
  log(`Target of ${who.name} for ${month} set`, by);
}

const money = (from: PayFrom) => (from === 'upi' ? { mode: 'upi' as const } : { mode: 'cash' as const, outsideDrawer: from === 'outside' });
const paymentNo = (seq: number) => `P${String(seq).padStart(4, '0')}`;

/** Money given early, or given back. The text has no name: the drawer list is seen by everyone. */
export function recordAdvance(input: { staffId: string; amount: Paise; direction: 'out' | 'in'; from: PayFrom }, by: string): string {
  const boss = person(by);
  const who = person(input.staffId);
  if (boss.role !== 'owner' && boss.role !== 'manager') throw new Error('Only the owner or a manager can give an advance');
  if (boss.role === 'manager' && who.id === by) throw new Error('Only the owner can give you an advance');
  if (input.direction === 'in' && input.amount > advanceBalance(allVouchers(useData.getState()), who.id)) throw new Error(`This is more than ${who.name} has to give back`);
  const seq = useTeam.getState().seq + 1;
  const no = paymentNo(seq);
  useData.getState().recordMoney({
    direction: input.direction, amount: input.amount, account: 'staff_advance', partyId: who.id, staffId: by, refId: no,
    text: `Staff advance ${no}${input.direction === 'in' ? ' given back' : ''}`, ...money(input.from),
  });
  useTeam.setState({ seq });
  return no;
}

export interface PaySheet {
  terms: PayTerms | undefined;
  attendance: AttendanceSum;
  own: OwnSales;
  halfDaysCut: number;
  cut: Paise;
  incentive: Paise;
  /** Salary less cuts plus incentive, never below zero. */
  earned: Paise;
  advance: Paise;
  run: PayRun | undefined;
}

/** All figures of one person for a month. Refuses anyone who may not see them. */
export function paySheet(viewerId: string, staffId: string, month: string, today = localDay()): PaySheet {
  if (!canSeePay(person(viewerId), staffId)) throw new Error("Only the owner can see another person's salary");
  const s = useTeam.getState();
  const d = useData.getState();
  const terms = termsFor(s.terms, staffId, month);
  const records = daysOfMonth(month).map((day) => dayRecord(staffId, day, s.punches, s.corrections, s.rules));
  const attendance = sumAttendance(month, records, today, terms?.joinedOn);
  const own = salesByMonth(d, s.runs, s.rules).get(`${staffId}|${month}`) ?? { sales: 0, pairs: 0, oldPairs: 0 };
  const monthly = terms?.monthly ?? 0;
  const cut = salaryCut(monthly, attendance, s.rules);
  const incentive = incentiveOf(own, s.rules);
  return {
    terms, attendance, own, halfDaysCut: cut.halfDays, cut: cut.amount, incentive,
    earned: Math.max(0, monthly - cut.amount + incentive), advance: advanceBalance(allVouchers(d), staffId), run: paidRun(staffId, month),
  };
}

export interface SalaryInput {
  staffId: string;
  month: string;
  bonus: Paise;
  bonusNote: string;
  advanceCut: Paise;
  from: PayFrom;
}

/** One salary per person per month: the expense, the advance taken back, and the net paid. */
export function runSalary(input: SalaryInput, by: string, today = localDay()): PayRun {
  requireOwner(by, 'pay salaries');
  const who = person(input.staffId);
  const month = monthName(input.month);
  if (paidRun(who.id, input.month)) throw new Error(`The ${month} salary of ${who.name} is already paid`);
  const lastDay = daysOfMonth(input.month).at(-1)!;
  // Someone leaving is settled on the day; the rest of the month is then not worked.
  if (today < lastDay && !(who.inactive && today.startsWith(input.month))) throw new Error(`${month} is not over yet. Pay on or after the last day.`);
  const sheet = paySheet(by, who.id, input.month, who.inactive ? lastDay : today);
  if (!sheet.terms) throw new Error(`Set the salary of ${who.name} first`);
  if (!Number.isSafeInteger(input.bonus) || input.bonus < 0) throw new Error('Check the bonus');
  if (input.bonus > 0 && !input.bonusNote.trim()) throw new Error('Write what the bonus is for');
  const earned = sheet.earned + input.bonus;
  if (!Number.isSafeInteger(input.advanceCut) || input.advanceCut < 0) throw new Error('Check the advance to take back');
  if (input.advanceCut > sheet.advance) throw new Error(`${who.name} has less advance than this`);
  if (input.advanceCut > earned) throw new Error('The advance taken back is more than the pay of this month');
  if (earned === 0) throw new Error('Nothing to pay for this month. Check the attendance.');
  const net = earned - input.advanceCut;
  const d = useData.getState();
  if (net > 0 && input.from === 'drawer' && !findOpenShift(d.shifts)) throw new Error('Open the shift first: this cash goes through the counter drawer');

  const seq = useTeam.getState().seq + 1;
  const no = paymentNo(seq);
  const id = uid();
  if (net > 0) d.recordMoney({ direction: 'out', amount: net, account: 'salary', text: `Staff payment ${no}`, staffId: by, refId: id, ...money(input.from) });
  if (input.advanceCut > 0) {
    d.postVoucher({
      kind: 'journal', text: `Advance taken back from ${who.name}, ${month} (${no})`, staffId: by, refId: id,
      lines: [{ account: 'salary', amount: input.advanceCut }, { account: 'staff_advance', amount: -input.advanceCut, partyId: who.id }],
    });
  }
  const run: PayRun = {
    id, no, staffId: who.id, month: input.month, at: nowIso(), by, monthly: sheet.terms.monthly, attendance: sheet.attendance, cut: sheet.cut,
    incentive: sheet.incentive, bonus: input.bonus, bonusNote: input.bonusNote.trim(), earned, advanceCut: input.advanceCut, net, paidBy: input.from,
    sales: sheet.own.sales, pairs: sheet.own.pairs,
  };
  useTeam.setState((s) => ({ runs: [run, ...s.runs], seq }));
  return run;
}

/** A wrong salary is undone with opposite entries; then the month can be paid again. */
export function reverseSalary(runId: string, reason: string, by: string): void {
  requireOwner(by, 'undo a salary');
  const s = useTeam.getState();
  const run = s.runs.find((r) => r.id === runId);
  if (!run || run.reversed) throw new Error('This salary is already undone');
  if (reason.trim().length < 3) throw new Error('Give a reason');
  if (s.runs.some((r) => r.staffId === run.staffId && !r.reversed && r.month > run.month)) throw new Error('Undo the later months first');
  const d = useData.getState();
  if (run.net > 0) d.recordMoney({ direction: 'in', amount: run.net, account: 'salary', text: `Staff payment ${run.no} undone`, staffId: by, refId: run.id, ...money(run.paidBy) });
  if (run.advanceCut > 0) {
    d.postVoucher({
      kind: 'journal', text: `Advance of ${person(run.staffId).name} put back (${run.no} undone)`, staffId: by, refId: run.id,
      lines: [{ account: 'staff_advance', amount: run.advanceCut, partyId: run.staffId }, { account: 'salary', amount: -run.advanceCut }],
    });
  }
  useTeam.setState((st) => ({ runs: st.runs.map((r) => (r.id === runId ? { ...r, reversed: { at: nowIso(), by, reason: reason.trim() } } : r)) }));
}
