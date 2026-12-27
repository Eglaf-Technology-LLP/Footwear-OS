import { useMemo, useState } from 'react';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Card, attempt, useChange } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import type { Heads } from '../../data/gst';
import { allHeads, changedRows, checks3b, formRows, gstr3b, keptReturn, moneyToPay, NOTHING_TYPED, payRows, type FormRow, type Gstr3b, type PayRow, type Typed } from '../../data/gstBooks';
import { useGstDesk } from '../../data/gstDemo';
import { LIVE } from '../../data/mode';
import { localDay, parseRupees } from '../../data/purchase';
import { formatINR } from '../../domain/money';
import { formatDateTime, nowIso } from '../../lib/util';
import * as live from '../../live/actions/gst';
import { Checks, HeadInputs, monthName, textOf, useSubtitle, type GstDesk, type HeadText } from './parts';

type Boxes = Record<keyof Typed, HeadText>;
const LINES: { id: keyof Typed; label: string; hint: string }[] = [
  { id: 'hold', label: 'Credit held back for now', hint: '4 (B)(2): for example a bill that is not in GSTR-2B, or not paid for 180 days' },
  { id: 'reclaim', label: 'Credit held back earlier, taken now', hint: '4 (A)(5) and 4 (D)(1)' },
  { id: 'blocked', label: 'More credit lost for good', hint: '4 (B)(1): for example GST on pairs lost or given free' },
  { id: 'interest', label: 'Interest', hint: 'From the portal. Paid in money' },
  { id: 'lateFee', label: 'Late fee', hint: 'From the portal. There is none on IGST' },
];
const boxesOf = (t: Typed): Boxes => ({ hold: textOf(t.hold), reclaim: textOf(t.reclaim), blocked: textOf(t.blocked), interest: textOf(t.interest), lateFee: textOf(t.lateFee) });

/** Null while something typed is not an amount. */
function typedOf(b: Boxes): Typed | null {
  const heads = (h: HeadText): Heads | null => {
    const [igst, cgst, sgst] = [h.igst, h.cgst, h.sgst].map((s) => (s.trim() === '' ? 0 : parseRupees(s)));
    return igst == null || cgst == null || sgst == null || igst < 0 || cgst < 0 || sgst < 0 ? null : { igst, cgst, sgst };
  };
  const [hold, reclaim, blocked, interest, fee] = [heads(b.hold), heads(b.reclaim), heads(b.blocked), heads(b.interest), heads(b.lateFee)];
  return hold && reclaim && blocked && interest && fee ? { hold, reclaim, blocked, interest, lateFee: { cgst: fee.cgst, sgst: fee.sgst } } : null;
}

const FORM: ReportColumn<FormRow>[] = [
  { head: 'Table', value: (x) => x.part },
  { head: 'What', value: (x) => x.what },
  { head: 'Taxable', kind: 'money', value: (x) => x.taxable },
  { head: 'IGST', kind: 'money', value: (x) => x.igst },
  { head: 'CGST', kind: 'money', value: (x) => x.cgst },
  { head: 'SGST', kind: 'money', value: (x) => x.sgst },
];
const PAY: ReportColumn<PayRow>[] = [
  { head: 'Tax', value: (x) => x.head },
  { head: 'To pay', kind: 'money', total: true, value: (x) => x.due },
  { head: 'By IGST credit', kind: 'money', total: true, value: (x) => x.byIgst },
  { head: 'By CGST credit', kind: 'money', total: true, value: (x) => x.byCgst },
  { head: 'By SGST credit', kind: 'money', total: true, value: (x) => x.bySgst },
  { head: 'In money', kind: 'money', total: true, value: (x) => x.cash },
  { head: 'Interest', kind: 'money', total: true, value: (x) => x.interest },
  { head: 'Late fee', kind: 'money', total: true, value: (x) => x.lateFee },
];

export function Gst3bTab({ desk }: { desk: GstDesk }) {
  const { p, r, month, notify } = desk;
  const kept = keptReturn(p, r, month);
  // Boxes start from what was kept. Another month or a newer kept return starts them again.
  return <Form key={`${r.key}|${month}|${kept?.saved_at ?? ''}`} desk={desk} kept={kept} notify={notify} />;
}

function Form({ desk, kept }: { desk: GstDesk; kept: ReturnType<typeof keptReturn>; notify: GstDesk['notify'] }) {
  const { p, r, rows, chain, g, month, many, notify } = desk;
  const [boxes, setBoxes] = useState(() => boxesOf(kept?.figures.typed ?? NOTHING_TYPED));
  const { busy, run } = useChange(notify);
  const about = useSubtitle(r, month);
  const typed = typedOf(boxes);
  const r3: Gstr3b = useMemo(() => gstr3b(g, rows, r, chain.opening, typed ?? NOTHING_TYPED), [g, rows, r, chain, JSON.stringify(typed)]);
  const checks = checks3b(r3, p, r, rows, many);
  const changes = kept ? changedRows(kept.figures, r3) : [];
  const over = month < localDay().slice(0, 7);
  const locked = p.closed !== null && month <= p.closed && kept !== undefined;
  const keep = () => {
    if (LIVE) return void run(async () => { await live.keepReturn(r.firmIds[0]!, r3); return 'Return kept'; });
    attempt(notify, () => {
      const others = useGstDesk.getState().returns.filter((x) => x !== kept);
      useGstDesk.setState({ returns: [...others, { firm_id: r.firmIds[0]!, month, figures: r3, saved_at: nowIso() }] });
      return 'Return kept';
    });
  };
  const left = allHeads(r3.left);

  return (
    <>
      <Checks title="Look at these before filing" list={checks} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="GST on sales" value={formatINR(allHeads(r3.outward))} hint="3.1 (a)" />
        <Stat label="Credit from before" value={formatINR(allHeads(r3.opening))} hint={chain.typedOpening ? 'From the credit you entered' : chain.since ? `Counted from ${monthName(chain.since)}` : 'None'} />
        <Stat label="Credit of this month" value={formatINR(allHeads(r3.credit.net))} hint="4 (C)" />
        <Stat label="To pay in money" value={formatINR(moneyToPay(r3))} hint={left ? `Credit left ${formatINR(left)}` : 'No credit left'} />
      </div>
      {chain.typedOpening ? null : (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          No starting credit is entered. If the credit ledger on the portal had credit before you began here, enter it once under "Dates and setup".
        </p>
      )}
      {kept ? (
        <div role="status" className={`rounded-xl p-3 text-sm ${changes.length ? 'bg-rose-50 text-rose-900' : 'bg-emerald-50 text-emerald-900'}`}>
          Kept as filed on {formatDateTime(kept.saved_at)}. {changes.length ? `These lines are not the same any more: ${changes.join('; ')}. Your CA must correct it in a later return.` : 'The books still say the same.'}
        </div>
      ) : null}
      <ReportTable title="GSTR-3B" subtitle={about} file={`gstr3b-${r.gstin}-${month}`} rows={formRows(r3)} columns={FORM} keyOf={(x) => x.part + x.what} />
      <Card title="Only you or your CA know these">
        <div className="space-y-2">
          {LINES.map((l) => <HeadInputs key={l.id} label={l.label} hint={l.hint} value={boxes[l.id]} noIgst={l.id === 'lateFee'} onChange={(v) => setBoxes({ ...boxes, [l.id]: v })} />)}
        </div>
        {typed ? null : <p role="alert" className="mt-2 text-sm text-rose-700">One of these is not a valid amount, so none of them is counted.</p>}
      </Card>
      <ReportTable title="Payment of tax (6.1)" subtitle={about} file={`gstr3b-payment-${r.gstin}-${month}`} rows={payRows(r3)} columns={PAY} keyOf={(x) => x.head} />
      <Card title="After filing">
        <p className="mb-2 text-sm text-slate-600">
          Keep the figures as they were filed. The credit left then goes to the next month, and you are told if the books of this month change later. Enter the money itself in Accounts as "GST paid to government", without interest and late fee: those are other expenses.
        </p>
        <Button tone="primary" disabled={busy || !typed || !over || locked} onClick={keep}>{kept ? 'Keep these figures instead' : 'Keep this return as filed'}</Button>
        {over ? null : <p className="mt-2 text-xs text-slate-500">This month is not over.</p>}
        {locked ? <p className="mt-2 text-xs text-slate-500">This month is closed, so its return stays as it is.</p> : null}
      </Card>
      <ul className="list-disc space-y-1 pl-5 text-xs text-slate-500">
        <li>This is one month. A shop that files every three months adds its three months.</li>
        <li>Credit is counted in the month the bill went into the books. Your CA must compare it with GSTR-2B before it is claimed.</li>
        <li>3.2 leaves out sales to composition shops and UIN holders, which are not marked here. The portal fills 3.2 from GSTR-1.</li>
        <li>5 has only bills of vendors with a GSTIN and no GST on them. CA to confirm.</li>
        <li>There is no JSON for GSTR-3B, because its format is not published. Type the figures on the portal.</li>
      </ul>
    </>
  );
}
