import { useState } from 'react';
import { Card, Table, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button } from '../../components/ui';
import { closeMonth, reopenMonth } from '../../data/expenseBills';
import type { GstPapers } from '../../data/gstBooks';
import { LIVE } from '../../data/mode';
import { shiftMonth } from '../../data/period';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { formatDateTime } from '../../lib/util';
import * as live from '../../live/actions/gst';
import { useGstPapers } from '../../live/gstPapers';
import { Loaded } from '../../live/period';
import { monthName } from '../gst/parts';
import { Field, inputClass } from '../stockin/Field';

export function CloseTab({ notify }: { notify: Notify }) {
  const view = useGstPapers(localDay().slice(0, 7));
  return <Loaded view={view}>{(p) => <Close key={p.closed ?? ''} p={p} notify={notify} />}</Loaded>;
}

function Close({ p, notify }: { p: GstPapers; notify: Notify }) {
  const me = useMe();
  const staff = useData((s) => s.staff);
  const last = shiftMonth(localDay().slice(0, 7), -1);
  const [month, setMonth] = useState(last);
  const [sure, setSure] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, run } = useChange(notify);
  const act = (work: () => Promise<void>, demo: () => void, said: string) => {
    if (LIVE) void run(async () => { await work(); return said; });
    else attempt(notify, () => { demo(); return said; });
  };
  return (
    <>
      <Card title="Close a month">
        <p className="mb-2 text-sm">{p.closed ? <>Closed up to the end of <b>{monthName(p.closed)}</b>.</> : 'No month is closed yet.'}</p>
        <p className="mb-3 text-sm text-slate-600">
          Close a month when its GST returns are filed. After that nobody can add, reverse or cancel anything dated in it or before it. A bill made at a counter without internet is still taken, on its own day, because the sale happened; it is listed below and on the GST page.
        </p>
        {!p.closed || p.closed < last ? (
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Close up to the end of"><input type="month" className={inputClass} value={month} max={last} min={p.closed ? shiftMonth(p.closed, 1) : undefined} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
            <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> All counters are online and have sent their bills</label>
            <Button tone="primary" disabled={busy || !sure} onClick={() => act(() => live.closeMonth(month), () => closeMonth(month, me.id), `${monthName(month)} is closed`)}>Close month</Button>
          </div>
        ) : <p className="text-sm text-slate-600">The next month can be closed when it is over.</p>}
      </Card>
      {p.closed ? (
        <Card title={`Open ${monthName(p.closed)} again`}>
          <p className="mb-2 text-sm text-slate-600">Only if your CA asks for it. What changes then must also be corrected in the next return.</p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Reason" className="w-72"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button tone="danger" disabled={busy || reason.trim().length < 3} onClick={() => act(() => live.reopenMonth(p.closed!, reason), () => reopenMonth(p.closed!, reason, me.id), `${monthName(p.closed!)} is open again`)}>Open again</Button>
          </div>
        </Card>
      ) : null}
      {p.late.length > 0 ? (
        <Card title="Came after the month was closed">
          <Table rows={p.late} keyOf={(x) => x.id} empty="" columns={[
            { head: 'What', cell: (x) => (x.kind === 'bill' ? `Bill ${x.text}` : `Counter cash: ${x.text}`) },
            { head: 'Its day', cell: (x) => formatDateTime(x.at) },
            { head: 'Came', cell: (x) => formatDateTime(x.came_at) },
            { head: 'Total', right: true, cell: (x) => formatINR(x.total) },
            { head: 'GST', right: true, cell: (x) => formatINR(x.cgst + x.sgst + x.igst) },
          ]} />
          <p className="mt-2 text-sm text-slate-600">The GST of these bills was not in the return of their month. Tell your CA.</p>
        </Card>
      ) : null}
      <Table rows={p.closings} keyOf={(x) => x.closed_at} empty="No month was closed yet." columns={[
        { head: 'Month', cell: (x) => monthName(x.month) },
        { head: 'Closed', cell: (x) => `${formatDateTime(x.closed_at)}, ${staff.find((s) => s.id === x.closed_by)?.name ?? ''}` },
        { head: 'Opened again', cell: (x) => (x.reopened_at ? `${formatDateTime(x.reopened_at)}: ${x.reason}` : 'No') },
      ]} />
    </>
  );
}
