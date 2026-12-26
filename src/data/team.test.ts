import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals } from '../domain/ledger';
import { allVouchers } from './books';
import { computeCart, buildLookups, newLine } from './cart';
import { resetModuleStores } from './moduleStore';
import { useCounter, useData } from './store';
import { DEFAULT_RULES, advanceBalance, dayRecord, incentiveOf, salaryCut, salesByMonth, sumAttendance, type PayRun, type TeamRules } from './team';
import { correctDay, markRestPresent, paySheet, punch, recordAdvance, reverseSalary, runSalary, saveRules, saveTarget, saveTerms, useTeam } from './teamStore';
import type { Bill, SalesReturn } from './types';

const s = () => useData.getState();
const RULES: TeamRules = { ...DEFAULT_RULES, incentiveBps: 150, perPair: 500, oldLotPerPair: 2_000 };
const at = (day: string, time: string) => new Date(`${day}T${time}:00`);
const JAN = '2027-01-31';

beforeEach(() => {
  s().resetDemo();
  resetModuleStores();
  useCounter.setState({ activeStaffId: 'st-priya' });
});

describe('attendance', () => {
  it('is marked by the person only, once, and late after the grace time', () => {
    expect(() => punch('in', 'st-arjun')).toThrow(/own PIN/);
    punch('in', 'st-priya', at('2027-01-04', '10:41'));
    expect(() => punch('in', 'st-priya', at('2027-01-04', '12:00'))).toThrow(/already checked in/);
    punch('out', 'st-priya', at('2027-01-05', '00:30')); // after midnight, still the 4th
    expect(() => punch('out', 'st-priya', at('2027-01-05', '01:00'))).toThrow(/Check in first/);
    const day = (d: string) => dayRecord('st-priya', d, useTeam.getState().punches, useTeam.getState().corrections, RULES);
    expect(day('2027-01-04')).toMatchObject({ status: 'present', late: true });
    punch('in', 'st-priya', at('2027-01-05', '10:40'));
    punch('out', 'st-priya', at('2027-01-05', '13:00'));
    expect(day('2027-01-05')).toMatchObject({ status: 'half', late: false });
  });
  it('is corrected with a reason, not by the manager for themselves', () => {
    const fix = { staffId: 'st-priya', day: '2027-01-04', status: 'present' as const, late: false, reason: 'Phone was off' };
    expect(() => correctDay(fix, 'st-priya', JAN)).toThrow(/owner or a manager/);
    expect(() => correctDay({ ...fix, reason: '' }, 'st-manager', JAN)).toThrow(/reason/);
    expect(() => correctDay({ ...fix, staffId: 'st-manager' }, 'st-manager', JAN)).toThrow(/owner corrects/);
    expect(() => correctDay({ ...fix, day: '2027-02-01' }, 'st-owner', JAN)).toThrow(/up to today/);
    correctDay(fix, 'st-manager', JAN);
    correctDay({ ...fix, status: 'half' }, 'st-owner', JAN);
    expect(useTeam.getState().corrections).toHaveLength(2);
    expect(dayRecord('st-priya', '2027-01-04', [], useTeam.getState().corrections, RULES).status).toBe('half');
  });
});

describe('salary cut', () => {
  const a = (over: object) => ({ present: 27, half: 0, away: 4, late: 0, notJoined: 0, ...over });
  it('pays the free days off and cuts the rest', () => {
    expect(salaryCut(3_000_000, a({}), RULES).amount).toBe(0);
    expect(salaryCut(3_000_000, a({ present: 25, away: 6 }), RULES).amount).toBe(200_000);
    expect(salaryCut(3_000_000, a({ present: 25, half: 1, away: 4 }), RULES).amount).toBe(50_000);
    expect(salaryCut(3_000_000, a({ late: 7 }), { ...RULES, latesPerHalfDay: 3 }).amount).toBe(100_000);
    expect(salaryCut(3_000_000, a({ present: 0, away: 31 }), RULES).amount).toBe(3_000_000);
  });
  it('does not count days before joining or after today', () => {
    expect(sumAttendance('2027-01', [], '2027-01-10', '2027-01-06')).toMatchObject({ notJoined: 5, away: 5 });
  });
});

describe('incentive', () => {
  const line = { variantId: 'v', batchId: 'b-WM-101-8-L1', qty: 2, gross: 600_000, taxable: 500_000, tax: 100_000, salespersonId: 'st-priya' };
  const bill = (over: object) => ({ id: 'b1', status: 'paid', billedAt: '2027-01-10T08:00:00.000Z', lines: [line], ...over }) as unknown as Bill;
  const back = (day: string) => ({ billId: 'b1', at: `${day}T08:00:00.000Z`, lines: [{ billLine: 0, qty: 1 }] }) as unknown as SalesReturn;
  const own = (bills: Bill[], salesReturns: SalesReturn[] = [], runs: unknown[] = [], month = '2027-01') =>
    salesByMonth({ bills, salesReturns, batches: s().batches }, runs as PayRun[], RULES).get(`st-priya|${month}`);

  it('counts own sales, pairs and old lots', () => {
    expect(own([bill({})])).toEqual({ sales: 600_000, pairs: 2, oldPairs: 2 });
    expect(incentiveOf(own([bill({})])!, RULES)).toBe(9_000 + 1_000 + 4_000);
  });
  it('leaves out returned and cancelled pairs, and other channels', () => {
    expect(own([bill({})], [back('2027-02-02')])).toEqual({ sales: 300_000, pairs: 1, oldPairs: 1 });
    expect(own([bill({ status: 'cancelled', cancelledAt: '2027-02-02T00:00:00.000Z' })])).toEqual({ sales: 0, pairs: 0, oldPairs: 0 });
    expect(own([bill({ channel: 'online' })])).toBeUndefined();
  });
  it('takes a return after payday from the next unpaid month', () => {
    const paid = [{ staffId: 'st-priya', month: '2027-01', at: '2027-02-01T00:00:00.000Z' }];
    expect(own([bill({})], [back('2027-02-02')], paid)?.sales).toBe(600_000);
    expect(own([bill({})], [back('2027-02-02')], paid, '2027-02')).toEqual({ sales: -300_000, pairs: -1, oldPairs: -1 });
  });
});

describe('salary', () => {
  const M = '2026-11';
  const pay = { staffId: 'st-priya', month: M, bonus: 0, bonusNote: '', advanceCut: 0, from: 'drawer' as const };
  const ready = () => {
    saveTerms({ staffId: 'st-priya', monthly: 1_500_000, fromMonth: M, joinedOn: '' }, 'st-owner');
    markRestPresent('st-priya', M, 'Paper register', 'st-owner', '2026-12-05');
  };
  const total = (account: 'salary' | 'staff_advance' | 'cash') => accountTotals(allVouchers(s())).get(account) ?? 0;

  it('is private', () => {
    ready();
    expect(() => paySheet('st-manager', 'st-priya', M)).toThrow(/Only the owner/);
    expect(() => paySheet('st-arjun', 'st-priya', M)).toThrow(/Only the owner/);
    expect(paySheet('st-priya', 'st-priya', M).earned).toBe(1_500_000);
    expect(() => saveTerms({ staffId: 'st-priya', monthly: 1, fromMonth: M, joinedOn: '' }, 'st-manager')).toThrow(/Only the owner/);
    expect(() => saveTarget('st-priya', M, 1, 'st-manager')).toThrow(/Only the owner/);
    expect(() => saveRules(RULES, 'st-manager')).toThrow(/Only the owner/);
    expect(() => runSalary(pay, 'st-manager')).toThrow(/Only the owner/);
  });

  it('posts expense, advance and net pay once, and the drawer still matches', () => {
    ready();
    expect(() => recordAdvance({ staffId: 'st-manager', amount: 100, direction: 'out', from: 'upi' }, 'st-manager')).toThrow(/Only the owner/);
    expect(() => recordAdvance({ staffId: 'st-priya', amount: 200_000, direction: 'out', from: 'drawer' }, 'st-manager')).toThrow(/Open the shift/);
    s().openShift('st-priya', 2_000_000);
    recordAdvance({ staffId: 'st-priya', amount: 200_000, direction: 'out', from: 'drawer' }, 'st-manager');
    expect(advanceBalance(allVouchers(s()), 'st-priya')).toBe(200_000);
    expect(() => runSalary({ ...pay, advanceCut: 200_001 }, 'st-owner')).toThrow(/less advance/);
    expect(() => runSalary({ ...pay, bonus: 100 }, 'st-owner')).toThrow(/what the bonus/);
    const run = runSalary({ ...pay, advanceCut: 200_000, bonus: 100_000, bonusNote: 'Diwali' }, 'st-owner');
    expect(run).toMatchObject({ earned: 1_600_000, net: 1_400_000 });
    expect([total('salary'), total('staff_advance'), total('cash')]).toEqual([1_600_000, 0, -1_600_000]);
    for (const v of s().vouchers) expect(v.lines.reduce((a, l) => a + l.amount, 0)).toBe(0);
    expect(s().cashMovements.some((c) => c.reason.includes('Priya'))).toBe(false);
    expect(() => runSalary(pay, 'st-owner')).toThrow(/already paid/);
    expect(() => correctDay({ staffId: 'st-priya', day: `${M}-03`, status: 'absent', late: false, reason: 'Late news' }, 'st-owner')).toThrow(/already paid/);

    expect(() => reverseSalary(run.id, '', 'st-owner')).toThrow(/reason/);
    reverseSalary(run.id, 'Wrong month', 'st-owner');
    expect([total('salary'), total('staff_advance'), total('cash')]).toEqual([0, 200_000, -200_000]);
    expect(runSalary(pay, 'st-owner').net).toBe(1_500_000);
  });

  it('writes nothing when it refuses', () => {
    ready();
    expect(() => runSalary(pay, 'st-owner')).toThrow(/Open the shift/);
    expect(() => runSalary({ ...pay, month: '2027-01', from: 'upi' }, 'st-owner', '2027-01-30')).toThrow(/not over/);
    expect(() => runSalary({ ...pay, staffId: 'st-arjun', from: 'upi' }, 'st-owner')).toThrow(/Set the salary/);
    expect(s().vouchers).toHaveLength(0);
    expect(useTeam.getState().runs).toHaveLength(0);
  });

  it('counts a real counter bill for the person on the line', () => {
    const d = s();
    const batch = d.batches.find((b) => b.id === 'b-WM-101-8-L4')!;
    const line = newLine(batch, d.variants.find((v) => v.id === batch.variantId)!, 'st-arjun', true);
    const r = computeCart([line], buildLookups(d), d.settings, 0);
    const x = r.lines[0]!;
    d.saveBill({ ...r, shiftId: '', createdBy: 'st-priya', priceMode: 'inclusive', lines: [{ ...line, billDiscountShare: 0, rate: x.rate, taxable: x.taxable, tax: x.tax, gross: x.gross }], payments: [{ mode: 'upi', amount: r.total }] });
    const month = new Date().toLocaleDateString('en-CA').slice(0, 7);
    expect(paySheet('st-owner', 'st-arjun', month).own).toMatchObject({ sales: 320_000, pairs: 1 });
    expect(paySheet('st-owner', 'st-priya', month).own.pairs).toBe(0);
  });
});
