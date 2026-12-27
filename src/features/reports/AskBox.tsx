import { useState } from 'react';
import { Button } from '../../components/ui';
import { Card } from '../../components/kit';
import { EXAMPLE_QUESTIONS, answer, understand } from '../../data/questions';
import { quickPeriod } from '../../data/period';
import { useData } from '../../data/store';
import type { StaffRole } from '../../domain/pricing';
import { Loaded, usePapers } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';

export function AskBox({ role }: { role: StaffRole }) {
  const data = useData();
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const u = asked ? understand(asked, data) : null;
  const view = usePapers(u?.ok ? quickPeriod(u.period) : null);
  return (
    <Card title="Ask a question" className="max-w-2xl">
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setAsked(text.trim());
        }}
      >
        <Field label="In Hindi, Hinglish or English" className="flex-1">
          <input className={inputClass} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="Priya ne is mahine kitna discount diya" />
        </Field>
        <Button type="submit" tone="primary" disabled={!text.trim()}>Ask</Button>
      </form>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLE_QUESTIONS.map((q) => (
          <button key={q} type="button" onClick={() => { setText(q); setAsked(q); }} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-200">{q}</button>
        ))}
      </div>
      <div aria-live="polite">
        {u && !u.ok ? <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Not understood. {u.reason}</p> : null}
        {u?.ok ? (
          <Loaded view={view}>
            {(papers) => {
              const a = answer(u, papers, role);
              return (
                <div className="mt-4 rounded-xl bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Understood as: {a.understood}</p>
                  <ul className="mt-1 space-y-0.5 text-sm">{a.lines.map((l, i) => <li key={i} className={i === 0 ? 'text-base font-semibold' : ''}>{l}</li>)}</ul>
                </div>
              );
            }}
          </Loaded>
        ) : null}
      </div>
      <p className="mt-3 text-xs text-slate-500">This matches words by fixed rules, so it knows only questions about sale, bills, discount, returns, cancelled bills, best sellers, stock, finished sizes, udhaar, cash, UPI, expenses and profit.</p>
    </Card>
  );
}
