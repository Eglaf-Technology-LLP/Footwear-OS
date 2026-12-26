import { PAY_LABEL, type Pay, type PayHow } from '../../data/moneyRules';
import { parseRupees } from '../../data/purchase';
import type { StatementRow } from '../../domain/ageing';
import { formatINR, type Paise } from '../../domain/money';
import { downloadFile, toCsv } from '../../components/kit';
import { Button } from '../../components/ui';
import { formatDate } from '../../lib/util';
import { Field, inputClass } from '../stockin/Field';

/** How money is paid or received, with a reference where a bank gives one. */
export function PayPicker({ value, onChange, hows = ['cash', 'home', 'upi', 'bank'], label = 'Paid by' }: { value: Pay; onChange: (p: Pay) => void; hows?: readonly PayHow[]; label?: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={label}>
        <select className={inputClass} value={value.how} onChange={(e) => onChange({ ...value, how: e.target.value as PayHow })}>
          {hows.map((h) => (
            <option key={h} value={h}>
              {PAY_LABEL[h]}
            </option>
          ))}
        </select>
      </Field>
      {value.how === 'upi' || value.how === 'bank' || value.how === 'card' ? (
        <Field label={value.how === 'bank' ? 'Bank reference or cheque number' : 'Reference (optional)'}>
          <input className={inputClass} value={value.reference ?? ''} onChange={(e) => onChange({ ...value, reference: e.target.value })} />
        </Field>
      ) : null}
    </div>
  );
}

/** An amount someone typed; empty means nothing. */
export function amountOf(text: string, label: string): Paise {
  if (text.trim() === '') return 0;
  const p = parseRupees(text);
  if (p === null) throw new Error(`${label} is not a valid amount`);
  return p;
}

export const rupeeText = (p: Paise): string => (p === 0 ? '' : String(p / 100));

export const countOf = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export function balanceText(p: Paise): string {
  return p === 0 ? 'Clear' : p > 0 ? `They owe us ${formatINR(p)}` : `We owe ${formatINR(-p)}`;
}

/** Newest first on screen; the balance is still counted from the oldest. */
export function StatementTable({ rows, name }: { rows: readonly StatementRow[]; name: string }) {
  return (
    <section aria-label={`Statement of ${name}`}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-700">Statement</h3>
        <Button
          tone="ghost"
          className="py-1"
          disabled={rows.length === 0}
          onClick={() =>
            downloadFile(`statement-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`, toCsv([
              ['Date', 'Entry', 'Paid or returned', 'Bill or wages', 'We owe'],
              ...rows.map((r) => [formatDate(r.at), r.text, r.debit / 100, r.credit / 100, -r.balance / 100]),
            ]))
          }
        >
          Download (CSV)
        </Button>
      </div>
      {rows.length === 0 ? <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">No entries yet.</p> : null}
      <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200 empty:hidden">
        {[...rows].reverse().map((r) => (
          <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="block break-words">{r.text}</span>
              <span className="text-xs text-slate-500">{formatDate(r.at)}</span>
            </span>
            <span className="num shrink-0 text-right">
              <span className={`block font-medium ${r.debit ? 'text-emerald-700' : ''}`}>{r.debit ? `Paid ${formatINR(r.debit)}` : formatINR(r.credit)}</span>
              <span className="text-xs text-slate-500">{balanceText(r.balance)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
