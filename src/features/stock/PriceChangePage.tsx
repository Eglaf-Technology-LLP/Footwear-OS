import { useEffect, useMemo, useState } from 'react';
import { IndianRupee, Tags } from 'lucide-react';
import { Card, Page, useChange, useMe, type ModuleProps } from '../../components/kit';
import { ReportTable, showCell, type ReportColumn } from '../../components/ReportTable';
import { Button, Modal } from '../../components/ui';
import { brandOf, brandsOf } from '../../data/brand';
import { nPairs, variantLabel } from '../../data/lots';
import { LIVE } from '../../data/mode';
import {
  changePricesHere, FIRST_RULE, matchesFilter, needsClosedShifts, NO_FILTER, previewPrices, priceItems, ROUNDINGS, ruleAmount, ruleText, tagsWrong, usePriceChanges,
  type PreviewRow, type PriceChange, type PriceFilter, type PriceRule, type Rounding,
} from '../../data/priceChange';
import { stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import { useTagJob } from '../../data/tagJob';
import { inTransitByBatch, useTransfers } from '../../data/transfersStore';
import { formatINR, type Paise } from '../../domain/money';
import { go } from '../../lib/router';
import { formatDateTime } from '../../lib/util';
import { theEngine } from '../../live/account';
import { changePrices } from '../../live/actions/stockPlus';
import { Loaded, type View } from '../../live/period';
import { useServer } from '../../live/serverAnswer';
import { Field, inputClass } from '../stockin/Field';

interface Answer {
  stamp: string;
  rows: { id: string; at: string; staff_id: string; note: string; lines: { variant_id: string; list: [Paise, Paise]; mrp: [Paise, Paise]; floor: [Paise, Paise] }[] }[];
}
function usePastChanges(): View<PriceChange[]> {
  const here = usePriceChanges((s) => s.list);
  const { data: got, ...rest } = useServer<Answer>('price_change_list', {});
  const live = useMemo(() => got && got.rows.map((r): PriceChange => ({ id: r.id, at: r.at, staffId: r.staff_id, note: r.note, lines: r.lines.map(({ variant_id, ...l }) => ({ variantId: variant_id, ...l })) })), [got]);
  return { ...rest, data: LIVE ? live : here };
}

/** Choose items, one rule, look at every old and new price, save all or nothing. */
export function PriceChangePage({ notify }: ModuleProps) {
  const me = useMe();
  const d = useData();
  const transfers = useTransfers((s) => s.transfers);
  const past = usePastChanges();
  const [filter, setFilter] = useState<PriceFilter>(NO_FILTER);
  const [rule, setRule] = useState<PriceRule>(FIRST_RULE);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  /** What is being saved stays as it was seen: after a lost answer the same prices are sent, not the rule once more. */
  const [confirm, setConfirm] = useState<{ rows: PreviewRow[]; note: string } | null>(null);
  const [retag, setRetag] = useState<string[]>([]);
  const { busy, run } = useChange(notify);
  useEffect(() => {
    if (LIVE) void theEngine().want('transfers').catch(() => undefined);
  }, []);

  const items = useMemo(() => {
    const stock = stockByBatch(d.movements);
    for (const [id, n] of inTransitByBatch(transfers)) stock.set(id, (stock.get(id) ?? 0) + n);
    return priceItems(d, stock);
  }, [d.designs, d.variants, d.batches, d.movements, transfers]);
  const chosen = useMemo(() => items.filter((i) => matchesFilter(i, filter)), [items, filter]);
  const valid = ruleAmount(rule) !== null;
  const rows = useMemo(() => (valid ? previewPrices(chosen, rule) : []), [chosen, rule, valid]);
  const taken = rows.filter((r) => r.changed && !left.has(r.variantId));
  const wrong = taken.filter((r) => r.problem);
  const categories = [...new Set(d.designs.map((x) => x.category))].sort();
  const brands = brandsOf(d.designs);
  const vendors = [...new Set(d.batches.map((b) => b.vendor))].sort();
  const lots = [...new Set(d.batches.map((b) => b.lotNo))].sort((a, b) => b - a);
  const patch = (p: Partial<PriceFilter>) => setFilter({ ...filter, ...p });
  const patchRule = (p: Partial<PriceRule>) => setRule({ ...rule, ...p });

  const save = () => run(async () => {
    const { rows: sent, note } = confirm!;
    const n = LIVE ? await changePrices(sent, note) : changePricesHere(sent, note, me.id);
    setRetag(tagsWrong(sent));
    setConfirm(null);
    setRule(FIRST_RULE);
    setLeft(new Set());
    return `${n} ${n === 1 ? 'price is' : 'prices are'} changed`;
  });

  const oldNew = (was: Paise, now: Paise) => (was === now ? formatINR(now) : <span><s className="text-slate-400">{formatINR(was)}</s> <b>{formatINR(now)}</b></span>);
  const columns: ReportColumn<PreviewRow>[] = [
    {
      head: 'Change', value: (r) => (r.changed && !left.has(r.variantId) ? 'yes' : 'no'),
      show: (r) => (
        <input
          type="checkbox" aria-label={`Change ${variantLabel(r.variantId, d.designs, d.variants)}`} disabled={!r.changed} checked={r.changed && !left.has(r.variantId)}
          onChange={(e) => setLeft((s) => {
            const next = new Set(s);
            if (e.target.checked) next.delete(r.variantId);
            else next.add(r.variantId);
            return next;
          })}
        />
      ),
    },
    { head: 'Design', value: (r) => r.item.design.name },
    { head: 'Design no.', value: (r) => r.item.design.designNo },
    ...(brands.length > 0 ? [{ head: 'Brand', value: (r: PreviewRow) => brandOf(r.item.design) }] : []),
    { head: 'Colour', value: (r) => r.item.variant.colour },
    { head: 'Size', value: (r) => r.item.variant.size },
    { head: 'Pairs', kind: 'number', value: (r) => r.item.pairs },
    { head: 'Cost', kind: 'money', value: (r) => r.item.cost },
    { head: 'Old price', kind: 'money', value: (r) => r.oldList },
    { head: 'New price', kind: 'money', value: (r) => r.list, show: (r) => <b>{showCell(r.list, 'money')}</b> },
    { head: 'MRP', kind: 'money', value: (r) => r.mrp, show: (r) => oldNew(r.oldMrp, r.mrp) },
    { head: 'Floor price', kind: 'money', value: (r) => r.floor ?? r.oldFloor, show: (r) => oldNew(r.oldFloor, r.floor ?? r.oldFloor) },
    { head: 'Look at', value: (r) => r.problem ?? r.warning ?? '', show: (r) => (r.problem ? <span className="font-semibold text-rose-700">{r.problem}</span> : <span className="text-amber-800">{r.warning}</span>) },
  ];

  return (
    <Page icon={IndianRupee} title="Change prices" hint="Selling price, MRP and floor of many items at once. Only the owner can do this.">
      {retag.length > 0 ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <span className="text-sm font-medium text-amber-900">The MRP or floor price changed, so the tags on these pairs are wrong. Print new ones before selling.</span>
          <Button tone="warning" onClick={() => { useTagJob.setState({ lots: retag }); go('tags'); }}><Tags size={16} /> Print new tags</Button>
        </div>
      ) : null}
      <Card title="1. Which items">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Field label="Search"><input className={inputClass} value={filter.search} onChange={(e) => patch({ search: e.target.value })} placeholder="Name, number, colour" /></Field>
          <Field label="Category"><select className={inputClass} value={filter.category} onChange={(e) => patch({ category: e.target.value })}><option value="">All</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></Field>
          {brands.length > 0 ? <Field label="Brand"><select className={inputClass} value={filter.brand} onChange={(e) => patch({ brand: e.target.value })}><option value="">All</option>{brands.map((b) => <option key={b}>{b}</option>)}</select></Field> : null}
          <Field label="Vendor"><select className={inputClass} value={filter.vendor} onChange={(e) => patch({ vendor: e.target.value })}><option value="">All</option>{vendors.map((v) => <option key={v}>{v}</option>)}</select></Field>
          <Field label="Lot"><select className={inputClass} value={filter.lotNo} onChange={(e) => patch({ lotNo: e.target.value })}><option value="">All</option>{lots.map((l) => <option key={l} value={l}>Lot {l}</option>)}</select></Field>
          <Field label="Pairs older than, days"><input className={inputClass} inputMode="numeric" value={filter.days} onChange={(e) => patch({ days: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={filter.inStock} onChange={(e) => patch({ inStock: e.target.checked })} /> Only sizes with pairs in stock</label>
        <p className="mt-2 text-sm text-slate-600">{chosen.length} sizes, {nPairs(chosen.reduce((a, i) => a + i.pairs, 0))}. A selling price belongs to the size, so it changes for all its lots.</p>
      </Card>
      <Card title="2. The change">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="What to do">
            <select className={inputClass} value={rule.how} onChange={(e) => patchRule({ how: e.target.value as PriceRule['how'], ...(e.target.value === 'set' ? { unit: 'rupees' as const } : {}) })}>
              <option value="up">Raise the price</option><option value="down">Lower the price</option><option value="set">Set one price for all</option>
            </select>
          </Field>
          <Field label={rule.how === 'set' ? 'New price, ₹' : 'By how much'}><input className={inputClass} inputMode="decimal" value={rule.amount} onChange={(e) => patchRule({ amount: e.target.value })} /></Field>
          {rule.how === 'set' ? null : (
            <>
              <Field label="Percent or rupees"><select className={inputClass} value={rule.unit} onChange={(e) => patchRule({ unit: e.target.value as PriceRule['unit'] })}><option value="percent">Percent</option><option value="rupees">Rupees</option></select></Field>
              <Field label="Round to"><select className={inputClass} value={rule.round} onChange={(e) => patchRule({ round: e.target.value as Rounding })}>{(['1', '9', '10', '50', '99', '100'] as const).map((r) => <option key={r} value={r}>{ROUNDINGS[r]}</option>)}</select></Field>
            </>
          )}
          <Field label="MRP">
            <select className={inputClass} value={rule.mrp} onChange={(e) => patchRule({ mrp: e.target.value as PriceRule['mrp'] })}>
              <option value="keep">Stays</option><option value="fit">Raise where the price is above it</option>{rule.how === 'set' ? null : <option value="same">Change it in the same way</option>}
            </select>
          </Field>
          <Field label="Floor price">
            <select className={inputClass} value={rule.floor} onChange={(e) => patchRule({ floor: e.target.value as PriceRule['floor'] })}>
              <option value="keep">Stays</option><option value="fit">Lower where the price is below it</option>{rule.how === 'set' ? null : <option value="same">Change it in the same way</option>}
            </select>
          </Field>
        </div>
        {rule.mrp !== 'keep' ? <p className="mt-2 text-sm text-amber-900">Do not sell above the MRP printed on the box. A new MRP needs new tags on the pairs.</p> : null}
        {rule.amount && !valid ? <p role="alert" className="mt-2 text-sm text-rose-700">Enter a number above 0{rule.how === 'down' && rule.unit === 'percent' ? ' and below 100' : ''}, with at most 2 decimals.</p> : null}
      </Card>
      {valid ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <span className="text-sm">
              <b>{taken.length} prices change.</b> {rows.length - taken.length > 0 ? `${rows.length - taken.length} stay. ` : ''}
              {wrong.length > 0 ? <span role="alert" className="font-semibold text-rose-700">{wrong.length} cannot be saved: see the last column.</span> : null}
            </span>
            <span className="flex gap-2">
              {wrong.length > 0 ? <Button onClick={() => setLeft(new Set([...left, ...wrong.map((r) => r.variantId)]))}>Leave these {wrong.length} out</Button> : null}
              <Button tone="primary" disabled={taken.length === 0 || wrong.length > 0} onClick={() => setConfirm({ rows: taken, note: ruleText(rule) })}>Save the new prices</Button>
            </span>
          </div>
          <ReportTable title="Old and new prices" file="price-change" rows={rows} columns={columns} keyOf={(r) => r.variantId} empty="No item is chosen." subtitle={ruleText(rule)} />
        </>
      ) : null}
      <Loaded view={past}>{(list) => <Past list={list} />}</Loaded>
      {confirm ? (
        <Modal
          title="Save the new prices?" onClose={() => (busy ? undefined : setConfirm(null))}
          footer={<div className="flex justify-end gap-2"><Button disabled={busy} onClick={() => setConfirm(null)}>Back</Button><Button tone="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : `Change ${confirm.rows.length} prices`}</Button></div>}
        >
          <div className="space-y-2 text-sm">
            <p>{confirm.note}. {confirm.rows.length} sizes, {nPairs(confirm.rows.reduce((a, r) => a + r.item.pairs, 0))}.</p>
            {confirm.rows.some((r) => r.warning) ? <p className="text-amber-900">{confirm.rows.filter((r) => r.warning).length} of them have a warning in the last column.</p> : null}
            {needsClosedShifts(confirm.rows) ? <p className="text-amber-900">The shift of every counter must be closed first, because the MRP changes or a floor price goes up.</p> : <p>Bills made without internet at the old price are still accepted for 3 days.</p>}
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}

function Past({ list }: { list: readonly PriceChange[] }) {
  const { designs, variants, staff } = useData();
  const [open, setOpen] = useState<PriceChange | null>(null);
  return (
    <Card title="Last price changes">
      {list.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
        <ul className="space-y-1 text-sm">
          {list.map((c) => (
            <li key={c.id}><button type="button" className="text-left text-indigo-700 hover:underline" onClick={() => setOpen(c)}>{formatDateTime(c.at)}, {staff.find((s) => s.id === c.staffId)?.name}: {c.note} ({c.lines.length} sizes)</button></li>
          ))}
        </ul>
      )}
      {open ? (
        <Modal title={open.note} size="xl" onClose={() => setOpen(null)}>
          <ReportTable
            title="Changed prices" file="changed-prices" rows={open.lines} keyOf={(l) => l.variantId} subtitle={formatDateTime(open.at)}
            columns={[
              { head: 'Item', value: (l) => variantLabel(l.variantId, designs, variants) },
              { head: 'Price before', kind: 'money', value: (l) => l.list[0] }, { head: 'Price after', kind: 'money', value: (l) => l.list[1] },
              { head: 'MRP before', kind: 'money', value: (l) => l.mrp[0] }, { head: 'MRP after', kind: 'money', value: (l) => l.mrp[1] },
              { head: 'Floor before', kind: 'money', value: (l) => l.floor[0] }, { head: 'Floor after', kind: 'money', value: (l) => l.floor[1] },
            ]}
          />
        </Modal>
      ) : null}
    </Card>
  );
}
