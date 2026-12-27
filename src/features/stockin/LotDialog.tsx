import { useEffect, useState } from 'react';
import { Button, Modal } from '../../components/ui';
import { isNewestLot, type LotEdit } from '../../data/lotCorrection';
import { LIVE } from '../../data/mode';
import { parseRupees } from '../../data/purchase';
import { useCounter, useData } from '../../data/store';
import type { Batch, Variant } from '../../data/types';
import { compareSizes } from '../../domain/sizes';
import { formatDateTime } from '../../lib/util';
import { theEngine } from '../../live/account';
import { correctLot as correctLotLive } from '../../live/actions/stock';
import { Field, RupeeInput, inputClass } from './Field';

interface Group {
  key: string;
  title: string;
  newest: boolean;
  sizes: { batch: Batch; variant: Variant }[];
  cost: string;
  list: string;
  mrp: string;
  floor: string;
}

const text = (paise: number) => String(paise / 100);

/** Puts typing mistakes in a saved lot right. Sizes that share the same prices are edited together. */
export function LotDialog({
  lotNo,
  staffId,
  onSaved,
  onClose,
}: {
  lotNo: number;
  staffId: string;
  onSaved: (tagsChanged: boolean) => void;
  onClose: () => void;
}) {
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const staff = useData((s) => s.staff);
  const history = useData((s) => s.lotCorrections);
  const correctLot = useData((s) => s.correctLot);
  const cartLines = useCounter((s) => s.lines);

  const [groups, setGroups] = useState<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const batch of batches.filter((b) => b.lotNo === lotNo)) {
      const variant = variants.find((v) => v.id === batch.variantId);
      if (!variant) continue;
      const newest = isNewestLot(batch, batches);
      const key = [variant.designId, variant.colour, newest, batch.landedCost, batch.mrp, batch.floorPrice, newest && variant.listPrice].join('|');
      const group = map.get(key) ?? {
        key,
        title: `${designs.find((d) => d.id === variant.designId)?.name ?? 'Unknown'}${variant.colour ? `, ${variant.colour}` : ''}`,
        newest,
        sizes: [],
        cost: text(batch.landedCost),
        list: text(variant.listPrice),
        mrp: text(batch.mrp),
        floor: text(batch.floorPrice),
      };
      group.sizes.push({ batch, variant });
      map.set(key, group);
    }
    for (const g of map.values()) g.sizes.sort((a, b) => compareSizes(a.variant.size, b.variant.size));
    return [...map.values()];
  });
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(batches.filter((b) => b.lotNo === lotNo).map((b) => [b.id, String(b.qtyReceived)])),
  );
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locations = useData((s) => s.locations);
  const [place, setPlace] = useState(useData.getState().settings.locationId);
  const pairsChanged = groups.some((g) => g.sizes.some(({ batch }) => qty[batch.id] !== String(batch.qtyReceived)));
  useEffect(() => {
    if (LIVE) void theEngine().want('stock-in'); // the earlier corrections
  }, []);

  const patch = (key: string, p: Partial<Group>) => setGroups(groups.map((g) => (g.key === key ? { ...g, ...p } : g)));

  const save = () => {
    // A pair in the open bill holds the old prices, and the server would refuse that bill.
    const variantIds = new Set(groups.flatMap((g) => g.sizes.map((s) => s.variant.id)));
    if (!LIVE && cartLines.some((l) => variantIds.has(l.variantId))) {
      return setError('A pair of this design is in the open bill. Save or clear the bill first.');
    }
    const edits: LotEdit[] = [];
    for (const g of groups) {
      const [landedCost, listPrice, mrp, floorPrice] = [g.cost, g.list, g.mrp, g.floor].map(parseRupees);
      if (landedCost == null || mrp == null || floorPrice == null || (g.newest && listPrice == null)) {
        return setError(`${g.title}: enter valid amounts`);
      }
      for (const { batch } of g.sizes) {
        const q = qty[batch.id] ?? '';
        if (!/^\d+$/.test(q)) return setError(`${g.title}: enter the pairs of every size`);
        edits.push({ batchId: batch.id, qtyReceived: Number(q), landedCost, mrp, floorPrice, ...(g.newest ? { listPrice: listPrice! } : {}) });
      }
    }
    if (LIVE) {
      setBusy(true);
      setError(null);
      const opened = groups.flatMap((g) => g.sizes.map((s) => ({ ...s, newest: g.newest })));
      correctLotLive(lotNo, opened, edits, reason, place)
        .then((r) => onSaved(r.tagsChanged), (e: unknown) => setError(e instanceof Error ? e.message : 'Not saved'))
        .finally(() => setBusy(false));
      return;
    }
    try {
      onSaved(correctLot(lotNo, edits, reason, staffId).tagsChanged);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Not saved');
    }
  };

  const past = history.filter((h) => h.lotNo === lotNo);
  return (
    <Modal
      title={`Correct lot ${lotNo}`}
      size="lg"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span role="alert" className="text-sm font-medium text-rose-700">
            {error}
          </span>
          <div className="flex shrink-0 gap-2">
            <Button onClick={onClose}>Close</Button>
            <Button tone="primary" onClick={save} disabled={busy}>
              {busy ? 'Saving…' : 'Save correction'}
            </Button>
          </div>
        </div>
      }
    >
      <p className="mb-3 text-sm text-slate-600">
        For typing mistakes. If pairs are lost or damaged, use Count stock instead. Bills already made keep their old cost. If a size
        is missing here, enter it as a new delivery.
      </p>
      <div className="space-y-3">
        {groups.map((g) => (
          <section key={g.key} aria-label={g.title} className="rounded-xl p-3 ring-1 ring-slate-200">
            <h3 className="font-semibold">{g.title}</h3>
            <div className="mt-2 text-xs font-medium text-slate-600">Pairs received</div>
            <div className="mt-1 flex flex-wrap gap-2">
              {g.sizes.map(({ batch, variant }) => (
                <label key={batch.id} className="block w-14 text-center">
                  <span className="num block text-xs font-semibold text-slate-600">{variant.size}</span>
                  <input
                    aria-label={`Pairs received of size ${variant.size}`}
                    inputMode="numeric"
                    className="num w-full rounded-lg px-1 py-2 text-center font-semibold ring-1 ring-slate-300 outline-none focus:ring-2 focus:ring-indigo-500"
                    value={qty[batch.id] ?? ''}
                    onChange={(e) => setQty({ ...qty, [batch.id]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                  />
                </label>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Landed cost per pair" hint="With its share of freight">
                <RupeeInput value={g.cost} onChange={(e) => patch(g.key, { cost: e.target.value })} />
              </Field>
              {g.newest ? (
                <Field label="Selling price" hint="Today's price, all lots">
                  <RupeeInput value={g.list} onChange={(e) => patch(g.key, { list: e.target.value })} />
                </Field>
              ) : null}
              <Field label="MRP">
                <RupeeInput value={g.mrp} onChange={(e) => patch(g.key, { mrp: e.target.value })} />
              </Field>
              <Field label="Floor price">
                <RupeeInput value={g.floor} onChange={(e) => patch(g.key, { floor: e.target.value })} />
              </Field>
            </div>
          </section>
        ))}
        {LIVE && pairsChanged && locations.length > 1 ? (
          <Field label="The pairs are added or taken off at">
            <select className={inputClass} value={place} onChange={(e) => setPlace(e.target.value)}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        ) : null}
        <Field label="Reason for the correction">
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Typed the wrong cost" />
        </Field>
        {past.length > 0 ? (
          <section aria-label="Earlier corrections" className="text-xs text-slate-600">
            <h3 className="mb-1 font-semibold text-slate-700">Earlier corrections</h3>
            {past.map((h) => (
              <div key={h.id} className="num mb-2">
                {formatDateTime(h.at)}, {staff.find((s) => s.id === h.staffId)?.name}: {h.reason}
                {h.changes.map((c) => (
                  <div key={c} className="pl-3">
                    {c}
                  </div>
                ))}
              </div>
            ))}
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
