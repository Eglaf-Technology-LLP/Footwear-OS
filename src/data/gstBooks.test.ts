import { beforeEach, describe, expect, it } from 'vitest';
import { readXlsx, toXlsx } from '../lib/xlsx';
import { saveEntry } from './accounts';
import { dayEndFrom, dayTotals } from './dayEnd';
import { allVouchers } from './books';
import { cancelExpenseBill, closeMonth, plainNo, reopenMonth, saveExpenseBill, useExpenses, type ExpenseInput } from './expenseBills';
import { gstMonth, useCredit, type Heads } from './gst';
import { match2b, matchOfMonth, parse2b, type TwoBFile } from './gst2b';
import { allHeads, changedRows, creditChain, creditOf, formRows, gstr3b, inwardOf, moneyToPay, NONE, NOTHING_TYPED, payRows, registrations, sumsOf, type Gstr3b, type Inward } from './gstBooks';
import { dueDates } from './gstDates';
import { demoPapers, demoRegistration, useGstDesk } from './gstDemo';
import { caPack, salesRegister, yearRows } from './gstPack';
import { monthPeriod, shiftMonth } from './period';
import { localDay } from './purchase';
import { resetModuleStores } from './moduleStore';
import { useData } from './store';
import { sellForTest } from './testShop';

const today = localDay();
const month = today.slice(0, 7);
const before = shiftMonth(month, -1);
const s = () => useData.getState();
const VENDOR = '27AAPFU0939F1ZV';
const h = (cgst: number, sgst: number, igst: number): Heads => ({ cgst, sgst, igst });
const owner = () => s().staff.find((x) => x.role === 'owner')!.id;
let vendor = '';

const expense = (over: Partial<ExpenseInput> = {}): ExpenseInput => ({
  partyId: vendor, billNo: 'E-1', billDate: `${before}-02`, day: `${before}-03`, account: 'electricity', note: '', taxable: 100_000, rate: 18, tax: 18_000, interState: false, roundOff: 0, claim: true, reverseCharge: false, ...over,
});
function desk(m = month) {
  const p = demoPapers();
  const r = demoRegistration(s().settings);
  const rows = inwardOf(p.inward, r, s().parties);
  const g = gstMonth(s(), m, creditOf(rows, m));
  const chain = creditChain(p, r, s().parties, m);
  return { p, r, rows, g, chain, r3: gstr3b(g, rows, r, chain.opening) };
}
const moved = (account: string, m: string) =>
  allVouchers(s()).filter((v) => localDay(new Date(v.at)).startsWith(m)).flatMap((v) => v.lines).filter((l) => l.account === account).reduce((a, l) => a + l.amount, 0);

beforeEach(() => {
  s().resetDemo();
  resetModuleStores();
  vendor = s().saveParty({ kind: 'vendor', name: 'Power Company', gstin: VENDOR }, owner()).id;
});

describe('GSTR-3B', () => {
  it('has the tax of the books, with blocked credit and reverse charge', () => {
    sellForTest({ batchId: s().batches[0]!.id });
    const at = { billDate: today, day: today };
    saveExpenseBill(expense(at), null, owner());
    saveExpenseBill(expense({ ...at, billNo: 'F-1', claim: false, account: 'other_expense', note: 'Food', taxable: 10_000, rate: 5, tax: 500 }), { how: 'upi' }, owner());
    const landlord = s().saveParty({ kind: 'vendor', name: 'Landlord' }, owner()).id;
    saveExpenseBill(expense({ ...at, partyId: landlord, billNo: 'R-1', account: 'rent', taxable: 500_000, tax: 90_000, reverseCharge: true }), null, owner());
    const { r3, rows, g, p, r } = desk();
    expect(allHeads(r3.outward) + allHeads(r3.reverse)).toBe(-moved('gst_output', month));
    expect(allHeads(r3.credit.net) + creditOf(rows, month).noGstin).toBe(moved('gst_input', month));
    expect(r3.outward).toEqual(sumsOf(p, r, month).outward);
    expect(r3.credit).toMatchObject({ reverse: h(45_000, 45_000, 0), other: h(9_250, 9_250, 0), blocked: h(250, 250, 0) });
    // Reverse charge is paid in money, however much credit there is
    expect(r3.cash).toEqual(NONE);
    expect(moneyToPay(r3)).toBe(90_000);
    expect(formRows(r3).find((x) => x.part === '4 (C)')).toMatchObject({ cgst: 54_000, sgst: 54_000, igst: 0 });
    for (const x of payRows(r3)) expect(x.byIgst + x.byCgst + x.bySgst + x.cash).toBe(x.due);
    expect(salesRegister(g).reduce((a, x) => a + x.taxable, 0)).toBe(g.output.taxable);
  });

  it('uses credit in the order of the law and says which paid what', () => {
    const x = useCredit(h(1000, 1000, 500), h(200, 900, 1000));
    expect(x.used.igst).toEqual(h(500, 0, 500)); // what IGST leaves goes where the own credit falls short first
    expect(x.cash).toEqual(h(300, 100, 0));
    expect(useCredit(h(0, 0, 100), h(80, 80, 0)).used).toMatchObject({ cgst: h(0, 0, 80), sgst: h(0, 0, 20) });
    expect(useCredit(h(100, 0, 0), h(0, 500, 0)).cash.cgst).toBe(100); // SGST never pays CGST
  });

  it('counts a bill paid from the drawer as an expense of the day', () => {
    s().openShift(owner(), 500_000);
    saveExpenseBill(expense({ billDate: today, day: today }), { how: 'cash' }, owner());
    expect(dayTotals(dayEndFrom(s(), today)).expenses).toBe(118_000);
  });

  it('counts what is typed, and leaves out tax of another state', () => {
    const agra = s().saveParty({ kind: 'vendor', name: 'Agra Hotel', gstin: '09AAACR5055K1Z5', stateCode: '09' }, owner()).id;
    expect(() => saveExpenseBill(expense({ partyId: agra }), null, owner())).toThrow('CGST and SGST of another state');
    saveExpenseBill(expense({ partyId: agra, claim: false }), null, owner());
    const { g, rows, r } = desk(before);
    const x = gstr3b(g, rows, r, h(5_000, 5_000, 0), { ...NOTHING_TYPED, hold: h(1_000, 0, 0), reclaim: h(0, 300, 0), interest: h(10, 10, 0), lateFee: { cgst: 25, sgst: 25 } });
    expect(x.credit).toMatchObject({ lost: h(9_000, 9_000, 0), other: h(0, 300, 0), blocked: NONE, net: h(-1_000, 300, 0) });
    expect(x.left.sgst - x.left.cgst).toBe(1_300);
    expect(moneyToPay(x)).toBe(70);
  });

  it('carries the credit left, and takes a kept return before the books', () => {
    saveExpenseBill(expense(), null, owner());
    const was = desk(before);
    expect(desk().chain.opening).toEqual(was.r3.left);
    useGstDesk.setState({ openings: [{ firm_id: 'firm', month: before, ...h(100, 200, 300) }] });
    expect(desk(before).r3.opening).toEqual(h(100, 200, 300));
    expect(desk(shiftMonth(before, -1)).chain).toMatchObject({ opening: NONE, typedOpening: false });
    const filed: Gstr3b = { ...desk(before).r3, left: h(7, 8, 9) };
    useGstDesk.setState({ returns: [{ firm_id: 'firm', month: before, figures: filed, saved_at: '' }] });
    expect(desk().chain.opening).toEqual(h(7, 8, 9));
    expect(changedRows(filed, desk(before).r3)).toEqual([]);
    saveExpenseBill(expense({ billNo: 'E-2' }), null, owner());
    expect(changedRows(filed, desk(before).r3)).toContain('4 (A)(5) All other credit');
  });

  it('puts firms with one GST number together', () => {
    const f = (id: string, gstin: string | null) => ({ id, legal_name: id, gstin, state_code: '27', is_composition: false });
    expect(registrations([f('a', 'X'), f('b', 'Y'), f('c', 'X'), f('d', null)]).map((r) => r.firmIds)).toEqual([['a', 'c'], ['b'], ['d']]);
  });
});

describe('expense bills and closed months', () => {
  it('refuses the same bill twice, but not after it was reversed', () => {
    const b = saveExpenseBill(expense({ billNo: 'INV/0012' }), { how: 'upi' }, owner());
    expect(() => saveExpenseBill(expense({ billNo: 'inv-12' }), null, owner())).toThrow('already entered');
    cancelExpenseBill(b.id, 'Wrong amount', owner());
    expect(moved('gst_input', before)).toBe(0);
    expect(moved('electricity', before)).toBe(0);
    saveExpenseBill(expense({ billNo: 'inv-12' }), null, owner());
    expect(useExpenses.getState().bills).toHaveLength(2);
    expect([plainNo('GST/25-26/007'), plainNo('INV 100'), plainNo('A-0')]).toEqual(['GST25267', 'INV100', 'A0']);
    for (const v of s().vouchers) expect(v.lines.reduce((a, l) => a + l.amount, 0)).toBe(0);
  });

  it('checks the bill', () => {
    expect(() => saveExpenseBill(expense({ tax: 18_101 }), null, owner())).toThrow('does not fit');
    expect(() => saveExpenseBill(expense({ billDate: today }), null, owner())).toThrow('dated after');
    expect(() => saveExpenseBill(expense({ roundOff: Number.NaN }), null, owner())).toThrow('round off');
    expect(() => saveExpenseBill(expense(), { how: 'cash' }, owner())).toThrow('moves today');
    expect(() => saveExpenseBill(expense(), null, s().staff.find((x) => x.role === 'manager')?.id ?? 'st-priya')).toThrow('Only the owner');
  });

  it('refuses anything dated in a closed month', () => {
    const b = saveExpenseBill(expense(), null, owner());
    const rent = (day: string) => saveEntry({ kind: 'rent', mode: 'bank', amount: 100, note: '', day }, owner());
    expect(rent(`${before}-10`).at.slice(0, 7)).toBe(before);
    expect(() => closeMonth(month, owner())).toThrow('when it is over');
    closeMonth(before, owner());
    expect(() => rent(`${before}-10`)).toThrow('month is closed');
    expect(() => rent(`${shiftMonth(before, -3)}-10`)).toThrow('month is closed');
    expect(() => saveExpenseBill(expense({ billNo: 'E-3' }), null, owner())).toThrow('month is closed');
    const was = moved('gst_input', before);
    cancelExpenseBill(b.id, 'Entered twice', owner());
    expect(moved('gst_input', before)).toBe(was);
    const old = s().bills.find((x) => x.status !== 'cancelled' && x.billedAt.slice(0, 7) <= before) ?? sellForTest({ batchId: s().batches[0]!.id });
    useData.setState({ bills: [{ ...old, billedAt: `${before}-11T10:00:00.000Z` }, ...s().bills.filter((x) => x.id !== old.id)] });
    expect(() => s().cancelBill(old.id, 'Wrong bill', owner())).toThrow('month that is closed');
    reopenMonth(before, 'CA asked', owner());
    rent(`${before}-10`);
  });
});

describe('GSTR-2B', () => {
  const inv = (inum: string, tax: number, more: object = {}) => ({ inum, typ: 'R', dt: '05-10-2026', val: 0, txval: tax * 10, igst: 0, cgst: tax, sgst: tax, cess: 0, pos: '27', rev: 'N', itcavl: 'Y', rsn: '', ...more });
  const file = (docdata: object, more: object = {}) => JSON.stringify({ chksum: 'x', data: { gstin: '27ABCDE1234F1Z5', rtnprd: '102026', version: '4.0', gendt: '14-11-2026', docdata, ...more } });
  const r = { key: 'a', name: 'A', gstin: '27ABCDE1234F1Z5', state: '27', composition: false, firmIds: ['f'], first: true };
  const saved = (text: string, links = {}): TwoBFile => ({ ...parse2b(text, r.gstin), id: 'one', links, saved_at: '', file_name: 'x' });
  const ours = (id: string, doc_no: string, tax: number, more: Partial<Inward> = {}): Inward => ({
    id, kind: 'lot', at: '2026-10-06T10:00:00Z', firm_id: 'f', party_id: 'v', doc_no, doc_day: '2026-10-06', text: '', taxable: tax * 1000, tax: tax * 200, cgst: null, sgst: null, igst: null, claim: true, reverse_charge: false,
    reverses: null, account: null, rate: null, note: null, ...more,
  });
  const match = (f: TwoBFile[], rows: Inward[]) => match2b(f, inwardOf(rows, r, [{ id: 'v', kind: 'vendor', name: 'V', gstin: VENDOR }]), r);

  it('matches on number, then on amount, and shows the rest with the credit at stake', () => {
    const f = saved(file({ b2b: [{ ctin: VENDOR, trdnm: 'V', inv: [inv('INV/007', 100), inv('X-1', 50), inv('T-55', 70), inv('N-1', 10), inv('Z-1', 5, { itcavl: 'N' })] }], cdnr: [{ ctin: VENDOR, trdnm: 'V', nt: [{ ...inv('', 20), ntnum: 'CN1', typ: 'C' }] }] }));
    const out = match([f], [
      // One bill that came as two lots
      ours('1', 'inv7', 60), ours('2', 'INV 7', 40), ours('3', 'X1', 51), ours('4', 'wrong', 70), ours('5', 'Q-9', 33), ours('6', 'Z1', 5), ours('7', 'DN-0001', -20, { kind: 'debit_note' }),
      ours('8', 'P-1', 9, { at: '2026-08-06T10:00:00Z' }),
    ]);
    expect(out.map((x) => [x.line?.no ?? x.ours!.no, x.state, x.atStake])).toEqual([
      ['INV/007', 'matched', 0], ['X-1', 'differs', -200], ['T-55', 'differs', 0], ['N-1', 'only_2b', 2_000], ['Z-1', 'differs', 1_000], ['CN1', 'matched', 0], ['Q-9', 'only_books', 6_600],
    ]);
    expect(matchOfMonth(out, '2026-09')).toEqual([]);
    const linked = match([{ ...f, links: { [out[3]!.key]: '5' } }], [ours('5', 'Q-9', 33)]);
    expect(linked.find((x) => x.line?.no === 'N-1')).toMatchObject({ state: 'differs', linked: true });
  });

  it('lets a correction take the place of the first bill', () => {
    const one = saved(file({ b2b: [{ ctin: VENDOR, trdnm: 'V', inv: [inv('A-1', 100)] }] }));
    const two = { ...saved(file({ b2ba: [{ ctin: VENDOR, trdnm: 'V', inv: [inv('A-1', 90, { oinum: 'A-1', oidt: '05-10-2026' })] }] })), id: 'two', month: '2026-11' };
    expect(match([one, two], [ours('1', 'A-1', 90)]).map((x) => [x.file!.id, x.state])).toEqual([['two', 'matched']]);
  });

  it('refuses other files and says what it did not read', () => {
    expect(() => parse2b('x', r.gstin)).toThrow('not a JSON file');
    expect(() => parse2b('{"gstin":"a"}', r.gstin)).toThrow('not a GSTR-2B');
    expect(() => parse2b(file({}), '24AAACS1234B1Z3')).toThrow('not 24AAACS1234B1Z3');
    expect(() => parse2b(file({ b2b: [{ ctin: VENDOR, inv: [inv('A', 1, { dt: '2026/10/05' })] }] }), r.gstin)).toThrow('date');
    expect(() => parse2b(file({ b2b: [{ ctin: VENDOR, inv: [inv('A', 1, { cgst: 'abc' })] }] }), r.gstin)).toThrow('not a number');
    const warned = parse2b(file({ b2b: [{ ctin: VENDOR, inv: [inv('A', 1)] }], impg: [{}] }, { itcsumm: { itcavl: { nonrevsup: { b2b: { igst: 0, cgst: 5, sgst: 5 } } } } }), r.gstin);
    expect(warned.warnings).toHaveLength(2);
  });
});

it('makes the year and the CA pack', async () => {
  sellForTest({ batchId: s().batches[0]!.id });
  saveExpenseBill(expense({ billDate: today, day: today }), null, owner());
  const { p, r, g, rows, r3 } = desk();
  const first = shiftMonth(month, -((Number(month.slice(5)) + 8) % 12));
  const year = yearRows(p, r, s().parties, first, month);
  expect(year.at(-1)).toMatchObject({ month, sales: r3.outward.taxable, money: moneyToPay(r3), left: allHeads(r3.left), state: 'books' });
  const sheets = caPack({ g, r3, rows, books: allVouchers(s()), r, business: 'Shop', monthName: month });
  const trial = sheets.at(-1)!.rows.at(-1)!;
  expect([trial[1], Number(trial[2]) - Number(trial[3]), trial[4]]).toEqual([0, 0, 0]);
  const read = await readXlsx(toXlsx(sheets));
  expect(read[0]![0]).toBe('Sales');
  expect(Number(read.at(-1)![5]) * 100).toBeCloseTo(sheets[0]!.rows.at(-1)![5] as number);
  expect(monthPeriod(month).from).toBe(`${month}-01`);
});

it('knows the due dates', () => {
  const days = (...a: Parameters<typeof dueDates>) => dueDates(...a).map((x) => `${x.form} ${x.day}`);
  expect(days('2026-12', '27', 'monthly')).toEqual(['GSTR-1 2027-01-11', 'GSTR-2B 2027-01-14', 'GSTR-3B 2027-01-20']);
  expect(days('2026-11', '27', 'quarterly')).toEqual(['IFF 2026-12-13', 'PMT-06 2026-12-25']);
  expect(days('2026-12', '27', 'quarterly').at(-1)).toBe('GSTR-3B 2027-01-22');
  expect(days('2026-12', '09', 'quarterly').at(-1)).toBe('GSTR-3B 2027-01-24');
  expect(days('2027-03', '27', 'composition')).toEqual(['CMP-08 2027-04-18', 'GSTR-4 2027-06-30']);
});
