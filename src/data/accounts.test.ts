import { beforeEach, describe, expect, it } from 'vitest';
import { balanceSheet, drawerCash, ledgerView, profitAndLoss, reverseEntry, saveEntry, sortCash, trialBalance, unsortedCash } from './accounts';
import { bankBookLines, matchBank, parseBankAmount, parseBankDate, parseStatement } from './bankMatch';
import { allVouchers } from './books';
import { addDays, monthPeriod, previousPeriod, quickPeriod } from './period';
import { localDay } from './purchase';
import { useData } from './store';
import { tallyFiles } from './tally';
import { sellForTest } from './testShop';

const s = () => useData.getState();
const today = { from: localDay(), to: localDay() };
const OWNER = 'st-owner';
const books = () => allVouchers(s());
const POLISH = 'b-AC-901-Free-L9'; // ₹249 with 18% GST, cost ₹110

beforeEach(() => {
  s().resetDemo();
  s().openShift('st-priya', 100_000);
});

describe('periods', () => {
  it('compare like with like', () => {
    expect(previousPeriod({ from: '2026-12-01', to: '2026-12-27' })).toEqual({ from: '2026-11-01', to: '2026-11-27' });
    expect(previousPeriod({ from: '2026-03-01', to: '2026-03-30' })).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousPeriod({ from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(previousPeriod({ from: '2026-12-21', to: '2026-12-27' })).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    expect(quickPeriod('year', '2027-02-10').from).toBe('2026-04-01');
    expect(monthPeriod('2028-02').to).toBe('2028-02-29');
  });
});

describe('entries', () => {
  it('take rent from the drawer and put it back when it was wrong', () => {
    const v = saveEntry({ kind: 'rent', mode: 'drawer', amount: 40_000, note: 'December' }, OWNER);
    expect(drawerCash(s())).toBe(60_000);
    expect(profitAndLoss(books(), today).netProfit).toBe(-40_000);
    const back = reverseEntry(v.id, 'Typed twice', OWNER);
    expect(drawerCash(s())).toBe(100_000);
    expect(profitAndLoss(books(), today).netProfit).toBe(0);
    expect(s().vouchers).toHaveLength(2); // nothing was deleted
    expect(() => reverseEntry(v.id, 'Again', OWNER)).toThrow(/already reversed/);
    expect(() => reverseEntry(back.id, 'Again', OWNER)).toThrow(/is a reversal/);
  });

  it('leave the drawer alone when the money was not in it', () => {
    const v = saveEntry({ kind: 'electricity', mode: 'bank', amount: 5_000, note: '' }, OWNER);
    saveEntry({ kind: 'drawings', mode: 'outside', amount: 7_000, note: '' }, OWNER);
    reverseEntry(v.id, 'Wrong shop', OWNER);
    expect(drawerCash(s())).toBe(100_000);
    expect(s().cashMovements).toHaveLength(0);
    expect(ledgerView(books(), today, (l) => l.account === 'bank').closing).toBe(0);
  });

  it('refuse what cannot be true, and anyone but the owner', () => {
    expect(() => saveEntry({ kind: 'rent', mode: 'drawer', amount: 100_001, note: '' }, OWNER)).toThrow(/only ₹1,000/);
    expect(() => saveEntry({ kind: 'rent', mode: 'bank', amount: 100, note: '' }, 'st-manager')).toThrow(/Only the owner/);
    expect(() => saveEntry({ kind: 'other_expense', mode: 'bank', amount: 100, note: '' }, OWNER)).toThrow(/what it was for/);
    expect(() => saveEntry({ kind: 'deposit', mode: 'bank', amount: 100, note: '' }, OWNER)).toThrow(/which cash/);
    expect(() => saveEntry({ kind: 'rent', mode: 'bank', amount: null, note: '' }, OWNER)).toThrow(/amount/);
    const v = saveEntry({ kind: 'capital', mode: 'drawer', amount: 5_000, note: '' }, OWNER);
    expect(() => reverseEntry(v.id, 'x', OWNER)).toThrow(/reason/);
    const bill = sellForTest({ batchId: POLISH });
    expect(() => reverseEntry(`v-${bill.id}`, 'Wrong', OWNER)).toThrow(/own page/);
    s().closeShift('st-priya', {}, 0);
    expect(() => reverseEntry(v.id, 'Wrong', OWNER)).toThrow(/Open the shift/);
    expect(s().vouchers).toHaveLength(1);
  });

  it('sort counter cash once, and again after a wrong choice', () => {
    s().addCashMovement('out', 2_000, 'Tea', 'st-priya');
    const id = unsortedCash(s())[0]!.id;
    const v = sortCash(id, 'rent', OWNER);
    expect(unsortedCash(s())).toHaveLength(0);
    expect(() => sortCash(id, 'rent', OWNER)).toThrow(/already sorted/);
    reverseEntry(v.id, 'Tea is not rent', OWNER);
    sortCash(id, 'other_expense', OWNER);
    const pl = profitAndLoss(books(), today);
    expect(pl.expenses).toEqual([{ account: 'other_expense', amount: 2_000 }]);
    expect(drawerCash(s())).toBe(98_000);
  });
});

describe('statements', () => {
  it('carry the opening balance, and the balance sheet balances', () => {
    sellForTest({ batchId: POLISH, qty: 2, payments: (t) => [{ mode: 'upi', amount: t }] });
    saveEntry({ kind: 'deposit', mode: 'drawer', amount: 30_000, note: '' }, OWNER);
    saveEntry({ kind: 'transport', mode: 'drawer', amount: 1_500, note: '' }, OWNER);
    const pl = profitAndLoss(books(), today);
    // 2 × ₹249 = ₹498 with 18% GST inside: 49800 / 1.18 = 42203 paise, cost 2 × ₹110
    expect(pl.grossProfit).toBe(42_203 - 22_000);
    expect(pl.netProfit).toBe(42_203 - 22_000 - 1_500);

    const b = balanceSheet(books(), today);
    expect(b.totalAssets).toBe(b.totalLiabilities);
    expect(b.periodProfit).toBe(pl.netProfit);
    const tomorrow = { from: addDays(today.to, 1), to: addDays(today.to, 5) };
    const later = balanceSheet(books(), tomorrow);
    expect([later.earlierProfit, later.periodProfit]).toEqual([pl.netProfit, 0]);
    expect(later.totalAssets).toBe(later.totalLiabilities);

    const bank = ledgerView(books(), tomorrow, (l) => l.account === 'bank');
    expect([bank.opening, bank.rows.length, bank.closing]).toEqual([79_800, 0, 79_800]);
    const trial = trialBalance(books(), today);
    expect(trial.reduce((a, r) => a + r.closing, 0)).toBe(0);
    expect(trial.reduce((a, r) => a + r.debit - r.credit, 0)).toBe(0);
  });
});

describe('bank statement', () => {
  it('reads the ways banks write dates and amounts', () => {
    expect(['27/12/2026', '27-12-26', '27 Dec 2026', '2026-12-27', '27/12/2026 10:15:00'].map(parseBankDate)).toEqual(Array(5).fill('2026-12-27'));
    expect([parseBankDate('31/02/2026'), parseBankDate('12/27/2026'), parseBankDate('Total')]).toEqual([null, null, null]);
    expect(['1,234.50', '₹ 10', '500.00Dr', '(12.5)', '', 'abc'].map(parseBankAmount)).toEqual([123_450, 1_000, -50_000, -1_250, 0, null]);
  });

  it('finds the heading, keeps twins and does not count an overlap twice', () => {
    const csv = 'Account 123\r\nTxn Date,Value Date,"Narration",Withdrawal Amt.,Deposit Amt.,Balance\r\n27/12/2026,27/12/2026,"UPI, A",,"1,000.00",1\r\n27/12/2026,27/12/2026,"UPI, A",,"1,000.00",2\r\n28/12/2026,,Charges,17.70,,3\r\nClosing balance,,,,,3\r\n';
    const { lines, skipped } = parseStatement(csv);
    expect(lines.map((l) => [l.day, l.amount, l.text])).toEqual([['2026-12-27', 100_000, 'UPI, A'], ['2026-12-27', 100_000, 'UPI, A'], ['2026-12-28', -1_770, 'Charges']]);
    expect(new Set(lines.map((l) => l.id)).size).toBe(3);
    expect(skipped).toBe(1);
    expect(parseStatement(csv).lines.map((l) => l.id)).toEqual(lines.map((l) => l.id));
    expect(parseStatement('Date\tDescription\tAmount\tType\n01/12/2026\tX\t50\tDR').lines[0]!.amount).toBe(-5_000);
    expect(() => parseStatement('hello,world')).toThrow(/No heading row/);
  });

  it('matches each amount once, sums a day, and flags the rest', () => {
    const line = (id: string, day: string, amount: number) => ({ id, day, amount, text: id });
    const book = (id: string, day: string, amount: number) => ({ ...line(id, day, amount), references: [] });
    const r = matchBank(
      [line('a', '2026-12-10', 500), line('extra', '2026-12-10', 500), line('sum', '2026-12-12', 300), line('fee', '2026-12-20', -50)],
      [book('x', '2026-12-09', 500), book('p', '2026-12-11', 100), book('q', '2026-12-11', 200), book('fake', '2026-12-12', 900), book('new', '2026-12-19', 70), book('before', '2026-11-01', 1)],
    );
    expect(r.matched.map((m) => [m.bank.id, m.books.map((b) => b.id), m.how])).toEqual([['a', ['x'], 'amount'], ['sum', ['p', 'q'], 'day_total']]);
    expect([r.noBill, r.noEntry, r.notInBank, r.mayComeLater].map((l) => l.map((x) => x.id))).toEqual([['extra'], ['fee'], ['fake'], ['new']]);
  });

  it('takes UPI bills from the books', () => {
    sellForTest({ batchId: POLISH, payments: (t) => [{ mode: 'upi', amount: t, reference: 'UPI-QR' }] });
    sellForTest({ batchId: POLISH });
    expect(bankBookLines(books(), s().bills)).toEqual([expect.objectContaining({ amount: 24_900, day: today.to, references: [] })]);
  });
});

it('writes a Tally file that balances and survives odd names', () => {
  const p = s().saveParty({ kind: 'retailer', name: 'A & B <Shoes>', creditLimit: 1_000_000 }, OWNER);
  const twin = s().saveParty({ kind: 'vendor', name: 'A & B <Shoes>' }, OWNER);
  sellForTest({ batchId: POLISH, payments: (t) => [{ mode: 'credit', amount: t }], extra: { customerId: p.id } });
  s().recordMoney({ direction: 'out', mode: 'upi', amount: 100, account: 'creditors', partyId: twin.id, text: 'Paid', staffId: OWNER });
  saveEntry({ kind: 'deposit', mode: 'drawer', amount: 500, note: '' }, OWNER);
  const mine = books().filter((v) => ['sale', 'expense', 'payment'].includes(v.kind));
  const { vouchers, ledgers, count } = tallyFiles(mine, s().parties);
  expect(count).toBe(3);
  const amounts = [...vouchers.matchAll(/<AMOUNT>(-?\d+\.\d\d)<\/AMOUNT>/g)].map((m) => Math.round(Number(m[1]) * 100));
  expect(amounts.reduce((a, b) => a + b, 0)).toBe(0);
  expect(vouchers).toContain('<LEDGERNAME>A &amp; B &lt;Shoes&gt;</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>-249.00</AMOUNT>');
  expect(vouchers).toContain('VCHTYPE="Contra"');
  expect(ledgers).toContain('<LEDGER NAME="A &amp; B &lt;Shoes&gt; vendor" ACTION="Create">');
  // Every ledger that an entry uses is in the ledgers file, but for Cash.
  for (const [, name] of vouchers.matchAll(/<LEDGERNAME>(.*?)<\/LEDGERNAME>/g)) if (name !== 'Cash') expect(ledgers).toContain(`<NAME>${name}</NAME>`);
});

it('leaves a salary to the Staff page, which knows the month is paid', () => {
  const v = s().recordMoney({ direction: 'out', mode: 'upi', amount: 100, account: 'salary', text: 'Staff payment', staffId: OWNER, refId: 'run-1' });
  expect(() => reverseEntry(v.id, 'Wrong', OWNER)).toThrow(/Staff page/);
});
