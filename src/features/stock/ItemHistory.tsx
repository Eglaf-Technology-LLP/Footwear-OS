import { useMemo, useState } from 'react';
import { type Notify } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { DesignSearch } from '../../components/SizeGrid';
import { Stat } from '../../components/ui';
import { paperNames } from '../../data/demoPapers';
import { variantLabel } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { dayOf, periodError, quickPeriod, type Period } from '../../data/period';
import { demoHistory, moveText, withBalance, type HistoryMove, type HistoryRow, type MoveKind } from '../../data/stockLedger';
import { useData } from '../../data/store';
import { compareSizes } from '../../domain/sizes';
import { formatDate, formatTime } from '../../lib/util';
import { bounds } from '../../live/papers';
import { Loaded, type View } from '../../live/period';
import { useServer } from '../../live/serverAnswer';
import { Field, inputClass } from '../stockin/Field';

export interface Item {
  designId: string;
  /** Empty: every size. */
  variantId: string;
}
interface Answer {
  stamp: string;
  opening: number;
  moves: { id: string; at: string; location_id: string; batch_id: string; kind: MoveKind; qty: number; staff_id: string | null; paper: string | null; reason: string | null; note: string | null }[];
}

function useHistory(item: Item | null, batchId: string, place: string, period: Period): View<{ opening: number; moves: HistoryMove[] }> {
  const d = useData();
  const ok = item && !periodError(period);
  const { data: got, ...rest } = useServer<Answer>('stock_history', ok
    ? { ...bounds(period), p_design: item.designId, p_variant: item.variantId || null, p_batch: batchId || null, p_location: place || null }
    : null);
  const live = useMemo(() => got && {
    opening: got.opening,
    moves: got.moves.map((m): HistoryMove => ({
      id: m.id, at: m.at, locationId: m.location_id, batchId: m.batch_id, kind: m.kind, qty: m.qty, ...(m.staff_id ? { staffId: m.staff_id } : {}),
      ...(m.paper ? { paper: m.paper } : {}), ...(m.reason ? { reason: m.reason } : {}), ...(m.note ? { note: m.note } : {}),
    })),
  }, [got]);
  const demo = useMemo(() => {
    if (LIVE || !ok) return null;
    const own = new Set(d.variants.filter((v) => v.designId === item.designId && (!item.variantId || v.id === item.variantId)).map((v) => v.id));
    const lots = new Set(d.batches.filter((b) => own.has(b.variantId) && (!batchId || b.id === batchId)).map((b) => b.id));
    return demoHistory(d.movements, lots, place || null, period, paperNames(d));
  }, [d, ok, item?.designId, item?.variantId, batchId, place, period.from, period.to]);
  return { ...rest, data: demo ?? live };
}

/** Every pair that came and went: day, place, why, on which paper, by whom, and what was left. */
export function ItemHistory({ item, onItem, notify }: { item: Item | null; onItem: (item: Item) => void; notify: Notify }) {
  const { designs, variants, batches, locations, staff } = useData();
  const [period, setPeriod] = useState<Period>(() => quickPeriod('month'));
  const [place, setPlace] = useState('');
  const [lot, setLot] = useState('');
  const design = designs.find((x) => x.id === item?.designId);
  const sizes = useMemo(() => variants.filter((v) => v.designId === item?.designId).sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size)), [variants, item?.designId]);
  const lots = item?.variantId ? batches.filter((b) => b.variantId === item.variantId).sort((a, b) => b.lotNo - a.lotNo) : [];
  const batchId = lots.some((b) => b.id === lot) ? lot : '';
  const view = useHistory(item, batchId, place, period);
  const rows = useMemo(() => view.data && withBalance(view.data.opening, view.data.moves), [view.data]);

  const columns = useMemo((): ReportColumn<HistoryRow>[] => {
    const batch = new Map(batches.map((b) => [b.id, b]));
    const variant = new Map(variants.map((v) => [v.id, v]));
    const size = (r: HistoryRow) => {
      const v = variant.get(batch.get(r.batchId)?.variantId ?? '');
      return v ? `${v.size}${v.colour ? ` ${v.colour}` : ''}` : '';
    };
    return [
      { head: 'Date', kind: 'date', value: (r) => dayOf(r.at) },
      { head: 'Time', value: (r) => formatTime(r.at) },
      { head: 'What', value: moveText },
      { head: 'Paper', value: (r) => r.paper ?? '' },
      { head: 'Size', value: size },
      { head: 'Lot', value: (r) => (batch.has(r.batchId) ? `L${batch.get(r.batchId)!.lotNo}` : '') },
      { head: 'Place', value: (r) => locations.find((l) => l.id === r.locationId)?.name ?? '' },
      { head: 'In', kind: 'number', value: (r) => r.in || null, total: (all) => all.reduce((a, r) => a + r.in, 0) },
      { head: 'Out', kind: 'number', value: (r) => r.out || null, total: (all) => all.reduce((a, r) => a + r.out, 0) },
      { head: 'Balance', kind: 'number', value: (r) => r.balance },
      { head: 'Person', value: (r) => staff.find((s) => s.id === r.staffId)?.name ?? '' },
      { head: 'Note', value: (r) => r.note ?? '' },
    ];
  }, [batches, variants, locations, staff]);

  return (
    <div className="space-y-3">
      <DesignSearch label="Find an item" notify={notify} onPick={(g, v) => onItem({ designId: g.design.id, variantId: v?.id ?? '' })} />
      {!item || !design ? <p className="p-8 text-center text-sm text-slate-500">Choose a design, or scan a tag, to see every pair that came and went.</p> : (
        <>
          <h2 className="text-base font-semibold">{design.name} <span className="text-sm font-normal text-slate-500">{design.designNo}</span></h2>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Size">
              <select className={inputClass} value={item.variantId} onChange={(e) => onItem({ ...item, variantId: e.target.value })}>
                <option value="">All sizes</option>
                {sizes.map((v) => <option key={v.id} value={v.id}>{v.size}{v.colour ? ` ${v.colour}` : ''}</option>)}
              </select>
            </Field>
            {item.variantId ? (
              <Field label="Lot">
                <select className={inputClass} value={batchId} onChange={(e) => setLot(e.target.value)}>
                  <option value="">All lots</option>
                  {lots.map((b) => <option key={b.id} value={b.id}>Lot {b.lotNo}, {formatDate(b.receivedAt)}</option>)}
                </select>
              </Field>
            ) : null}
            {locations.length > 1 ? (
              <Field label="Place">
                <select className={inputClass} value={place} onChange={(e) => setPlace(e.target.value)}>
                  <option value="">All places</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </Field>
            ) : null}
          </div>
          <PeriodPicker value={period} onChange={setPeriod} />
          {periodError(period) ? null : (
            <Loaded view={view}>
              {(data) => (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Stat label="At the start" value={String(data.opening)} />
                    <Stat label="Came in" value={String(rows!.reduce((a, r) => a + r.in, 0))} />
                    <Stat label="Went out" value={String(rows!.reduce((a, r) => a + r.out, 0))} />
                    <Stat label="At the end" value={String(rows!.at(-1)?.balance ?? data.opening)} />
                  </div>
                  <ReportTable
                    title="Item history" file={`history-${design.designNo}-${period.from}-${period.to}`} rows={rows!} columns={columns} keyOf={(r) => r.id} empty="Nothing came or went in these days."
                    subtitle={`${item.variantId ? variantLabel(item.variantId, designs, variants) : design.name}, ${formatDate(`${period.from}T12:00:00`)} to ${formatDate(`${period.to}T12:00:00`)}, ${data.opening} at the start`}
                  />
                </>
              )}
            </Loaded>
          )}
        </>
      )}
    </div>
  );
}
