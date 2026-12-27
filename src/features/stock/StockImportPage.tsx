import { useMemo, useState } from 'react';
import { Download, FileUp, Tags } from 'lucide-react';
import { Card, downloadFile, Page, PartySelect, Tabs, useChange, useMe, type ModuleProps, type Notify } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Stat } from '../../components/ui';
import { importPartiesHere, importStockHere } from '../../data/importHere';
import { nPairs } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { checkParties, PARTY_TEMPLATE, type PartyRow } from '../../data/partyImport';
import { checkDraft, emptyDraft, extraPerPair, localDay, parseRupees, type PurchaseDraft, type ReceiveInput } from '../../data/purchase';
import { checkImport, planImport, TEMPLATE, type ImportRow } from '../../data/stockImport';
import { useData } from '../../data/store';
import { useTagJob } from '../../data/tagJob';
import { formatINR } from '../../domain/money';
import { parseCsv } from '../../lib/csv';
import { go } from '../../lib/router';
import { readXlsx, toXlsx } from '../../lib/xlsx';
import { importParties, importStock } from '../../live/actions/stockPlus';
import { PlacePicker } from '../../live/PlacePicker';
import { CATEGORY_DEFAULTS, colourHex } from '../stockin/catalog';
import { Field, inputClass, RupeeInput } from '../stockin/Field';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const template = (name: string, rows: string[][]) =>
  downloadFile(`${name}.xlsx`, toXlsx([{ name: 'Template', head: 1, kinds: rows[0]!.map(() => 'text' as const), rows, total: false }]), XLSX);

async function readRows(file: File): Promise<string[][]> {
  if (file.size > 10_000_000) throw new Error('This file is larger than 10 MB. Bring in fewer rows at a time.');
  if (/\.(csv|txt|tsv)$/i.test(file.name)) return parseCsv(await file.text());
  if (/\.xls$/i.test(file.name)) throw new Error('This is the old Excel format. Open it in Excel and save it as .xlsx or CSV.');
  return readXlsx(await file.arrayBuffer());
}

function FilePick({ onRows, notify }: { onRows: (rows: string[][], name: string) => void; notify: Notify }) {
  return (
    <input
      type="file" aria-label="Excel or CSV file" accept=".xlsx,.csv,.txt,.tsv,.xls" className="text-sm"
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void readRows(f).then((rows) => onRows(rows, f.name), (x: unknown) => notify(x instanceof Error ? x.message : 'The file could not be read', 'error'));
      }}
    />
  );
}

/** Rows that are left out, with a tick box in the list. */
function useLeft() {
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const box = <T extends { row: number }>(): ReportColumn<T> => ({
    head: 'Take', value: (r) => (left.has(r.row) ? 'no' : 'yes'),
    show: (r) => (
      <input
        type="checkbox" aria-label={`Take row ${r.row}`} checked={!left.has(r.row)}
        onChange={(e) => setLeft((s) => {
          const next = new Set(s);
          if (e.target.checked) next.delete(r.row);
          else next.add(r.row);
          return next;
        })}
      />
    ),
  });
  return { left, setLeft, box };
}

const lookAt = <T extends { errors: string[]; warnings?: string[] }>(left: (r: T) => boolean): ReportColumn<T> => ({
  head: 'Look at', value: (r) => [...r.errors, ...(r.warnings ?? [])].join('. '),
  show: (r) => (
    <span className="text-xs">
      {r.errors.length > 0 ? <span className={left(r) ? 'text-slate-400' : 'font-semibold text-rose-700'}>{r.errors.join('. ')}</span> : null}
      {r.warnings?.length ? <span className="text-amber-800"> {r.warnings.join('. ')}</span> : null}
    </span>
  ),
});

export function StockImportPage({ notify }: ModuleProps) {
  const [tab, setTab] = useState<'stock' | 'people'>('stock');
  return (
    <Page icon={FileUp} title="Bring in from Excel" hint="Everything is checked first. Nothing is saved while a chosen row has a mistake.">
      <Tabs value={tab} onChange={setTab} options={[{ id: 'stock', label: 'Stock' }, { id: 'people', label: 'Vendors and customers' }]} />
      {tab === 'stock' ? <StockFile notify={notify} /> : <PeopleFile notify={notify} />}
    </Page>
  );
}

function StockFile({ notify }: { notify: Notify }) {
  const me = useMe();
  const d = useData();
  const [file, setFile] = useState<{ rows: string[][]; name: string } | null>(null);
  const { left, setLeft, box } = useLeft();
  const [head, setHead] = useState<PurchaseDraft>(() => ({ ...emptyDraft(), kind: 'opening' }));
  const [saved, setSaved] = useState<{ lotNo: number; pairs: number } | null>(null);
  const { busy, run } = useChange(notify);
  const patch = (p: Partial<PurchaseDraft>) => setHead({ ...head, ...p });

  const check = useMemo(() => file && checkImport(file.rows, d, CATEGORY_DEFAULTS, left), [file, d.designs, d.variants, left]);
  // The same rules as in Stock in, without its lines.
  const errors = useMemo(
    () => checkDraft({ ...head, lines: [] }, d, d.settings).errors.filter((e) => e !== 'Add at least one design'),
    [head, d.parties, d.purchases, d.settings],
  );
  const rows = check?.rows ?? [];
  const taken = rows.filter((r) => !left.has(r.row));
  const wrong = taken.filter((r) => r.errors.length > 0);
  const pairs = taken.reduce((a, r) => a + r.pairs, 0);
  const goods = taken.reduce((a, r) => a + r.pairs * (r.cost ?? 0), 0);
  const money = (t: string) => parseRupees(t) ?? 0;
  const charges = money(head.freight) + money(head.packing) + money(head.other);
  const gst = d.settings.composition ? 0 : money(head.gst ?? '');

  const save = () => run(async () => {
    if (errors.length > 0) throw new Error(errors.join('. '));
    const { designs, lines } = planImport(rows, left, d, CATEGORY_DEFAULTS, d.settings, colourHex);
    const input: ReceiveInput = {
      kind: head.kind, receivedOn: head.receivedOn || localDay(), freight: money(head.freight), packing: money(head.packing), otherCharges: money(head.other), lines,
      ...(gst ? { gst } : {}), ...(head.vendorId ? { vendorId: head.vendorId } : {}), ...(head.vendorBillNo.trim() ? { vendorBillNo: head.vendorBillNo.trim() } : {}),
    };
    const typed = taken.map((r) => [r.designNo, r.name, r.colour, r.size, r.pairs, r.cost, r.list, r.mrp, r.floor, r.brand]);
    const lotNo = LIVE ? await importStock(typed, input, designs, d.settings.locationId) : importStockHere(input, designs, me.id);
    setSaved({ lotNo, pairs });
    setFile(null);
    setLeft(new Set());
    setHead({ ...emptyDraft(), kind: 'opening' });
    return `Lot ${lotNo}: ${nPairs(pairs)} are in stock`;
  });

  const columns: ReportColumn<ImportRow>[] = [
    box<ImportRow>(),
    { head: 'Row', kind: 'number', value: (r) => r.row },
    { head: 'Design no.', value: (r) => r.designNo }, { head: 'Design', value: (r) => r.name },
    { head: 'Brand', value: (r) => r.brand },
    { head: 'New', value: (r) => (r.isNew ? 'new design' : '') },
    { head: 'Colour', value: (r) => r.colour }, { head: 'Size', value: (r) => r.size }, { head: 'Pairs', kind: 'number', value: (r) => r.pairs },
    { head: 'Cost', kind: 'money', value: (r) => r.cost }, { head: 'Price', kind: 'money', value: (r) => r.list }, { head: 'MRP', kind: 'money', value: (r) => r.mrp }, { head: 'Floor', kind: 'money', value: (r) => r.floor },
    lookAt<ImportRow>((r) => left.has(r.row)),
  ];
  return (
    <div className="space-y-4">
      {saved ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
          <span className="text-sm font-medium text-emerald-900">Lot {saved.lotNo} saved: {nPairs(saved.pairs)} are in stock and can be billed.</span>
          <Button
            tone="success"
            onClick={() => {
              useTagJob.setState({ lots: useData.getState().batches.filter((b) => b.lotNo === saved.lotNo).map((b) => b.id) });
              go('tags');
            }}
          >
            <Tags size={16} /> Print tags
          </Button>
        </div>
      ) : null}
      <Card title="1. The file">
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => template('stock-template', TEMPLATE)}><Download size={16} /> Download the template</Button>
          <FilePick notify={notify} onRows={(r, name) => { setFile({ rows: r, name }); setLeft(new Set()); setSaved(null); }} />
        </div>
        <p className="mt-2 text-xs text-slate-500">One row for each design, colour and size. Name and category are needed only for a new design. Brand and HSN can stay empty. An empty floor price becomes the selling price. Delete the two example rows. Bring in at most 3000 rows at a time.</p>
      </Card>
      {file && check ? (
        <>
          <Card title="2. Where it came from">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Tabs value={head.kind} onChange={(kind) => patch({ kind })} options={[{ id: 'opening', label: 'Old stock already in the shop' }, { id: 'purchase', label: 'A bill of a vendor' }]} />
              <PlacePicker />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={head.kind === 'purchase' ? 'Vendor or karigar' : 'Vendor or karigar (if known)'}><PartySelect label="Vendor or karigar" kinds={['vendor', 'karigar']} value={head.vendorId} onChange={(vendorId) => patch({ vendorId })} /></Field>
              <Field label="Vendor's bill number (optional)"><input className={inputClass} value={head.vendorBillNo} onChange={(e) => patch({ vendorBillNo: e.target.value })} /></Field>
              <Field label="Date received"><input type="date" className={inputClass} max={localDay()} value={head.receivedOn || localDay()} onChange={(e) => patch({ receivedOn: e.target.value })} /></Field>
              <Field label="Freight"><RupeeInput value={head.freight} onChange={(e) => patch({ freight: e.target.value })} /></Field>
              <Field label="Packing"><RupeeInput value={head.packing} onChange={(e) => patch({ packing: e.target.value })} /></Field>
              <Field label="Other charges"><RupeeInput value={head.other} onChange={(e) => patch({ other: e.target.value })} /></Field>
              {d.settings.composition ? null : <Field label="GST on the vendor's bill"><RupeeInput value={head.gst ?? ''} onChange={(e) => patch({ gst: e.target.value })} /></Field>}
            </div>
            {errors.length > 0 ? <p role="alert" className="mt-2 text-sm text-rose-700">{errors.join('. ')}</p> : null}
          </Card>
          {check.error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{file.name}: {check.error}</p> : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Rows to bring in" value={String(taken.length)} hint={left.size ? `${left.size} left out` : undefined} />
                <Stat label="Pairs" value={String(pairs)} />
                <Stat label="New designs" value={String(new Set(taken.filter((r) => r.isNew).map((r) => r.designNo)).size)} />
                <Stat label="Goods, charges and GST" value={formatINR(goods + charges + gst)} hint={charges ? `${formatINR(extraPerPair(charges, pairs))} charges on each pair` : undefined} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
                <span className="text-sm">{wrong.length > 0 ? <span role="alert" className="font-semibold text-rose-700">{wrong.length} {wrong.length === 1 ? 'row has' : 'rows have'} a mistake. Correct the file and choose it again, or leave {wrong.length === 1 ? 'it' : 'them'} out.</span> : 'Every chosen row is right.'}</span>
                <span className="flex gap-2">
                  {wrong.length > 0 ? <Button onClick={() => setLeft(new Set([...left, ...wrong.map((r) => r.row)]))}>Leave {wrong.length} out</Button> : null}
                  <Button tone="primary" disabled={busy || wrong.length > 0 || taken.length === 0 || errors.length > 0} onClick={() => void save()}>{busy ? 'Saving…' : `Bring in ${taken.length} rows`}</Button>
                </span>
              </div>
              <ReportTable title="Rows of the file" file="import-check" rows={rows} columns={columns} keyOf={(r) => String(r.row)} />
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

const KINDS = { vendor: 'Vendors', customer: 'Customers', retailer: 'Retailers' } as const;

function PeopleFile({ notify }: { notify: Notify }) {
  const me = useMe();
  const parties = useData((s) => s.parties);
  const [kind, setKind] = useState<keyof typeof KINDS>('vendor');
  const [file, setFile] = useState<{ rows: string[][]; name: string } | null>(null);
  const { left, setLeft, box } = useLeft();
  const { busy, run } = useChange(notify);
  const check = useMemo(() => file && checkParties(file.rows, kind, parties, left), [file, kind, parties, left]);
  const taken = (check?.rows ?? []).filter((r) => !left.has(r.row));
  const wrong = taken.filter((r) => r.errors.length > 0);
  const save = () => run(async () => {
    const n = LIVE ? await importParties(kind, taken) : importPartiesHere(kind, taken, me.id);
    setFile(null);
    setLeft(new Set());
    return `${n} ${KINDS[kind].toLowerCase()} added`;
  });
  return (
    <div className="space-y-4">
      <Card title="1. The file">
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={kind} onChange={setKind} options={(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((id) => ({ id, label: KINDS[id] }))} />
          <Button onClick={() => template('people-template', PARTY_TEMPLATE)}><Download size={16} /> Download the template</Button>
          <FilePick notify={notify} onRows={(rows, name) => { setFile({ rows, name }); setLeft(new Set()); }} />
        </div>
        <p className="mt-2 text-xs text-slate-500">Only the name is needed. Old balances are not brought in here. Nobody gets WhatsApp offers until they say yes.</p>
      </Card>
      {file && check?.error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{file.name}: {check.error}</p> : null}
      {check && !check.error ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <span className="text-sm">{wrong.length > 0 ? <span role="alert" className="font-semibold text-rose-700">{wrong.length} rows have a mistake.</span> : 'Every chosen row is right.'}</span>
            <span className="flex gap-2">
              {wrong.length > 0 ? <Button onClick={() => setLeft(new Set([...left, ...wrong.map((r) => r.row)]))}>Leave {wrong.length} out</Button> : null}
              <Button tone="primary" disabled={busy || wrong.length > 0 || taken.length === 0} onClick={() => void save()}>{busy ? 'Saving…' : `Add ${taken.length} ${KINDS[kind].toLowerCase()}`}</Button>
            </span>
          </div>
          <ReportTable
            title="People in the file" file="people-check" rows={check.rows} keyOf={(r) => String(r.row)}
            columns={[
              box<PartyRow>(), { head: 'Row', kind: 'number', value: (r) => r.row }, { head: 'Name', value: (r) => r.name }, { head: 'Mobile', value: (r) => r.mobile }, { head: 'GSTIN', value: (r) => r.gstin },
              { head: 'State', value: (r) => r.stateCode }, { head: 'Address', value: (r) => r.address }, { head: 'Udhaar limit', kind: 'money', value: (r) => r.creditLimit }, { head: 'Days', kind: 'number', value: (r) => r.creditDays },
              lookAt<PartyRow>((r) => left.has(r.row)),
            ]}
          />
        </>
      ) : null}
    </div>
  );
}
