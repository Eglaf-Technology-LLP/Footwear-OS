import { useMemo, useState } from 'react';
import { ReceiptText } from 'lucide-react';
import { Button, Stat } from '../../components/ui';
import { Card, Page, Table, Tabs, downloadFile, toCsv, type Column, type ModuleProps, type Notify } from '../../components/kit';
import { compositionQuarter, gstCsv, gstMonth, gstr1Json, type GstDoc, type GstMonth, type HsnRow } from '../../data/gst';
import type { Papers } from '../../data/papers';
import { monthPeriod } from '../../data/period';
import { localDay } from '../../data/purchase';
import { count } from '../../data/reports';
import { useData } from '../../data/store';
import { STATES } from '../../domain/gstin';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { useLive } from '../../live/engine';
import { Loaded, usePapers } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';
import { EInvoiceTab } from './EInvoiceTab';

const TABS = [
  { id: 'summary', label: 'Summary' },
  { id: 'b2b', label: 'B2B' },
  { id: 'b2c', label: 'B2C' },
  { id: 'notes', label: 'Credit notes' },
  { id: 'hsn', label: 'HSN' },
  { id: 'series', label: 'Bill numbers' },
  { id: 'einvoice', label: 'E-invoice and e-way' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const day = (d: string) => <span className="whitespace-nowrap">{formatDate(`${d}T12:00:00`)}</span>;
const place = (pos: string) => (pos ? `${STATES[pos] ?? ''} (${pos})` : 'Not known');
const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

interface TaxCells {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
}
const taxColumns: Column<TaxCells>[] = [
  { head: 'Taxable', right: true, cell: (r) => formatINR(r.taxable) },
  { head: 'CGST', right: true, cell: (r) => formatINR(r.cgst) },
  { head: 'SGST', right: true, cell: (r) => formatINR(r.sgst) },
  { head: 'IGST', right: true, cell: (r) => formatINR(r.igst) },
];

function Docs({ rows, empty }: { rows: readonly GstDoc[]; empty: string }) {
  const sum = (x: GstDoc): TaxCells => ({
    taxable: x.rates.reduce((a, r) => a + r.taxable, 0), cgst: x.rates.reduce((a, r) => a + r.cgst, 0),
    sgst: x.rates.reduce((a, r) => a + r.sgst, 0), igst: x.rates.reduce((a, r) => a + r.igst, 0),
  });
  return (
    <Table
      rows={rows}
      keyOf={(x) => x.id}
      empty={empty}
      columns={[
        { head: 'Number', cell: (x) => x.no },
        { head: 'Date', cell: (x) => day(x.day) },
        { head: 'Customer', cell: (x) => <>{x.party?.name ?? 'Walk-in'}<span className="block text-xs text-slate-500">{x.party?.gstin}</span></> },
        { head: 'Place of supply', cell: (x) => place(x.pos) },
        ...taxColumns.map((c): Column<GstDoc> => ({ ...c, cell: (x) => c.cell(sum(x)) })),
        { head: 'Value', right: true, cell: (x) => formatINR(x.value) },
      ]}
    />
  );
}

function Hsn({ rows }: { rows: readonly HsnRow[] }) {
  return (
    <Table
      rows={rows}
      keyOf={(r) => `${r.hsn}-${r.rate}-${r.uqc}`}
      empty="Nothing this month."
      columns={[
        { head: 'HSN', cell: (r) => r.hsn || 'None' },
        { head: 'What', cell: (r) => r.description },
        { head: 'Qty', right: true, cell: (r) => `${r.qty} ${r.uqc}` },
        { head: 'Rate', right: true, cell: (r) => `${r.rate}%` },
        ...taxColumns,
      ]}
    />
  );
}

export function GstPage({ notify }: ModuleProps) {
  const settings = useData((s) => s.settings);
  const [month, setMonth] = useState(() => localDay().slice(0, 7));
  const [tab, setTab] = useState<TabId>('summary');
  // A composition shop files for a quarter.
  const view = usePapers(settings.composition ? compositionQuarter({ bills: [], salesReturns: [] }, month).quarter : monthPeriod(month));
  const numbers = useLive((s) => new Set(s.snapshot?.firms.map((f) => f.gstin)).size);

  return (
    <Page icon={ReceiptText} title="GST" hint={`GSTIN ${settings.gstin}`}>
      <Field label="Month" className="max-w-48">
        <input type="month" className={inputClass} value={month} max={localDay().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </Field>
      <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        Your CA must check these files before filing. This page does not send anything: uploading needs your login on the GST portal, or an account with a GST provider.
      </p>
      {numbers > 1 ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">This shop has {numbers} GST numbers. The figures here are of all of them together, so do not file them as they are.</p> : null}
      <Loaded view={view}>{(papers) => <Month papers={papers} month={month} tab={tab} onTab={setTab} notify={notify} />}</Loaded>
    </Page>
  );
}

function Month({ papers, month, tab, onTab, notify }: { papers: Papers; month: string; tab: TabId; onTab: (t: TabId) => void; notify: Notify }) {
  const g = useMemo(() => gstMonth(papers, month), [papers, month]);
  // A shop that changed to composition in the middle of a year still files GSTR-1 for its older months.
  const composition = papers.settings.composition && g.bills.length === 0 && g.notes.length === 0;
  return (
    <>
      {composition ? <Composition papers={papers} month={month} /> : (
        <>
          <Tabs value={tab} options={TABS} onChange={onTab} />
          {tab === 'summary' ? <Summary g={g} /> : null}
          {tab === 'b2b' ? <Docs rows={g.b2b} empty="No bills to customers with a GSTIN this month." /> : null}
          {tab === 'b2c' ? <B2c g={g} /> : null}
          {tab === 'notes' ? (
            <>
              <Docs rows={g.notes} empty="No returns this month." />
              <p className="text-sm text-slate-600">Returns of customers with a GSTIN and of large bills to other states go in the file one by one. All others are taken off the B2C total.</p>
            </>
          ) : null}
          {tab === 'hsn' ? (
            <>
              <h2 className="text-sm font-semibold">Sold to customers with a GSTIN</h2>
              <Hsn rows={g.hsnB2b} />
              <h2 className="text-sm font-semibold">Sold to everyone else</h2>
              <Hsn rows={g.hsnB2c} />
              <p className="text-sm text-slate-600">Less returns. A shop with yearly sales over ₹5 crore needs 6-digit HSN codes; change them on the design.</p>
            </>
          ) : null}
          {tab === 'series' ? (
            <Table
              rows={g.series}
              keyOf={(r) => r.from}
              empty="No bills this month."
              columns={[
                { head: 'Document', cell: (r) => (r.nature === 'invoice' ? 'Bills' : 'Credit notes') },
                { head: 'From', cell: (r) => r.from },
                { head: 'To', cell: (r) => r.to },
                { head: 'Total', right: true, cell: (r) => r.total },
                { head: 'Cancelled', right: true, cell: (r) => r.cancelled.length },
                { head: 'Issued', right: true, cell: (r) => r.total - r.cancelled.length },
                { head: 'Cancelled numbers', cell: (r) => r.cancelled.join(', ') || 'None' },
              ]}
            />
          ) : null}
          {tab === 'einvoice' ? <EInvoiceTab g={g} bills={papers.bills} notify={notify} /> : null}
        </>
      )}
    </>
  );
}

function B2c({ g }: { g: GstMonth }) {
  return (
    <>
      <h2 className="text-sm font-semibold">All small bills together, less returns</h2>
      <Table
        rows={g.b2cs}
        keyOf={(r) => `${r.pos}-${r.rate}-${r.interState}`}
        empty="Nothing this month."
        columns={[{ head: 'Place of supply', cell: (r) => place(r.pos) }, { head: 'Rate', right: true, cell: (r) => `${r.rate}%` }, ...taxColumns]}
      />
      <h2 className="text-sm font-semibold">Bills over ₹1 lakh to another state</h2>
      <Docs rows={g.b2cl} empty="None this month." />
    </>
  );
}

const FILES = [
  ['b2b', 'B2B'], ['b2cl', 'Large B2C'], ['b2cs', 'B2C'], ['cdnr', 'Credit notes, B2B'], ['cdnur', 'Credit notes, large B2C'],
  ['hsn_b2b', 'HSN, B2B'], ['hsn_b2c', 'HSN, B2C'], ['docs', 'Bill numbers'],
] as const;

function Summary({ g }: { g: GstMonth }) {
  const settings = useData((s) => s.settings);
  const csv = gstCsv(g);
  const heads = (h: { cgst: number; sgst: number; igst: number }) => h.cgst + h.sgst + h.igst;
  const rows = [
    { label: 'GST on sales, less returns (3.1 a)', ...g.output },
    { label: 'GST paid on purchases (4 A)', ...g.input },
    { label: 'To pay in money', ...g.payable.cash },
    { label: 'Input GST left for next month', ...g.payable.left },
  ];
  return (
    <>
      {g.checks.length > 0 ? (
        <Card title="Look at these before filing">
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{g.checks.map((c) => <li key={c}>{c}</li>)}</ul>
        </Card>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Taxable sales" value={formatINR(g.output.taxable)} hint={`${count(g.bills.length, 'bill')}, ${count(g.notes.length, 'return')}`} />
        <Stat label="GST on sales" value={formatINR(heads(g.output))} />
        <Stat label="GST on purchases" value={formatINR(heads(g.input))} />
        <Stat label="GST to pay" value={formatINR(heads(g.payable.cash))} />
      </div>
      <Card title={`GSTR-3B, ${monthName(g.month)}`}>
        <Table
          rows={rows}
          keyOf={(r) => r.label}
          empty=""
          columns={[
            { head: '', cell: (r) => r.label },
            { head: 'CGST', right: true, cell: (r) => formatINR(r.cgst) },
            { head: 'SGST', right: true, cell: (r) => formatINR(r.sgst) },
            { head: 'IGST', right: true, cell: (r) => formatINR(r.igst) },
          ]}
        />
        <p className="mt-2 text-xs text-slate-500">Only what is entered here. Input GST carried from last month, GST on expenses and purchases missing from GSTR-2B are not counted.</p>
      </Card>
      <Card title="By rate, less returns">
        <Table rows={g.rates} keyOf={(r) => String(r.rate)} empty="Nothing this month." columns={[{ head: 'Rate', cell: (r) => `${r.rate}%` }, ...taxColumns]} />
      </Card>
      <Card title="Files for GSTR-1">
        <div className="flex flex-wrap gap-2">
          <Button tone="primary" onClick={() => downloadFile(`GSTR1-${settings.gstin}-${g.month}.json`, JSON.stringify(gstr1Json(g, settings)), 'application/json')}>GSTR-1 JSON</Button>
          {FILES.map(([id, label]) => (
            <Button key={id} disabled={csv[id].length < 2} onClick={() => downloadFile(`gstr1-${id}-${g.month}.csv`, toCsv(csv[id]))}>{label} CSV</Button>
          ))}
        </div>
      </Card>
    </>
  );
}

function Composition({ papers, month }: { papers: Papers; month: string }) {
  const c = compositionQuarter(papers, month);
  const end = c.quarter.to;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label="Turnover of the quarter" value={formatINR(c.turnover)} hint={`${formatDate(`${c.quarter.from}T12:00:00`)} to ${formatDate(`${end}T12:00:00`)}`} />
        <Stat label="Tax at 1%" value={formatINR(Math.round(Math.max(0, c.turnover) / 100))} hint="0.5% CGST and 0.5% SGST" />
      </div>
      <Table
        rows={c.months}
        keyOf={(m) => m.month}
        empty=""
        columns={[
          { head: 'Month', cell: (m) => monthName(m.month) },
          { head: 'Bills of supply', right: true, cell: (m) => formatINR(m.sales) },
          { head: 'Returns', right: true, cell: (m) => formatINR(m.returns) },
          { head: 'Turnover', right: true, cell: (m) => formatINR(m.turnover) },
        ]}
      />
      <p className="text-sm text-slate-600">
        A composition shop files CMP-08 every quarter, by the 18th of the next month, and no GSTR-1. 1% is the rate for traders and makers of goods; your CA confirms it. Tax under reverse charge is not counted here.
      </p>
      <Button onClick={() => downloadFile(`cmp08-${c.quarter.from}.csv`, toCsv([['Month', 'Bills of supply', 'Returns', 'Turnover'], ...c.months.map((m) => [m.month, m.sales / 100, m.returns / 100, m.turnover / 100])]))}>Download CSV</Button>
    </>
  );
}
