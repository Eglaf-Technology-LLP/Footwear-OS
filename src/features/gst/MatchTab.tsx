import { useState } from 'react';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Card, useChange } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import { matchOfMonth, match2b, parse2b, TOLERANCE, type MatchRow, type MatchState, type TwoBFile } from '../../data/gst2b';
import { allHeads } from '../../data/gstBooks';
import { useGstDesk } from '../../data/gstDemo';
import { LIVE } from '../../data/mode';
import { commitModule } from '../../data/moneyRules';
import { shiftMonth } from '../../data/period';
import { formatINR } from '../../domain/money';
import { formatDateTime, nowIso, uid } from '../../lib/util';
import * as live from '../../live/actions/gst';
import { use2bFiles } from '../../live/gstPapers';
import { Loaded } from '../../live/period';
import { inputClass } from '../stockin/Field';
import { Checks, monthName, useSubtitle, type GstDesk } from './parts';

const STATE_TEXT: Record<MatchState, string> = { matched: 'Matched', differs: 'Differs', only_2b: 'Only in GSTR-2B', only_books: 'Only in our books' };
const ORDER: MatchState[] = ['only_books', 'only_2b', 'differs', 'matched'];

export function MatchTab({ desk }: { desk: GstDesk }) {
  const view = use2bFiles(desk.month);
  return <Loaded view={view}>{(files) => <Match desk={desk} files={files} />}</Loaded>;
}

function Match({ desk, files }: { desk: GstDesk; files: readonly TwoBFile[] }) {
  const { r, month, rows, notify } = desk;
  const { busy, run } = useChange(notify);
  const [only, setOnly] = useState<MatchState | ''>('');
  const about = useSubtitle(r, month);
  const mine = files.filter((f) => f.gstin === r.gstin);
  const file = mine.find((f) => f.month === month);
  const all = match2b(mine, rows, r);
  const shown = matchOfMonth(all, month);
  const free = all.filter((x) => x.state === 'only_books');
  const first = mine.map((f) => f.month).sort()[0];
  const missing: string[] = [];
  for (let m = first; m && m < month; m = shiftMonth(m, 1)) if (!mine.some((f) => f.month === m)) missing.push(monthName(m));

  const read = (chosen: File | undefined) => {
    if (!chosen) return;
    void run(async () => {
      const parsed = { ...parse2b(await chosen.text(), r.gstin), file_name: chosen.name };
      if (LIVE) await live.save2b(r.firmIds[0]!, parsed);
      else {
        const old = useGstDesk.getState().files;
        const was = old.find((f) => f.gstin === parsed.gstin && f.month === parsed.month);
        const keys = new Set(parsed.lines.map((l) => l.key));
        const links = Object.fromEntries(Object.entries(was?.links ?? {}).filter(([k]) => keys.has(k)));
        commitModule(useGstDesk, { files: [...old.filter((f) => f !== was), { ...parsed, id: was?.id ?? uid(), links, saved_at: nowIso() }] });
      }
      return parsed.month === month ? `${parsed.lines.length} lines read` : `${parsed.lines.length} lines read. This file is of ${monthName(parsed.month)}; choose that month above.`;
    });
  };
  const link = (x: MatchRow, billId: string | null) =>
    void run(async () => {
      const { file: f, line } = x;
      if (!f || !line) return '';
      if (LIVE) await live.link2b(f.id, line.key, billId);
      else {
        const { [line.key]: _old, ...others } = f.links;
        commitModule(useGstDesk, { files: useGstDesk.getState().files.map((y) => (y.id === f.id ? { ...y, links: billId ? { ...others, [line.key]: billId } : others } : y)) });
      }
      return billId ? 'Put together' : 'Taken apart';
    });

  const columns: ReportColumn<MatchRow>[] = [
    { head: 'Result', value: (x) => STATE_TEXT[x.state], show: (x) => <><b>{STATE_TEXT[x.state]}</b><span className="block min-w-40 text-xs text-slate-500">{x.why}</span></> },
    { head: 'Vendor', value: (x) => x.ours?.name ?? x.line?.name },
    { head: 'GSTIN', value: (x) => x.line?.gstin ?? x.ours?.gstin },
    { head: 'Number in 2B', value: (x) => (x.line ? `${x.line.doc === 'credit_note' ? 'Credit note ' : x.line.doc === 'debit_note' ? 'Debit note ' : ''}${x.line.no}` : '') },
    { head: 'Date in 2B', kind: 'date', value: (x) => x.line?.day },
    { head: 'Our number', value: (x) => x.ours?.no },
    { head: 'Our date', kind: 'date', value: (x) => x.ours?.day },
    { head: 'Taxable in 2B', kind: 'money', total: true, value: (x) => (x.line ? (x.line.doc === 'credit_note' ? -1 : 1) * x.line.taxable : null) },
    { head: 'GST in 2B', kind: 'money', total: true, value: (x) => (x.line ? (x.line.doc === 'credit_note' ? -1 : 1) * allHeads(x.line) : null) },
    { head: 'Our taxable', kind: 'money', total: true, value: (x) => x.ours?.taxable },
    { head: 'Our GST', kind: 'money', total: true, value: (x) => (x.ours ? allHeads(x.ours) : null) },
    { head: 'GST at stake', kind: 'money', value: (x) => x.atStake },
    {
      head: 'Same bill?', value: (x) => (x.linked ? 'Said by you' : ''),
      show: (x) => {
        if (x.linked) return <Button disabled={busy} onClick={() => link(x, null)}>Take apart</Button>;
        const options = x.state === 'only_2b' ? free.filter((f) => f.ours!.gstin === x.line!.gstin && f.ours!.note === (x.line!.doc === 'credit_note')) : [];
        if (options.length === 0) return null;
        return (
          <select aria-label={`Our bill for ${x.line!.no}`} disabled={busy} className={`${inputClass} !w-40`} value="" onChange={(e) => e.target.value && link(x, e.target.value)}>
            <option value="">It is our bill…</option>
            {options.map((f) => <option key={f.key} value={f.ours!.id}>{f.ours!.no || f.ours!.day}, {formatINR(allHeads(f.ours!))}</option>)}
          </select>
        );
      },
    },
  ];
  const sum = (s: MatchState) => shown.filter((x) => x.state === s);

  return (
    <>
      <Card title={`GSTR-2B of ${monthName(month)}`}>
        <p className="mb-2 text-sm text-slate-600">
          On the GST portal open GSTR-2B and download the JSON file (not the Excel). Unzip it if it is a zip. The portal makes GSTR-2B on the 14th of the next month.
        </p>
        <p className="mb-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
          This reader follows the known format, but a real file of the portal has not been tried yet. Compare the totals with the portal the first time.
        </p>
        <input type="file" accept=".json,application/json" aria-label="GSTR-2B file" disabled={busy || !r.gstin} className="text-sm" onChange={(e) => { read(e.target.files?.[0]); e.target.value = ''; }} />
        {file ? <p className="mt-2 text-sm">{file.file_name}: {file.lines.length} lines, made on {file.made_on ?? 'an unknown day'}, read {formatDateTime(file.saved_at)}.</p> : <p className="mt-2 text-sm text-slate-600">No file of this month yet.</p>}
      </Card>
      <Checks title="About this file" list={[...(file?.warnings ?? []), ...(missing.length ? [`No GSTR-2B file here for ${missing.join(', ')}. Bills in it show as "Only in our books".`] : [])]} />
      {shown.length > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ORDER.map((s) => <Stat key={s} label={STATE_TEXT[s]} value={String(sum(s).length)} hint={s === 'matched' ? 'Nothing to do' : `GST at stake ${formatINR(sum(s).reduce((a, x) => a + Math.abs(x.atStake), 0))}`} />)}
          </div>
          <ReportTable title="GSTR-2B match" subtitle={about} file={`gstr2b-match-${r.gstin}-${month}`} rows={shown.filter((x) => !only || x.state === only)} columns={columns} keyOf={(x) => `${x.file?.id ?? ''}${x.key}`}>
            <select aria-label="Show" className={`${inputClass} !w-auto`} value={only} onChange={(e) => setOnly(e.target.value as MatchState | '')}>
              <option value="">All</option>
              {ORDER.map((s) => <option key={s} value={s}>{STATE_TEXT[s]}</option>)}
            </select>
          </ReportTable>
          <p className="text-sm text-slate-600">
            Matched by GSTIN and number, or by GSTIN, amounts and nearby date when only one bill fits. Up to {formatINR(TOLERANCE)} of difference is allowed. Credit on a bill that is only in our books must not be claimed yet: hold it back in GSTR-3B and ask the vendor to report it.
          </p>
        </>
      ) : null}
    </>
  );
}
