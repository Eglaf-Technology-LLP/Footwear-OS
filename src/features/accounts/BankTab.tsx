import { useMemo, useState } from 'react';
import { Button, Stat } from '../../components/ui';
import { Card, Table, attempt, type Notify } from '../../components/kit';
import { useAccounts } from '../../data/accountsStore';
import { MATCH_DAYS, bankBookLines, matchBank, parseStatement } from '../../data/bankMatch';
import { useData } from '../../data/store';
import type { Voucher } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { Field, inputClass } from '../stockin/Field';

const day = (d: string) => <span className="whitespace-nowrap">{formatDate(`${d}T12:00:00`)}</span>;

export function BankTab({ notify, vouchers }: { notify: Notify; vouchers: readonly Voucher[] }) {
  const bills = useData((s) => s.bills);
  const { statement, addStatement, clearStatement } = useAccounts();
  const [text, setText] = useState('');
  const result = useMemo(() => matchBank(statement, bankBookLines(vouchers, bills)), [statement, vouchers, bills]);

  const read = (source: string) =>
    attempt(notify, () => {
      const { lines, skipped } = parseStatement(source);
      addStatement(lines);
      setText('');
      return `${lines.length} lines read${skipped ? `, ${skipped} other rows left out` : ''}`;
    });

  const plain = [
    { head: 'Date', cell: (r: { day: string }) => day(r.day) },
    { head: 'What', cell: (r: { text: string }) => <span className="block min-w-40 break-words">{r.text}</span> },
    { head: 'Amount', right: true, cell: (r: { amount: number }) => formatINR(r.amount) },
  ];

  return (
    <>
      <Card title="Bank statement">
        <p className="mb-2 text-xs text-slate-500">Download the statement as CSV from net banking, or copy the rows with their headings from Excel. It stays on this device.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Choose a CSV file">
            <input
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className={inputClass}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                if (file.size > 5_000_000) notify('This file is too big for a bank statement', 'error');
                else void file.text().then(read, () => notify('This file could not be opened', 'error'));
              }}
            />
          </Field>
          <Field label="Or paste the rows here">
            <textarea className={inputClass} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button tone="primary" disabled={!text.trim()} onClick={() => read(text)}>Match pasted rows</Button>
          {statement.length > 0 ? <Button onClick={() => window.confirm('Remove the bank lines read so far? The accounts do not change.') && clearStatement()}>Remove bank lines</Button> : null}
        </div>
      </Card>

      {statement.length > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Matched" value={String(result.matched.length)} tone="good" />
            <Stat label="Money with no bill" value={String(result.noBill.length)} {...(result.noBill.length ? { tone: 'bad' as const } : {})} />
            <Stat label="Paid, not in accounts" value={String(result.noEntry.length)} {...(result.noEntry.length ? { tone: 'bad' as const } : {})} />
            <Stat label="Not seen in bank" value={String(result.notInBank.length)} {...(result.notInBank.length ? { tone: 'bad' as const } : {})} />
          </div>
          <Card title="Money came, but no bill or receipt has this amount">
            <p className="mb-2 text-xs text-slate-500">A sale may have been made without a bill, or a customer paid udhaar. Find out, then enter it.</p>
            <Table rows={result.noBill} keyOf={(r) => r.id} empty="None." columns={plain} />
          </Card>
          <Card title="Bill says UPI or card, but the bank does not show it">
            <p className="mb-2 text-xs text-slate-500">Check that the payment really came. A false "payment done" screen is a common trick.</p>
            <Table rows={result.notInBank} keyOf={(r) => r.id} empty="None." columns={plain} />
          </Card>
          <Card title="Money left the bank, but it is not in the accounts">
            <p className="mb-2 text-xs text-slate-500">Bank charges, EMI or a payment nobody entered. Add it under New entry.</p>
            <Table rows={result.noEntry} keyOf={(r) => r.id} empty="None." columns={plain} />
          </Card>
          {result.mayComeLater.length > 0 ? (
            <Card title="Too new to say">
              <p className="mb-2 text-xs text-slate-500">Within {MATCH_DAYS} days of the end of the statement. The money may still come.</p>
              <Table rows={result.mayComeLater} keyOf={(r) => r.id} empty="None." columns={plain} />
            </Card>
          ) : null}
          <Card title="Matched">
            <p className="mb-2 text-xs text-slate-500">Matched by amount within {MATCH_DAYS} days, so two equal payments may be swapped.</p>
            <Table
              rows={result.matched}
              keyOf={(r) => r.bank.id}
              empty="None."
              columns={[
                { head: 'Bank date', cell: (r) => day(r.bank.day) },
                { head: 'Bank', cell: (r) => <span className="block min-w-32 break-words">{r.bank.text}</span> },
                { head: 'Accounts', cell: (r) => (r.how === 'day_total' ? `${r.books.length} payments of one day together` : r.books[0]?.text) },
                { head: 'Amount', right: true, cell: (r) => formatINR(r.bank.amount) },
              ]}
            />
          </Card>
        </>
      ) : null}
    </>
  );
}
