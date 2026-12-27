import { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Copy, Printer, Tags } from 'lucide-react';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { formatINR } from '../../domain/money';
import { encodePriceCode } from '../../domain/priceCode';
import { makeTagCode } from '../../domain/tagCode';
import { stockByBatch } from '../../data/selectors';
import { useCounter, useData } from '../../data/store';
import { useTagJob } from '../../data/tagJob';
import type { Batch, Design, Settings, Variant } from '../../data/types';
import { formatDate, printWithPage } from '../../lib/util';

type Notify = (message: string, tone?: 'info' | 'warn' | 'error') => void;

interface TagRow {
  batch: Batch;
  variant: Variant;
  design: Design;
  stock: number;
  code: string;
}

/**
 * Prints our own barcode tags for handmade stock. The tag carries the variant and the lot, so a
 * scan at the counter knows the exact batch: its cost, MRP and floor price.
 */
export function TagsPage({ notify, initialLot }: { notify: Notify; initialLot: number | null }) {
  const settings = useData((s) => s.settings);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const movements = useData((s) => s.movements);
  const locationId = settings.locationId;
  const staff = useData((s) => s.staff);
  const log = useData((s) => s.log);
  const activeId = useCounter((s) => s.activeStaffId);
  const isOwner = staff.find((s) => s.id === activeId)?.role === 'owner';

  const [filter, setFilter] = useState('');
  const [lot, setLot] = useState(initialLot);
  // Opened from a lot: one tag for each of its pairs still in stock.
  // Opened after a price change or from a file: the lots whose tags are to be printed.
  const [job, setJob] = useState(() => (initialLot === null ? useTagJob.getState().lots : null));
  useEffect(() => useTagJob.setState({ lots: null }), []);
  const [copies, setCopies] = useState<Record<string, number>>(() => {
    if (initialLot === null && !job) return {};
    const stock = stockByBatch(movements, locationId);
    const wanted = new Set(job);
    return Object.fromEntries(
      batches.filter((b) => (job ? wanted.has(b.id) : b.lotNo === initialLot)).map((b) => [b.id, Math.max(0, stock.get(b.id) ?? 0)]),
    );
  });
  const [sheet, setSheet] = useState<{ row: TagRow; n: number }[] | null>(null);

  const rows = useMemo((): TagRow[] => {
    const stock = stockByBatch(movements, locationId);
    const vMap = new Map(variants.map((v) => [v.id, v]));
    const dMap = new Map(designs.map((d) => [d.id, d]));
    const wanted = job && new Set(job);
    return batches
      .map((batch) => {
        const variant = vMap.get(batch.variantId);
        const design = variant ? dMap.get(variant.designId) : undefined;
        if (!variant || !design) return null;
        return { batch, variant, design, stock: stock.get(batch.id) ?? 0, code: makeTagCode(variant.variantNo, batch.lotNo) };
      })
      .filter((r): r is TagRow => r !== null)
      .filter((r) => (lot === null || r.batch.lotNo === lot) && (!wanted || wanted.has(r.batch.id)))
      .filter((r) => {
        const q = filter.trim().toLowerCase();
        return !q || `${r.design.name} ${r.design.designNo} ${r.variant.size} ${r.variant.colour}`.toLowerCase().includes(q);
      });
  }, [batches, variants, designs, movements, filter, lot, job, locationId]);

  const selected = rows.filter((r) => (copies[r.batch.id] ?? 0) > 0);
  const totalTags = selected.reduce((a, r) => a + (copies[r.batch.id] ?? 0), 0);

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      notify('Code copied. Paste it in the counter search and press Enter: that is a scan.');
    } catch {
      notify(`Tag code: ${code}`);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
              <span className="rounded-xl bg-brand-100 p-2 text-brand-700"><Tags size={20} /></span> Tags for handmade stock
            </h1>
            <p className="text-sm text-slate-500">
              50 × 25 mm thermal tags. The letters on each tag are the floor price in the shop's secret code{isOwner ? ` (code word ${settings.codeWord})` : ''}.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => setCopies(Object.fromEntries(rows.map((r) => [r.batch.id, Math.max(0, r.stock)])))}
            >
              One tag per pair in stock
            </Button>
            <Button
              tone="primary"
              disabled={totalTags === 0}
              onClick={() => setSheet(selected.map((r) => ({ row: r, n: copies[r.batch.id] ?? 0 })))}
            >
              <Printer size={16} /> Print {totalTags || ''} tags
            </Button>
          </div>
        </div>
        <input
          className="mt-4 w-full rounded-xl bg-white px-3 py-2.5 ring-1 ring-slate-200 outline-none focus:ring-brand-500"
          placeholder="Filter by design, size or colour"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {job ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Showing only the pairs that need new tags, at {settings.storeName}</span>
            <Button className="py-1 text-xs" onClick={() => setJob(null)}>Show all lots</Button>
          </div>
        ) : null}
        {lot !== null ? (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <span className="font-medium">Showing lot {lot} only</span>
            <Button className="py-1 text-xs" onClick={() => setLot(null)}>
              Show all lots
            </Button>
          </div>
        ) : null}
        <div className="mt-3 overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Design</th>
                <th className="px-2 py-2 text-left font-medium">Size</th>
                <th className="px-2 py-2 text-left font-medium">Lot</th>
                <th className="px-2 py-2 text-left font-medium">Received</th>
                <th className="px-2 py-2 text-right font-medium">In stock</th>
                {isOwner ? <th className="px-2 py-2 text-right font-medium">Cost</th> : null}
                <th className="px-2 py-2 text-right font-medium">Floor</th>
                <th className="px-2 py-2 text-right font-medium">MRP</th>
                <th className="px-2 py-2 text-left font-medium">Tag code</th>
                <th className="px-3 py-2 text-right font-medium">Tags</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.batch.id} className="border-t border-slate-100">
                  <td className="px-3 py-2">
                    <div className="font-medium">{r.design.name}</div>
                    <div className="text-xs text-slate-500">
                      {r.design.designNo} · {r.batch.vendor}
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    {r.variant.size}
                    {r.variant.colour ? <span className="text-slate-400"> · {r.variant.colour}</span> : null}
                  </td>
                  <td className="num px-2 py-2">L{r.batch.lotNo}</td>
                  <td className="px-2 py-2 text-slate-500">{formatDate(r.batch.receivedAt)}</td>
                  <td className={`num px-2 py-2 text-right ${r.stock <= 0 ? 'text-rose-600' : ''}`}>{r.stock}</td>
                  {isOwner ? <td className="num px-2 py-2 text-right">{formatINR(r.batch.landedCost, true)}</td> : null}
                  <td className="num px-2 py-2 text-right">
                    {isOwner
                      ? formatINR(r.batch.floorPrice, true)
                      : encodePriceCode(Math.round(r.batch.floorPrice / 100), settings.codeWord)}
                  </td>
                  <td className="num px-2 py-2 text-right">{formatINR(r.batch.mrp, true)}</td>
                  <td className="px-2 py-2">
                    <button
                      type="button"
                      onClick={() => void copyCode(r.code)}
                      className="num inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-brand-700 hover:bg-brand-50"
                      title="Copy, then paste in the counter search to simulate a scan"
                    >
                      {r.code} <Copy size={12} />
                    </button>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <input
                      inputMode="numeric"
                      className="num w-14 rounded-lg px-2 py-1 text-right ring-1 ring-slate-300 outline-none focus:ring-brand-500"
                      value={copies[r.batch.id] ? String(copies[r.batch.id]) : ''}
                      placeholder="0"
                      onChange={(e) =>
                        setCopies({ ...copies, [r.batch.id]: Math.min(500, Number(e.target.value.replace(/\D/g, '')) || 0) })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {sheet ? (
        <Modal
          title={`${totalTags} tags ready`}
          size="xl"
          onClose={() => setSheet(null)}
          footer={
            <div className="flex justify-end gap-2">
              <Button onClick={() => setSheet(null)}>Close</Button>
              <Button
                tone="primary"
                onClick={() => {
                  log('tags_printed', `${totalTags} tags printed`, activeId ?? undefined);
                  printWithPage('size: 50mm 25mm; margin: 0');
                }}
              >
                <Printer size={16} /> Print on the label printer
              </Button>
            </div>
          }
        >
          <p className="mb-3 text-sm text-slate-500">
            Actual size preview. Set the label printer to 50 × 25 mm; each tag prints on its own label.
          </p>
          <div className="flex flex-wrap gap-2">
            {sheet.flatMap(({ row, n }) =>
              Array.from({ length: n }, (_, i) => (
                <div key={`${row.batch.id}-${i}`} className="ring-1 ring-slate-300">
                  <TagLabel row={row} settings={settings} />
                </div>
              )),
            )}
          </div>
          <PrintPortal>
            {sheet.flatMap(({ row, n }) =>
              Array.from({ length: n }, (_, i) => <TagLabel key={`${row.batch.id}-p${i}`} row={row} settings={settings} />),
            )}
          </PrintPortal>
        </Modal>
      ) : null}
    </div>
  );
}

function Barcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    JsBarcode(ref.current, value, { format: 'CODE128C', displayValue: false, height: 34, width: 1.4, margin: 0 });
  }, [value]);
  return <svg ref={ref} className="block h-[8mm] w-full" preserveAspectRatio="none" />;
}

function TagLabel({ row, settings }: { row: TagRow; settings: Settings }) {
  const code = encodePriceCode(Math.round(row.batch.floorPrice / 100), settings.codeWord);
  return (
    <div className="tag-label flex flex-col justify-between bg-white p-[1.5mm] font-sans text-black">
      <div className="flex items-baseline justify-between text-[6.5pt] leading-none">
        <span className="truncate font-semibold uppercase">{settings.businessName}</span>
        <span className="num text-[8pt] font-bold">MRP {formatINR(row.batch.mrp, true)}</span>
      </div>
      <div className="truncate text-[7.5pt] leading-tight font-semibold">{row.design.name}</div>
      <div className="flex justify-between text-[6.5pt] leading-none">
        <span>
          {row.variant.size !== 'Free' ? `Size ${row.variant.size}` : 'Free size'}
          {row.variant.colour ? ` · ${row.variant.colour}` : ''} · L{row.batch.lotNo}
        </span>
        <span className="font-bold tracking-wider">{code}</span>
      </div>
      <Barcode value={row.code} />
      <div className="num text-center text-[6pt] leading-none tracking-[0.15em]">{row.code}</div>
    </div>
  );
}
