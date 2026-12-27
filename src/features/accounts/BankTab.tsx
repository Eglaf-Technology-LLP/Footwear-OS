import { useMemo, useState } from 'react';
import { Button, Stat } from '../../components/ui';
import { Card, Table, attempt, useChange, type Notify } from '../../components/kit';
import { useAccounts } from '../../data/accountsStore';
import { MATCH_DAYS, bankBookLines, matchBank, parseStatement, type StatementLine } from '../../data/bankMatch';
import { LIVE } from '../../data/mode';
import { addDays, type Period } from '../../data/period';
import { useData } from '../../data/store';
import type { Voucher } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { addBankLines, clearBankLines } from '../../live/actions/money';
import type { BookEntry } from '../../live/papers';
import { Loaded, useBooks } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';

const day = (d: string) => <span className="whitespace-nowrap">{formatDate(`${d}T12:00:00`)}</span>;

/** Every book entry that can belong to a line of the statement. */
function periodOf(statement: readonly { day: string }[]): Period | null {
  const days = statement.map((s) => s.day).sort();
  return days[0] ? { from: addDays(days[0], -MATCH_DAYS), to: addDays(days.at(-1)!, 1) } : null;
}

export function BankTab({ notify }: { notify: Notify }) {
  const { statement, addStatement, clearStatement } = useAccounts();
  const [text, setText] = useState('');
  const from = statement[0]?.day;
  const to = statement.at(-1)?.day;
  const period = useMemo(() => periodOf(statement), [from, to]);
  const view = useBooks(period);
  const { busy, run } = useChange(notify);

  const read = (source: string) => {
    if (LIVE) {
      return void run(async () => {
        const { lines, skipped } = parseStatement(source);
        const added = await addBankLines(lines);
        setText('');
        return `${lines.length} lines read, ${added} new${skipped ? `, ${skipped} other rows left out` : ''}`;
      });
    }
    attempt(notify, () => {
      const { lines, skipped } = parseStatement(source);
      addStatement(lines);
      setText('');
      return `${lines.length} lines read${skipped ? `, ${skipped} other rows left out` : ''}`;
    });
  };
  const clear = () => {
    if (!window.confirm('Remove the bank lines read so far? The accounts do not change.')) return;
    if (LIVE) {
      void run(async () => {
        await clearBankLines();
        return 'Bank lines removed';
      });
    } else clearStatement();
  };

  return (
    <>
      <Card title="Bank statement">
        <p className="mb-2 text-xs text-slate-500">Download the statement as CSV from net banking, or copy the rows with their headings from Excel. {LIVE ? 'It is kept with the shop on the server.' : 'It stays on this device.'}</p>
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
          <Button tone="primary" disabled={busy || !text.trim()} onClick={() => read(text)}>Match pasted rows</Button>
          {statement.length > 0 ? <Button disabled={busy} onClick={clear}>Remove bank lines</Button> : null}
        </div>
      </Card>

      {statement.length > 0 ? <Loaded view={view}>{(vouchers) => <Matches statement={statement} vouchers={vouchers} />}</Loaded> : null}
    </>
  );
}

function Matches({ statement, vouchers }: { statement: readonly StatementLine[]; vouchers: readonly Voucher[] }) {
  const inBrowser = useData((s) => s.bills);
  const result = useMemo(() => {
    // Live, the bank's number for a UPI payment comes with the entry, because an old bill is not on this device.
    const bills = LIVE
      ? (vouchers as readonly BookEntry[]).filter((v) => v.references.length > 0).map((v) => ({ id: v.refId ?? v.id, payments: v.references.map((reference) => ({ reference })) }))
      : inBrowser;
    return matchBank(statement, bankBookLines(vouchers, bills));
  }, [statement, vouchers, inBrowser]);
  const plain = [
    { head: 'Date', cell: (r: { day: string }) => day(r.day) },
    { head: 'What', cell: (r: { text: string }) => <span className="block min-w-40 break-words">{r.text}</span> },
    { head: 'Amount', right: true, cell: (r: { amount: number }) => formatINR(r.amount) },
  ];

  return (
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
  );
}
