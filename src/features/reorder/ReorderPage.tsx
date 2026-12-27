import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, MessageCircle, ShoppingCart } from 'lucide-react';
import { attempt, Card, downloadFile, Page, PartySelect, Table, Tabs, toCsv, useChange, useMe, waLink, type ModuleProps, type Notify } from '../../components/kit';
import { GroupTitle } from '../../components/SizeGrid';
import { Button, Stat } from '../../components/ui';
import { designColours, sumByVariant, variantLabel } from '../../data/lots';
import { useCareYear } from '../../live/actions/care';
import { LIVE } from '../../data/mode';
import { localDay } from '../../data/purchase';
import { askedOf } from '../../data/care';
import { brokenSizes, buyLines, buyText, oldStock, onOrder, orderStates, serverSpeed, suggestAll, type BuyLine, type OldStockRow, type PlacedOrder, type ReorderRules, type Suggestion } from '../../data/reorder';
import { useReorder } from '../../data/reorderStore';
import { stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import { inTransitByBatch, useTransfers } from '../../data/transfersStore';
import { openOrderPairs } from '../../data/wholesale';
import { useWholesale } from '../../data/wholesaleStore';
import { go } from '../../lib/router';
import { formatINR } from '../../domain/money';
import { formatDate, isValidMobile } from '../../lib/util';
import { closeVendorOrder, orderFromVendor, saveMinimums, saveRules } from '../../live/actions/stock';
import { Field, inputClass } from '../stockin/Field';
import { LowStock } from './LowStock';
import { useVendorOrders } from './useVendorOrders';
import { VendorOrders } from './VendorOrders';

type Tab = 'buy' | 'list' | 'orders' | 'low' | 'broken' | 'old';

export function ReorderPage({ notify }: ModuleProps) {
  const [tab, setTab] = useState<Tab>('buy');
  const data = useData();
  const transfers = useTransfers((s) => s.transfers);
  const { orders, dispatches } = useWholesale();
  const { rules, min, typed, placed: open, server } = useReorder();
  const vendorOrders = useVendorOrders();
  // With the closed orders too: they used up their part of the deliveries.
  const placed = vendorOrders.data ?? open;
  const [start, setStart] = useState<readonly BuyLine[]>([]);
  const minimums = useMinimums(notify);
  // Only adds to the sales: without it the suggestion is made as before.
  const { data: year } = useCareYear();
  const asked = useMemo(() => askedOf(year?.missed ?? []), [year]);
  const all = useMemo(
    () =>
      suggestAll(
        server ? { ...data, speed: serverSpeed(server, rules.countWholesale) } : data,
        {
          stock: stockByBatch(data.movements), onWay: inTransitByBatch(transfers), ordered: onOrder(placed, data.batches, data.purchases),
          promised: server ? new Map(Object.entries(server.promised)) : openOrderPairs(orders, dispatches, data.bills), min, asked,
        },
        rules,
      ),
    [data, transfers, orders, dispatches, rules, min, placed, server, asked],
  );
  const lines = useMemo(() => buyLines(all, typed, data.batches), [all, typed, data.batches]);
  return (
    <Page icon={ShoppingCart} title="Reorder" hint="Counts all stores and the godown together.">
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { id: 'buy', label: 'What to buy' }, { id: 'list', label: `Purchase list (${lines.reduce((a, l) => a + l.qty, 0)})` },
          { id: 'orders', label: 'Orders to vendors' }, { id: 'low', label: 'Low stock' },
          { id: 'broken', label: 'Broken sizes' }, { id: 'old', label: 'Old stock' },
        ]}
      />
      {tab === 'buy' ? <WhatToBuy all={all} minimums={minimums} notify={notify} /> : null}
      {tab === 'list' ? <PurchaseList lines={lines} skipped={[...all.values()].filter((s) => s.suggested > 0 && typed[s.variantId] === 0).map((s) => s.variantId)} placed={placed}
        onOrder={(l) => {
          setStart(l);
          setTab('orders');
        }}
        notify={notify} /> : null}
      {tab === 'orders' ? <VendorOrders view={vendorOrders} start={start} notify={notify} /> : null}
      {tab === 'low' ? <LowStock all={all} /> : null}
      {tab === 'broken' ? <Broken /> : null}
      {tab === 'old' ? <OldStock /> : null}
    </Page>
  );
}

/**
 * Minimums typed on the live shop go to the server a moment after the last key, together, so that filling
 * many boxes in a row does not wait for each one.
 */
function useMinimums(notify: Notify) {
  const [typed, setTyped] = useState<Record<string, number>>({});
  const work = useRef({ next: {} as Record<string, number>, timer: 0, busy: false });
  const flush = async () => {
    const w = work.current;
    if (w.busy) return;
    w.busy = true;
    while (Object.keys(w.next).length > 0) {
      const sent = w.next;
      w.next = {};
      try {
        await saveMinimums(sent);
      } catch (e) {
        notify(`Minimum not saved: ${e instanceof Error ? e.message : 'try again'}`, 'error');
      }
      // A box typed again meanwhile keeps its newer number.
      setTyped((t) => Object.fromEntries(Object.entries(t).filter(([id]) => id in w.next)));
    }
    w.busy = false;
  };
  useEffect(() => () => {
    window.clearTimeout(work.current.timer);
    void flush();
  }, []);
  const set = (ids: readonly string[], pairs: number) => {
    const patch = Object.fromEntries(ids.map((id) => [id, pairs]));
    Object.assign(work.current.next, patch);
    setTyped((t) => ({ ...t, ...patch }));
    window.clearTimeout(work.current.timer);
    work.current.timer = window.setTimeout(() => void flush(), 700);
  };
  return { typed, set };
}

/** Leaving the days box by a tap on the tick makes two changes at once; the second must not undo the first. */
function useRules(notify: Notify) {
  const [wanted, setWanted] = useState<ReorderRules | null>(null);
  const work = useRef({ next: null as ReorderRules | null, busy: false });
  const change = async (patch: Partial<ReorderRules>) => {
    const w = work.current;
    w.next = { ...(w.next ?? useReorder.getState().rules), ...patch };
    setWanted(w.next);
    if (w.busy) return;
    w.busy = true;
    try {
      for (let sent: ReorderRules | null = null; sent !== w.next; ) {
        sent = w.next;
        await saveRules(sent);
      }
      notify('Saved');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Not saved', 'error');
    }
    w.busy = false;
    w.next = null;
    setWanted(null);
  };
  return { wanted, change };
}

const digits = (text: string) => text.replace(/\D/g, '').slice(0, 4);

function WhatToBuy({ all, minimums, notify }: { all: ReadonlyMap<string, Suggestion>; minimums: ReturnType<typeof useMinimums>; notify: Notify }) {
  const me = useMe();
  const { designs, variants } = useData();
  const { rules, setRules, setMin: setMinHere, min: savedMin, typed, setTyped } = useReorder();
  const min = LIVE ? { ...savedMin, ...minimums.typed } : savedMin;
  const setMin = (ids: readonly string[], pairs: number) => (LIVE ? minimums.set(ids, pairs) : void attempt(notify, () => setMinHere(ids, pairs, me.id)));
  const live = useRules(notify);
  const shownRules = live.wanted ?? rules;
  const changeRules = (patch: Partial<ReorderRules>) => (LIVE ? void live.change(patch) : void attempt(notify, () => setRules({ ...rules, ...patch }, me.id)));
  /** null: nothing is typed, so the box shows the saved days, also when they change elsewhere. */
  const [days, setDays] = useState<string | null>(null);
  const [onlyBuy, setOnlyBuy] = useState(false);
  const groups = useMemo(() => designColours(designs, variants), [designs, variants]);
  const buy = (id: string) => typed[id] ?? all.get(id)?.suggested ?? 0;
  const shown = groups.filter((g) => !onlyBuy || g.variants.some((v) => buy(v.id) > 0));
  const small = 'num w-14 rounded-lg px-1 py-1.5 text-center ring-1 ring-slate-300 outline-none focus:ring-2 focus:ring-brand-500';
  return (
    <>
      <Card title="How the suggestion is made">
        <p className="text-sm text-slate-600">
          Keep the larger of your minimum and what sells in the days below, at the faster of the 30-day and 90-day speed. Pairs asked for and not here count like sales. Add pairs promised to retailers. Take off stock, pairs on the way and pairs already ordered.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <Field label="Keep stock for how many days">
            <input
              className={`${inputClass} w-28`} inputMode="numeric" value={days ?? String(shownRules.coverDays)}
              onChange={(e) => setDays(digits(e.target.value))}
              onBlur={() => {
                if (days !== null && Number(days) !== rules.coverDays) changeRules({ coverDays: Number(days) });
                setDays(null);
              }}
            />
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={shownRules.countWholesale} onChange={(e) => changeRules({ countWholesale: e.target.checked })} />
            Count wholesale sales in the speed
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={onlyBuy} onChange={(e) => setOnlyBuy(e.target.checked)} /> Show only what to buy
          </label>
          {Object.keys(minimums.typed).length > 0 || live.wanted ? <span role="status" className="pb-2 text-sm text-slate-500">Saving…</span> : null}
        </div>
      </Card>
      {shown.map((g) => {
        const first = min[g.variants[0]!.id];
        return (
          <section key={g.key} aria-label={g.design.name} className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <GroupTitle group={g} />
              <label className="flex items-center gap-2 text-xs text-slate-600">
                Minimum for every size
                <input
                  aria-label={`Minimum for every size of ${g.design.name}`} className={small} inputMode="numeric"
                  value={g.variants.every((v) => min[v.id] === first) ? (first ?? '') : ''}
                  onChange={(e) => setMin(g.variants.map((v) => v.id), Number(digits(e.target.value)))}
                />
              </label>
            </div>
            <div className="overflow-x-auto">
              <table className="num w-full text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>{['Size', 'Buy', 'Stock', 'Minimum', 'Coming', 'Sold 30 days', 'Sold 90 days', 'Not here, 30 days'].map((h) => <th key={h} className="px-2 py-1 text-center font-medium">{h}</th>)}<th className="px-2 py-1 text-left font-medium">How</th></tr>
                </thead>
                <tbody>
                  {g.variants.map((v) => {
                    const s = all.get(v.id);
                    if (!s) return null;
                    return (
                      <tr key={v.id} className="border-t border-slate-100 text-center">
                        <td className="px-2 py-1.5 font-semibold">{v.size}</td>
                        <td className="px-1 py-1">
                          <input
                            aria-label={`Buy size ${v.size}`} className={`${small} font-semibold ${buy(v.id) ? 'bg-emerald-50' : ''}`} inputMode="numeric" value={buy(v.id)}
                            onChange={(e) => attempt(notify, () => setTyped(v.id, Number(digits(e.target.value)), me.id))}
                          />
                        </td>
                        <td className={s.inStock <= 0 ? 'font-semibold text-rose-700' : ''}>{s.inStock}</td>
                        <td className="px-1"><input aria-label={`Minimum size ${v.size}`} className={small} inputMode="numeric" value={min[v.id] ?? ''} onChange={(e) => setMin([v.id], Number(digits(e.target.value)))} /></td>
                        <td>{s.onWay + s.ordered}</td><td>{s.sold30}</td><td>{s.sold90}</td><td className={s.asked30 ? 'font-semibold text-rose-700' : ''}>{s.asked30 || ''}</td>
                        <td className="min-w-64 px-2 py-1 text-left text-xs text-slate-600">
                          {s.how}
                          {typed[v.id] !== undefined && typed[v.id] !== s.suggested ? (
                            <button type="button" className="ml-1 text-brand-700 underline" onClick={() => attempt(notify, () => setTyped(v.id, null, me.id))}>You typed {typed[v.id]}. Use {s.suggested}</button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {shown.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">Nothing to buy now.</p> : null}
    </>
  );
}

function PurchaseList({ lines, skipped, placed, onOrder, notify }: { lines: readonly BuyLine[]; skipped: readonly string[]; placed: readonly PlacedOrder[]; onOrder: (lines: readonly BuyLine[]) => void; notify: Notify }) {
  const me = useMe();
  const { designs, variants, parties, settings, batches, purchases } = useData();
  const { placeOrder, closePlaced, setTyped } = useReorder();
  const { busy, run } = useChange(notify);
  const vendors = [...new Set(lines.map((l) => l.vendor))].sort();
  const csv = () => {
    const rows = lines.map((l) => {
      const v = variants.find((x) => x.id === l.variantId);
      const d = designs.find((x) => x.id === v?.designId);
      return [l.vendor, d?.designNo ?? '', d?.name ?? '', v?.colour ?? '', v?.size ?? '', l.qty];
    });
    downloadFile(`purchase-list-${localDay()}.csv`, toCsv([['Vendor', 'Design no.', 'Design', 'Colour', 'Size', 'Pairs'], ...rows]));
  };
  const waiting = orderStates(placed, batches, purchases).filter((x) => x.due > 0).reverse();
  return (
    <>
      {lines.length > 0 ? (
        <div className="flex justify-end"><Button onClick={csv}><Download size={16} /> Download CSV</Button></div>
      ) : (
        <p className="p-6 text-center text-sm text-slate-500">Nothing to buy. Set a minimum or type pairs in What to buy.</p>
      )}
      {skipped.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <span>You typed 0, so these are left out: {skipped.map((id) => variantLabel(id, designs, variants)).join(', ')}.</span>
          <Button onClick={() => attempt(notify, () => skipped.forEach((id) => setTyped(id, null, me.id)))}>Put them back</Button>
        </div>
      ) : null}
      {vendors.map((vendor) => {
        const own = lines.filter((l) => l.vendor === vendor);
        const text = buyText(own, designs, variants, settings.businessName);
        const mobile = parties.find((p) => p.name === vendor && (p.kind === 'vendor' || p.kind === 'karigar'))?.mobile ?? '';
        const link = isValidMobile(mobile) ? waLink(mobile, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;
        return (
          <Card key={vendor} title={vendor}>
            <pre className="font-sans text-sm whitespace-pre-wrap">{text}</pre>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"><MessageCircle size={16} /> WhatsApp</a>
              <Button onClick={() => void navigator.clipboard.writeText(text).then(() => notify('Copied'), () => notify('Could not copy. Select the text instead.', 'error'))}><Copy size={16} /> Copy</Button>
              {LIVE ? <OrderButton vendor={vendor} lines={own} notify={notify} /> : <Button onClick={() => attempt(notify, () => { placeOrder(vendor, own, me.id); return 'Marked as ordered. These pairs now count as coming.'; })}>Mark as ordered</Button>}
              <Button onClick={() => onOrder(own)}>Order with a day and a note</Button>
              {isValidMobile(mobile) ? null : <span className="text-xs text-slate-500">No mobile saved: WhatsApp asks whom to send it to.</span>}
            </div>
          </Card>
        );
      })}
      {waiting.length > 0 ? (
        <Card title="Ordered, not yet received">
          <ul className="space-y-2 text-sm">
            {waiting.map(({ order: o, due: left }) => (
              <li key={o.id} className="flex flex-wrap items-center gap-3">
                <span>{formatDate(o.at)} · {o.vendor} · {left} of {o.lines.reduce((a, l) => a + l.qty, 0)} pairs to come</span>
                <Button disabled={busy} onClick={() => LIVE ? void run(async () => { await closeVendorOrder(o.id); return 'Closed. The pairs are no longer expected.'; }) : attempt(notify, () => { closePlaced(o.id, me.id); return 'Closed. The pairs are no longer expected.'; })}>Rest is not coming</Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

/** Live, an order belongs to a vendor in the list. The name on the last lot may be missing there, or be there twice. */
function OrderButton({ vendor, lines, notify }: { vendor: string; lines: readonly BuyLine[]; notify: Notify }) {
  const parties = useData((s) => s.parties);
  const [chosen, setChosen] = useState('');
  const { busy, run } = useChange(notify);
  const same = parties.filter((p) => p.name === vendor && (p.kind === 'vendor' || p.kind === 'karigar'));
  const vendorId = same.length === 1 ? same[0]!.id : chosen;
  return (
    <>
      {same.length === 1 ? null : <div className="w-56"><PartySelect label={`Ordered from, for ${vendor}`} kinds={['vendor', 'karigar']} value={chosen} onChange={setChosen} /></div>}
      <Button
        disabled={busy || !vendorId}
        onClick={() => void run(async () => {
          await orderFromVendor(vendorId, lines);
          return 'Marked as ordered. These pairs now count as coming.';
        })}
      >
        {busy ? 'Saving…' : 'Mark as ordered'}
      </Button>
    </>
  );
}

function Broken() {
  const { designs, variants, batches, movements, locations, settings } = useData();
  const [place, setPlace] = useState(settings.locationId);
  const stockAt = useMemo(() => new Map(locations.map((l) => [l.id, sumByVariant(batches, stockByBatch(movements, l.id))])), [locations, batches, movements]);
  const rows = brokenSizes(designs, variants, stockAt.get(place) ?? new Map<string, number>());
  return (
    <>
      <Field label="Place" className="sm:w-72">
        <select className={inputClass} value={place} onChange={(e) => setPlace(e.target.value)}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </Field>
      <Table
        rows={rows}
        keyOf={(r) => r.key}
        empty="No broken sizes here."
        columns={[
          { head: 'Design', cell: (r) => <GroupTitle group={r} /> },
          { head: 'Missing sizes', cell: (r) => <b className="num text-rose-700">{r.missing.map((v) => v.size).join(', ')}</b> },
          { head: 'Pairs left', right: true, cell: (r) => r.left },
          {
            head: 'Other places have',
            cell: (r) => {
              const other = locations.filter((l) => l.id !== place).flatMap((l) => {
                const has = r.missing.filter((v) => (stockAt.get(l.id)?.get(v.id) ?? 0) > 0);
                return has.length ? [`${l.name}: ${has.map((v) => v.size).join(', ')}`] : [];
              });
              return <span className="block min-w-36">{other.length ? `${other.join('; ')} (use Transfers)` : 'None. Buy these, or clear the rest.'}</span>;
            },
          },
        ]}
      />
    </>
  );
}

function OldStock() {
  const me = useMe();
  const data = useData();
  const transfers = useTransfers((s) => s.transfers);
  const server = useReorder((s) => s.server);
  const isOwner = me.role === 'owner';
  const [over180, over90] = useMemo(() => {
    const stock = stockByBatch(data.movements);
    for (const [id, n] of inTransitByBatch(transfers)) stock.set(id, (stock.get(id) ?? 0) + n);
    const sales = server ? { ...data, speed: serverSpeed(server, true) } : data;
    return [oldStock(sales, stock, 180), oldStock(sales, stock, 90, 180)] as const;
  }, [data, transfers, server]);
  const sum = (rows: readonly OldStockRow[], pick: (r: OldStockRow) => number) => rows.reduce((a, r) => a + pick(r), 0);
  const table = (rows: readonly OldStockRow[]) => (
    <Table
      rows={rows}
      keyOf={(r) => r.key}
      empty="Nothing this old."
      columns={[
        { head: 'Design', cell: (r) => <span className="block min-w-36">{r.design.name}<br /><span className="text-xs text-slate-500">{r.design.designNo}{r.colour ? ` · ${r.colour}` : ''}</span></span> },
        { head: 'Sizes × pairs', cell: (r) => <span className="num block min-w-32">{r.sizes.map((s) => `${s.size}×${s.qty}`).join(', ')}</span> },
        { head: 'Pairs', right: true, cell: (r) => r.pairs },
        { head: 'Oldest, days', right: true, cell: (r) => r.days },
        { head: 'Last sold', cell: (r) => <span className="whitespace-nowrap">{r.lastSold ? formatDate(r.lastSold) : 'Never'}</span> },
        ...(isOwner ? [{ head: 'Money stuck', right: true, cell: (r: OldStockRow) => formatINR(r.money, true) }] : []),
      ]}
    />
  );
  return (
    <>
      <p className="text-sm text-slate-600">Pairs still here from lots received long ago. Old pairs can still be selling: check when the design last sold.{isOwner ? <> <button type="button" className="font-medium text-brand-700 underline" onClick={() => go('clearance')}>Lower their prices</button></> : null}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Pairs, 90 to 179 days" value={String(sum(over90, (r) => r.pairs))} />
        <Stat label="Pairs, 180 days and over" value={String(sum(over180, (r) => r.pairs))} />
        {isOwner ? <Stat label="Money stuck, 90 to 179 days" value={formatINR(sum(over90, (r) => r.money), true)} /> : null}
        {isOwner ? <Stat label="Money stuck, 180 days and over" value={formatINR(sum(over180, (r) => r.money), true)} /> : null}
      </div>
      <h2 className="text-sm font-semibold">180 days and over</h2>
      {table(over180)}
      <h2 className="text-sm font-semibold">90 to 179 days</h2>
      {table(over90)}
    </>
  );
}
