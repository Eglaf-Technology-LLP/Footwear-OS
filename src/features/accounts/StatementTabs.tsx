import type { ReactNode } from 'react';
import { Card, Table } from '../../components/kit';
import { balanceSheet, profitAndLoss, trialBalance } from '../../data/accounts';
import type { Period } from '../../data/period';
import { ACCOUNTS, type Voucher } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';

interface Books {
  vouchers: readonly Voucher[];
  period: Period;
}

const day = (d: string) => formatDate(`${d}T12:00:00`);
const only = (n: number) => (n ? formatINR(n) : '');

function Row({ label, amount, strong }: { label: ReactNode; amount: number; strong?: boolean }) {
  return (
    <div className={`num flex justify-between gap-4 py-1.5 text-sm ${strong ? 'border-t border-slate-300 font-semibold' : ''}`}>
      <span>{label}</span>
      <span className="whitespace-nowrap">{formatINR(amount)}</span>
    </div>
  );
}

export function TrialTab({ vouchers, period }: Books) {
  const rows = trialBalance(vouchers, period).filter((r) => r.opening || r.debit || r.credit);
  const sum = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + pick(r), 0);
  const total = { account: null, opening: 0, debit: sum((r) => r.debit), credit: sum((r) => r.credit), closing: 0 };
  const dr = sum((r) => Math.max(0, r.closing));
  const cr = sum((r) => Math.max(0, -r.closing));
  return (
    <>
      <Table
        rows={[...rows, total]}
        keyOf={(r) => r.account ?? 'total'}
        empty="Nothing yet."
        columns={[
          { head: 'Account', cell: (r) => (r.account ? ACCOUNTS[r.account].name : <b>Total</b>) },
          { head: 'At the start', right: true, cell: (r) => (r.opening ? <span className="whitespace-nowrap">{`${formatINR(Math.abs(r.opening))} ${r.opening > 0 ? 'Dr' : 'Cr'}`}</span> : '') },
          { head: 'Debit', right: true, cell: (r) => only(r.debit) },
          { head: 'Credit', right: true, cell: (r) => only(r.credit) },
          { head: 'End, debit', right: true, cell: (r) => (r.account ? only(Math.max(0, r.closing)) : <b>{formatINR(dr)}</b>) },
          { head: 'End, credit', right: true, cell: (r) => (r.account ? only(Math.max(0, -r.closing)) : <b>{formatINR(cr)}</b>) },
        ]}
      />
      <p className="text-sm text-slate-600">{dr === cr ? 'Both sides are equal.' : 'The two sides differ. Tell the person who looks after this app.'}</p>
    </>
  );
}

export function ProfitTab({ vouchers, period }: Books) {
  const pl = profitAndLoss(vouchers, period);
  return (
    <Card title={`Profit and loss, ${day(period.from)} to ${day(period.to)}`} className="max-w-xl">
      {pl.income.map((r) => <Row key={r.account} label={r.account === 'sales' ? 'Sales without GST, less returns' : ACCOUNTS[r.account].name} amount={r.amount} />)}
      <Row label="Less: cost of pairs sold" amount={-pl.costOfPairs} />
      <Row strong label="Gross profit" amount={pl.grossProfit} />
      {pl.expenses.map((r) => <Row key={r.account} label={`Less: ${ACCOUNTS[r.account].name.toLowerCase()}`} amount={-r.amount} />)}
      <Row strong label={pl.netProfit < 0 ? 'Loss' : 'Net profit'} amount={pl.netProfit} />
      <p className="mt-2 text-xs text-slate-500">Wear of furniture and machines and income tax are not counted. Your CA adds them.</p>
    </Card>
  );
}

export function BalanceTab({ vouchers, period }: Books) {
  const b = balanceSheet(vouchers, period);
  return (
    <>
      <p className="text-sm text-slate-600">As on {day(period.to)}. A minus shows an account standing the other way round, for example a vendor paid in advance.</p>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Card title="What the business has">
          {b.assets.map((r) => <Row key={r.account} label={ACCOUNTS[r.account].name} amount={r.amount} />)}
          <Row strong label="Total" amount={b.totalAssets} />
        </Card>
        <Card title="Where it came from">
          {b.liabilities.map((r) => <Row key={r.account} label={ACCOUNTS[r.account].name} amount={r.amount} />)}
          <Row label={`Profit before ${day(period.from)}`} amount={b.earlierProfit} />
          <Row label="Profit in this period" amount={b.periodProfit} />
          <Row strong label="Total" amount={b.totalLiabilities} />
        </Card>
      </div>
      <p className="text-sm text-slate-600">{b.totalAssets === b.totalLiabilities ? 'Both sides are equal.' : 'The two sides differ. Tell the person who looks after this app.'}</p>
    </>
  );
}
