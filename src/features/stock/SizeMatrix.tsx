import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { DesignImage } from '../../components/DesignImage';
import { Button } from '../../components/ui';
import { inTransitByBatch, useTransfers } from '../../data/transfersStore';
import { LIVE } from '../../data/mode';
import { reservedByBatch } from '../../data/online';
import { useOnline } from '../../data/onlineStore';
import { useOrders } from '../../data/ordersStore';
import { keptByBatch, stockByBatch } from '../../data/selectors';
import { findDesigns, gapsAt, sizeMatrix, type Cell } from '../../data/sizeMatrix';
import { useData } from '../../data/store';
import type { Batch } from '../../data/types';
import { go } from '../../lib/router';
import { theEngine } from '../../live/account';
import { useLive } from '../../live/engine';
import { inputClass } from '../stockin/Field';

const PAGE = 25;

/** Every design as colour by size. Everybody may see it: it shows pairs, never a cost. */
export function SizeMatrix() {
  const { designs, variants, batches, movements, locations, settings } = useData();
  const webOrders = useOnline((s) => s.orders);
  const orders = useOrders();
  const transfers = useTransfers((s) => s.transfers);
  const onWay = useLive((s) => s.modules.transfers);
  const [place, setPlace] = useState('apart');
  const [query, setQuery] = useState('');
  const [missing, setMissing] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    if (LIVE) void theEngine().want('transfers').catch(() => undefined);
  }, []);

  const lotsOf = useMemo(() => {
    const map = new Map<string, Batch[]>();
    for (const b of batches) map.set(b.variantId, [...(map.get(b.variantId) ?? []), b]);
    return map;
  }, [batches]);
  const places = useMemo(
    () => locations.map((l) => {
      const kept = new Map(keptByBatch(l.id));
      for (const [id, n] of reservedByBatch(webOrders, l.id, Date.now())) kept.set(id, (kept.get(id) ?? 0) + n);
      return { id: l.id, name: l.name, pairs: stockByBatch(movements, l.id), kept, coming: inTransitByBatch(transfers, l.id) };
    }),
    [locations, movements, webOrders, orders, transfers],
  );
  const here = place === 'apart' || place === 'all' ? settings.locationId : place;
  const shown = useMemo(() => {
    const found = findDesigns(designs, variants, query);
    const at = place === 'apart' || place === 'all' ? places : places.filter((p) => p.id === place);
    return found.designs
      .map((d) => ({ gaps: gapsAt(d, variants, lotsOf, places, here, found.size), matrix: sizeMatrix(d, variants, lotsOf, at, place === 'apart' && places.length > 1) }))
      .filter((x) => !missing || x.gaps.length > 0);
  }, [designs, variants, lotsOf, places, place, here, query, missing]);
  const hereName = locations.find((l) => l.id === here)?.name ?? 'here';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" aria-label="Find a design or size" placeholder="Name, colour and size: mojdi maroon 8" className={`${inputClass} !w-72`} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Which place" className={`${inputClass} !w-56`} value={place} onChange={(e) => setPlace(e.target.value)}>
          <option value="apart">All places side by side</option>
          <option value="all">All places together</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        {locations.length > 1 ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} /> Only sizes missing in {hereName} that another place has
          </label>
        ) : null}
      </div>
      <p className="text-xs text-slate-500">
        The big number is the pairs on the shelf. Kept: promised to an order, so not free. Coming: sent from another place.
        {LIVE && onWay !== 'ready' ? ' Pairs on the way are not loaded yet; they need the internet.' : ''}
      </p>
      {shown.slice(0, limit).map(({ matrix: m, gaps }) => (
        <section key={m.design.id} aria-label={m.design.name} className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <div className="flex items-center gap-3">
            <DesignImage design={m.design} className="h-10 w-14 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{m.design.name}</div>
              <div className="text-xs text-slate-500">{m.design.designNo}</div>
            </div>
            <span className="num text-sm font-semibold">{m.pairs} pairs</span>
          </div>
          <div className="overflow-x-auto">
            <table className="num text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="min-w-36 px-2 py-1 text-left font-medium">{place === 'apart' && places.length > 1 ? 'Place' : 'Colour'}</th>
                  {m.sizes.map((s) => <th key={s} className="w-16 px-1 py-1 text-center font-medium">{s}</th>)}
                  <th className="px-2 py-1 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {m.rows.map((r) => (
                  <tr key={r.key} className="border-t border-slate-100">
                    <th scope="row" className="px-2 py-1 text-left font-medium">{r.label}</th>
                    {r.cells.map((c, i) => <td key={i} className="p-0.5 text-center">{c ? <CellBox cell={c} /> : null}</td>)}
                    <td className="px-2 py-1 text-right font-semibold">{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {gaps.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-2 text-sm text-amber-900">
              <span className="flex-1">
                Missing in {hereName}: {gaps.map((g) => `size ${g.variant.size}${g.variant.colour ? ` ${g.variant.colour}` : ''} (${g.at.map((a) => `${a.name} ${a.free}`).join(', ')})`).join('; ')}
              </span>
              <Button onClick={() => go('transfers')}><ArrowLeftRight size={15} /> Ask for a transfer</Button>
            </div>
          ) : null}
        </section>
      ))}
      {shown.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">Nothing matches.</p> : null}
      {shown.length > limit ? <Button onClick={() => setLimit(limit + PAGE * 4)}>Show more ({shown.length - limit} left)</Button> : null}
    </div>
  );
}

function CellBox({ cell: c }: { cell: Cell }) {
  const free = c.pairs - c.kept;
  return (
    <span className={`block rounded-lg py-1 ring-1 ${free <= 0 ? 'bg-rose-50 text-rose-700 ring-rose-200' : free === 1 ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-slate-50 ring-slate-200'}`}>
      <span className="block text-sm leading-tight font-bold">{c.pairs}</span>
      {c.kept > 0 ? <span className="block text-[10px] leading-tight">{c.kept} kept</span> : null}
      {c.coming > 0 ? <span className="block text-[10px] leading-tight text-indigo-700">{c.coming} coming</span> : null}
    </span>
  );
}
