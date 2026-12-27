import { useEffect, useMemo, useState } from 'react';
import { TrendingDown } from 'lucide-react';
import { Card, Page, useChange, useMe, type ModuleProps } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Modal, Stat } from '../../components/ui';
import { clearance, FIRST_STEPS, stepsText, useClearSteps, type ClearRow, type ClearStep } from '../../data/clearance';
import { nPairs } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { changePricesHere, priceItems, usePriceChanges } from '../../data/priceChange';
import { salesSpeed, serverSpeed } from '../../data/reorder';
import { useReorder } from '../../data/reorderStore';
import { stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import { inTransitByBatch, useTransfers } from '../../data/transfersStore';
import { formatINR } from '../../domain/money';
import { go } from '../../lib/router';
import { theEngine } from '../../live/account';
import { usePriceTops } from '../../live/actions/care';
import { changePrices } from '../../live/actions/stockPlus';
import { Loaded, type View } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';

/** The highest price of each size before a change. */
function useTops(): View<ReadonlyMap<string, number>> {
  const here = usePriceChanges((s) => s.list);
  const { data: got, ...rest } = usePriceTops();
  const live = useMemo(() => got && new Map(Object.entries(got.tops)), [got]);
  const demo = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of here) for (const l of c.lines) map.set(l.variantId, Math.max(map.get(l.variantId) ?? 0, l.list[0]));
    return map;
  }, [here]);
  return { ...rest, data: LIVE ? live : demo };
}

/** Old pairs get a lower price by their age, never below the floor. The owner looks and says yes. */
export function ClearancePage({ notify }: ModuleProps) {
  const me = useMe();
  const d = useData();
  const transfers = useTransfers((s) => s.transfers);
  const server = useReorder((s) => s.server);
  const { steps } = useClearSteps();
  const tops = useTops();
  /** Ticks changed by hand; the rest follow the rule. */
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [confirm, setConfirm] = useState<{ rows: ClearRow[]; note: string } | null>(null);
  const { busy, run } = useChange(notify);
  useEffect(() => {
    if (LIVE) void theEngine().want('transfers').catch(() => undefined);
  }, []);
  const { rows, stuck } = useMemo(() => {
    const stock = stockByBatch(d.movements);
    for (const [id, n] of inTransitByBatch(transfers)) stock.set(id, (stock.get(id) ?? 0) + n);
    const speed = server ? serverSpeed(server, true) : salesSpeed(d.bills, d.salesReturns, true);
    return clearance(priceItems(d, stock), steps, { tops: tops.data ?? new Map(), sold30: new Map([...speed].map(([id, s]) => [id, s.sold30])), stock });
  }, [d.designs, d.variants, d.batches, d.movements, d.bills, d.salesReturns, transfers, server, steps, tops.data]);
  // A size that still sells needs no lower price.
  const on = (r: ClearRow) => ticked[r.variantId] ?? r.sold30 === 0;
  const taken = rows.filter(on);
  const pairs = (list: readonly ClearRow[]) => list.reduce((a, r) => a + r.item.pairs, 0);
  const setStep = (i: number, patch: Partial<ClearStep>) => useClearSteps.setState({ steps: steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const digits = (text: string, most: number) => Math.min(most, Number(text.replace(/\D/g, '').slice(0, 3)));
  const save = () => run(async () => {
    const n = LIVE ? await changePrices(confirm!.rows, confirm!.note) : changePricesHere(confirm!.rows, confirm!.note, me.id);
    setConfirm(null);
    setTicked({});
    return `${n} ${n === 1 ? 'price is' : 'prices are'} lower now`;
  });
  const columns: ReportColumn<ClearRow>[] = [
    { head: 'Lower', value: (r) => (on(r) ? 'yes' : 'no'), show: (r) => <input type="checkbox" aria-label={`Lower ${r.item.design.name} ${r.item.variant.colour} size ${r.item.variant.size}`} checked={on(r)} onChange={(e) => setTicked({ ...ticked, [r.variantId]: e.target.checked })} /> },
    { head: 'Design', value: (r) => `${r.item.design.designNo} ${r.item.design.name}` }, { head: 'Colour', value: (r) => r.item.variant.colour }, { head: 'Size', value: (r) => r.item.variant.size },
    { head: 'Pairs', kind: 'number', value: (r) => r.item.pairs, total: true }, { head: 'Days here', kind: 'number', value: (r) => r.item.days },
    { head: 'Price now', kind: 'money', value: (r) => r.oldList }, { head: 'New price', kind: 'money', value: (r) => r.list, show: (r) => <b>{formatINR(r.list)}</b> },
    { head: 'Off the first price', kind: 'percent', value: (r) => r.off }, { head: 'Floor price', kind: 'money', value: (r) => r.oldFloor }, { head: 'Money stuck', kind: 'money', value: (r) => r.item.pairs * r.item.cost, total: true },
    {
      head: 'Look at',
      value: (r) => [r.sold30 ? `Still sells: ${r.sold30} in 30 days` : '', r.atFloor ? 'Stopped at the floor' : '', r.warning ?? '', r.newer ? `${nPairs(r.newer)} of a newer lot get it too` : ''].filter(Boolean).join('. '),
    },
  ];
  return (
    <Page icon={TrendingDown} title="Clear old stock" hint="A lower price for pairs that stay too long, never below the floor. Only the owner can do this.">
      <Card title="How much off">
        <div className="flex flex-wrap items-end gap-4">
          {steps.map((s, i) => (
            <div key={i} className="flex gap-2">
              <Field label={`Step ${i + 1}: after days`} className="w-28"><input className={inputClass} inputMode="numeric" value={s.days || ''} onChange={(e) => setStep(i, { days: digits(e.target.value, 999) })} /></Field>
              <Field label="Percent off" className="w-24"><input aria-label={`Percent off in step ${i + 1}`} className={inputClass} inputMode="numeric" value={s.percent || ''} onChange={(e) => setStep(i, { percent: digits(e.target.value, 99) })} /></Field>
            </div>
          ))}
          {steps === FIRST_STEPS ? null : <Button tone="ghost" onClick={() => useClearSteps.setState({ steps: FIRST_STEPS })}>Back to 10, 20, 30</Button>}
        </div>
        <p className="mt-2 text-sm text-slate-600">Always counted from the first price, so a second cut is not a cut of a cut. The MRP and the tags stay as they are.</p>
      </Card>
      <Loaded view={tops}>
        {() => (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Old pairs that can go lower" value={String(pairs(rows))} />
              <Stat label="Money stuck in them" value={formatINR(rows.reduce((a, r) => a + r.item.pairs * r.item.cost, 0), true)} />
              <Stat label="Comes in if the ticked ones sell" value={formatINR(taken.reduce((a, r) => a + r.item.pairs * r.list, 0), true)} tone="good" />
              <Stat label="Old, already at the floor" value={nPairs(stuck.reduce((a, i) => a + i.pairs, 0))} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
              <span className="text-sm"><b>{taken.length} prices go down</b>, {nPairs(pairs(taken))}. Take the tick off where you do not want it.</span>
              <Button tone="accent" disabled={taken.length === 0} onClick={() => setConfirm({ rows: taken, note: stepsText(steps) })}>Lower these prices</Button>
            </div>
            <ReportTable title="Old stock and its new price" file="clear-old-stock" subtitle={stepsText(steps)} rows={rows} columns={columns} keyOf={(r) => r.variantId} empty="No old pairs whose price can go lower." />
            {stuck.length > 0 ? <p className="text-sm text-slate-600">{nPairs(stuck.reduce((a, i) => a + i.pairs, 0))} are old but stand at their floor price. To go lower, change the floor under <button type="button" className="font-medium text-brand-700 underline" onClick={() => go('price-change')}>Change prices</button>.</p> : null}
          </>
        )}
      </Loaded>
      {confirm ? (
        <Modal
          title="Lower these prices?" onClose={() => (busy ? undefined : setConfirm(null))}
          footer={<div className="flex justify-end gap-2"><Button disabled={busy} onClick={() => setConfirm(null)}>Back</Button><Button tone="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : `Yes, lower ${confirm.rows.length}`}</Button></div>}
        >
          <div className="space-y-2 text-sm">
            <p>{confirm.rows.length} sizes, {nPairs(pairs(confirm.rows))}. The new price holds in every store from now.</p>
            {confirm.rows.some((r) => r.warning) ? <p className="text-amber-900">{confirm.rows.filter((r) => r.warning).length} of them go below what they cost.</p> : null}
            <p className="text-slate-600">You can raise them again under Change prices.</p>
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
