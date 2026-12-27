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
import { creditChain, creditOf, gstr3b, inwardOf, keptReturn, moneyToPay, papersFor, plus, type GstPapers, type Registration } from '../../data/gstBooks';
import type { Settings } from '../../data/types';
import { useFirmOfPlace, useGstPapers, useRegistrations } from '../../live/gstPapers';
import { Loaded, usePapers } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';
import { EInvoiceTab } from './EInvoiceTab';
import { Gst3bTab } from './Gst3bTab';
import { MatchTab } from './MatchTab';
import { monthName, type GstDesk } from './parts';
import { PurchaseRegister, SalesRegister } from './RegisterTabs';
import { SetupTab } from './SetupTab';
import { YearTab } from './YearTab';

const TABS = [
  { id: 'summary', label: 'Summary' },
  { id: '3b', label: 'GSTR-3B' },
  { id: 'sales', label: 'Sales register' },
  { id: 'purchases', label: 'Purchase register' },
  { id: '2b', label: 'GSTR-2B match' },
  { id: 'year', label: 'Year and CA pack' },
  { id: 'b2b', label: 'B2B' },
  { id: 'b2c', label: 'B2C' },
  { id: 'notes', label: 'Credit notes' },
  { id: 'hsn', label: 'HSN' },
  { id: 'series', label: 'Bill numbers' },
  { id: 'einvoice', label: 'E-invoice and e-way' },
  { id: 'setup', label: 'Dates and setup' },
] as const;
type TabId = (typeof TABS)[number]['id'];
/** A composition shop files no GSTR-1 or 3B and takes no credit. */
const COMPOSITION_TABS: TabId[] = ['summary', 'purchases', 'setup'];
/** These need the papers of migration 20261227001600. */
const NEW_TABS: TabId[] = ['3b', 'sales', 'purchases', '2b', 'year', 'setup'];

const day = (d: string) => <span className="whitespace-nowrap">{formatDate(`${d}T12:00:00`)}</span>;
const place = (pos: string) => (pos ? `${STATES[pos] ?? ''} (${pos})` : 'Not known');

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
  const { all, here } = useRegistrations();
  const [chosen, setChosen] = useState('');
  const [month, setMonth] = useState(() => localDay().slice(0, 7));
  const [tab, setTab] = useState<TabId>('summary');
  const facts = useGstPapers(month);
  // The database may be older than this page. Then it shows what it did before: all numbers together.
  const old = facts.data === null && facts.error !== null;
  const r = all.find((x) => x.key === chosen) ?? here;
  const composition = old ? settings.composition : r.composition;
  // A composition shop files for a quarter.
  const view = usePapers(composition ? compositionQuarter({ bills: [], salesReturns: [] }, month).quarter : monthPeriod(month));

  return (
    <Page icon={ReceiptText} title="GST" hint={`GSTIN ${old ? settings.gstin : r.gstin}`}>
      <div className="flex flex-wrap gap-3">
        <Field label="Month" className="w-48">
          <input type="month" className={inputClass} value={month} max={localDay().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </Field>
        {all.length > 1 && !old ? (
          <Field label="GST number" className="w-80">
            <select className={inputClass} value={r.key} onChange={(e) => setChosen(e.target.value)}>
              {all.map((x) => <option key={x.key} value={x.key}>{x.gstin || 'No GSTIN'}, {x.name}</option>)}
            </select>
          </Field>
        ) : null}
      </div>
      <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        Your CA must check these files before filing. This page does not send anything: uploading needs your login on the GST portal, or an account with a GST provider.
      </p>
      {old ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{facts.error} Until then GSTR-3B, the registers, GSTR-2B and the year are not here.</p> : null}
      {old && all.length > 1 ? <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">This shop has {all.length} GST numbers. The figures here are of all of them together, so do not file them as they are.</p> : null}
      {old ? <Loaded view={view}>{(papers) => <Month papers={papers} month={month} tab={tab} onTab={setTab} notify={notify} />}</Loaded> : (
        <Loaded view={facts}>
          {(p) => <Loaded view={view}>{(papers) => <OneNumber papers={papers} p={p} r={r} many={all.length > 1} month={month} tab={tab} onTab={setTab} notify={notify} />}</Loaded>}
        </Loaded>
      )}
    </Page>
  );
}

interface MonthProps {
  papers: Papers;
  month: string;
  tab: TabId;
  onTab: (t: TabId) => void;
  notify: Notify;
}

/** The papers and the credit of one GST number. */
function OneNumber({ papers, p, r, many, ...rest }: MonthProps & { p: GstPapers; r: Registration; many: boolean }) {
  const { month, notify } = rest;
  const firmOfPlace = useFirmOfPlace();
  const mine = useMemo(() => papersFor(papers, r, firmOfPlace, p.bill_firms), [papers, r, firmOfPlace, p]);
  const desk = useMemo((): GstDesk => {
    const rows = inwardOf(p.inward, r, papers.parties);
    return { p, r, many, rows, month, notify, chain: creditChain(p, r, papers.parties, month), g: gstMonth(mine, month, creditOf(rows, month)) };
  }, [p, r, many, papers, mine, month, notify]);
  return <Month {...rest} papers={mine} desk={desk} />;
}

function Month({ papers, month, tab, onTab, notify, desk }: MonthProps & { desk?: GstDesk }) {
  const g = useMemo(() => desk?.g ?? gstMonth(papers, month), [desk, papers, month]);
  // A shop that changed to composition in the middle of a year still files GSTR-1 for its older months.
  const composition = papers.settings.composition && g.bills.length === 0 && g.notes.length === 0;
  const tabs = TABS.filter((t) => (desk || !NEW_TABS.includes(t.id)) && (!composition || COMPOSITION_TABS.includes(t.id)));
  const open = tabs.some((t) => t.id === tab) ? tab : 'summary';
  return (
    <>
      {tabs.length > 1 && !(composition && !desk) ? <Tabs value={open} options={tabs} onChange={onTab} /> : null}
      {open === 'summary' ? (composition ? <Composition papers={papers} month={month} /> : <Summary g={g} settings={papers.settings} desk={desk} />) : null}
      {desk && open === '3b' ? <Gst3bTab desk={desk} /> : null}
      {desk && open === 'sales' ? <SalesRegister desk={desk} /> : null}
      {desk && open === 'purchases' ? <PurchaseRegister desk={desk} /> : null}
      {desk && open === '2b' ? <MatchTab desk={desk} /> : null}
      {desk && open === 'year' ? <YearTab desk={desk} /> : null}
      {desk && open === 'setup' ? <SetupTab p={desk.p} r={desk.r} month={month} notify={notify} /> : null}
      {open === 'b2b' ? <Docs rows={g.b2b} empty="No bills to customers with a GSTIN this month." /> : null}
      {open === 'b2c' ? <B2c g={g} /> : null}
      {open === 'notes' ? (
        <>
          <Docs rows={g.notes} empty="No returns this month." />
          <p className="text-sm text-slate-600">Returns of customers with a GSTIN and of large bills to other states go in the file one by one. All others are taken off the B2C total.</p>
        </>
      ) : null}
      {open === 'hsn' ? (
        <>
          <h2 className="text-sm font-semibold">Sold to customers with a GSTIN</h2>
          <Hsn rows={g.hsnB2b} />
          <h2 className="text-sm font-semibold">Sold to everyone else</h2>
          <Hsn rows={g.hsnB2c} />
          <p className="text-sm text-slate-600">Less returns. A shop with yearly sales over ₹5 crore needs 6-digit HSN codes; change them on the design.</p>
        </>
      ) : null}
      {open === 'series' ? (
        <Table
          rows={g.series}
          keyOf={(x) => x.from}
          empty="No bills this month."
          columns={[
            { head: 'Document', cell: (x) => (x.nature === 'invoice' ? 'Bills' : 'Credit notes') },
            { head: 'From', cell: (x) => x.from },
            { head: 'To', cell: (x) => x.to },
            { head: 'Total', right: true, cell: (x) => x.total },
            { head: 'Cancelled', right: true, cell: (x) => x.cancelled.length },
            { head: 'Issued', right: true, cell: (x) => x.total - x.cancelled.length },
            { head: 'Cancelled numbers', cell: (x) => x.cancelled.join(', ') || 'None' },
          ]}
        />
      ) : null}
      {open === 'einvoice' ? <EInvoiceTab key={desk?.r.key} g={g} bills={papers.bills} firmIds={desk?.r.firmIds} notify={notify} /> : null}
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

function Summary({ g, settings, desk }: { g: GstMonth; settings: Settings; desk: GstDesk | undefined }) {
  // With the credit of earlier months, when it is known.
  const r3 = desk ? gstr3b(g, desk.rows, desk.r, desk.chain.opening, keptReturn(desk.p, desk.r, g.month)?.figures.typed) : null;
  const csv = gstCsv(g);
  const heads = (h: { cgst: number; sgst: number; igst: number }) => h.cgst + h.sgst + h.igst;
  const rows = [
    { label: 'GST on sales, less returns (3.1 a)', ...g.output },
    ...(r3 ? [
      { label: 'GST on bills under reverse charge (3.1 d)', ...r3.reverse },
      { label: 'Credit from the month before', ...r3.opening },
      { label: 'Credit of this month (4 C)', ...r3.credit.net },
      { label: 'To pay in money', ...plus(r3.cash, r3.reverse) },
      { label: 'Input GST left for next month', ...r3.left },
    ] : [
      { label: 'GST paid on purchases (4 A)', ...g.input },
      { label: 'To pay in money', ...g.payable.cash },
      { label: 'Input GST left for next month', ...g.payable.left },
    ]),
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
        <Stat label="GST to pay" value={formatINR(r3 ? moneyToPay(r3) : heads(g.payable.cash))} />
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
        <p className="mt-2 text-xs text-slate-500">
          {r3 ? 'Only what is entered here. The whole form, with interest and late fee, is on the tab GSTR-3B. Compare the credit with GSTR-2B before claiming it.'
            : 'Only what is entered here. Input GST carried from last month, GST on expenses and purchases missing from GSTR-2B are not counted.'}
        </p>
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
