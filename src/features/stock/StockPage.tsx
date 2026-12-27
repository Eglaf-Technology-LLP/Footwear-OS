import { useMemo, useState } from 'react';
import { Boxes, ClipboardCheck, History, MapPin, Pencil } from 'lucide-react';
import { Tabs, useChange, type Notify } from '../../components/kit';
import { Button, Modal, Stat } from '../../components/ui';
import { DesignImage } from '../../components/DesignImage';
import { formatINR } from '../../domain/money';
import { stockByBatch } from '../../data/selectors';
import { LIVE } from '../../data/mode';
import { shelfKey, useShelves } from '../../data/shelves';
import { useCounter, useData } from '../../data/store';
import { isCounter, useLive } from '../../live/engine';
import type { Design } from '../../data/types';
import { compareSizes } from '../../domain/sizes';
import { go } from '../../lib/router';
import { daysSince } from '../../lib/util';
import { saveShelf } from '../../live/actions/stockPlus';
import { DesignDialog } from '../stockin/DesignDialog';
import { Field, inputClass } from '../stockin/Field';
import { Adjustments } from './Adjustments';
import { ItemHistory, type Item } from './ItemHistory';
import { SizeMatrix } from './SizeMatrix';
import { StockOnDay } from './StockOnDay';

type Tab = 'sizes' | 'matrix' | 'history' | 'day' | 'adjust';

/** Size-wise stock grid per design: gaps (broken sizes) and old lots are visible at a glance. */
export function StockPage({ notify }: { notify: Notify }) {
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const movements = useData((s) => s.movements);
  const locationId = useData((s) => s.settings.locationId);
  const staff = useData((s) => s.staff);
  const activeId = useCounter((s) => s.activeStaffId);
  const role = staff.find((s) => s.id === activeId)?.role;
  const isOwner = role === 'owner';
  const counter = useLive(isCounter);
  const canEdit = (isOwner || role === 'manager') && !counter;
  // The page is drawn behind the PIN pad too, when no one is at the device.
  const senior = canEdit;
  const [editing, setEditing] = useState<Design | null>(null);
  const [shelving, setShelving] = useState<Design | null>(null);
  const [chosen, setTab] = useState<Tab>('sizes');
  const tab = senior || !['day', 'adjust'].includes(chosen) ? chosen : 'sizes';
  const [item, setItem] = useState<Item | null>(null);
  const shelves = useShelves((s) => s.at);
  const shelfState = useLive((s) => s.modules.shelves);
  const canShelve = senior && (!LIVE || shelfState === 'ready');

  const view = useMemo(() => {
    const stock = stockByBatch(movements, locationId);
    let pairs = 0;
    let value = 0;
    let broken = 0;
    const rows = designs.map((d) => {
      const dvs = variants
        .filter((v) => v.designId === d.id)
        .sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size));
      const manyColours = new Set(dvs.map((v) => v.colour)).size > 1;
      const sizes = dvs.map((v) => {
        const vb = batches.filter((b) => b.variantId === v.id);
        const qty = vb.reduce((a, b) => a + (stock.get(b.id) ?? 0), 0);
        const cost = vb.reduce((a, b) => a + Math.max(0, stock.get(b.id) ?? 0) * b.landedCost, 0);
        const oldest = vb.filter((b) => (stock.get(b.id) ?? 0) > 0).map((b) => b.receivedAt).sort()[0];
        return { variant: v, qty, cost, oldest };
      });
      const total = sizes.reduce((a, s) => a + s.qty, 0);
      const oldest = sizes.map((s) => s.oldest).filter((x): x is string => Boolean(x)).sort()[0];
      const gaps = total > 0 ? sizes.filter((s) => s.qty <= 0).length : 0;
      pairs += total;
      value += sizes.reduce((a, s) => a + s.cost, 0);
      broken += gaps;
      return { design: d, manyColours, sizes, total, oldest, gaps };
    });
    return { rows, pairs, value, broken };
  }, [designs, variants, batches, movements, locationId]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl p-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            <span className="rounded-xl bg-brand-100 p-2 text-brand-700"><Boxes size={20} /></span> Stock by size
          </h1>
          {LIVE && counter ? null : <Button onClick={() => go('count')}>
            <ClipboardCheck size={16} /> Count stock
          </Button>}
        </div>
        <div className="mt-3">
          <Tabs
            value={tab}
            onChange={setTab}
            options={[
              { id: 'sizes', label: 'Sizes' }, { id: 'matrix', label: 'Size matrix' }, { id: 'history', label: 'Item history' },
              ...(senior ? [{ id: 'day' as const, label: 'Stock on a day' }, { id: 'adjust' as const, label: 'Adjustments' }] : []),
            ]}
          />
        </div>
        {tab === 'matrix' ? <div className="mt-4"><SizeMatrix /></div> : null}
        {tab === 'history' ? <div className="mt-4"><ItemHistory item={item} onItem={setItem} notify={notify} /></div> : null}
        {tab === 'day' ? <div className="mt-4"><StockOnDay /></div> : null}
        {tab === 'adjust' ? <div className="mt-4"><Adjustments notify={notify} /></div> : null}
        {tab === 'sizes' ? <>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Pairs in stock" value={String(view.pairs)} />
          <Stat label="Designs" value={String(view.rows.length)} />
          <Stat label="Broken sizes" value={String(view.broken)} hint="sizes at zero while others sell" tone={view.broken ? 'bad' : undefined} />
          {isOwner ? <Stat label="Stock value at cost" value={formatINR(view.value, true)} /> : <Stat label="Value" value="Owner only" />}
        </div>
        <div className="mt-4 space-y-2">
          {view.rows.map((r) => (
            <div key={r.design.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
              <div className="flex h-12 w-16 items-center justify-center rounded-lg bg-slate-50">
                <DesignImage design={r.design} className="h-10 w-16" />
              </div>
              <div className="w-48 min-w-0">
                <div className="truncate font-semibold">{r.design.name}</div>
                <div className="text-xs text-slate-500">
                  {r.design.designNo}
                  {r.oldest ? ` · oldest lot ${daysSince(r.oldest)} days` : ''}
                </div>
                {shelves[shelfKey(r.design.id, locationId)] ? <div className="flex items-center gap-1 text-xs font-medium text-brand-700"><MapPin size={12} /> Shelf {shelves[shelfKey(r.design.id, locationId)]}</div> : null}
              </div>
              <div className="flex flex-1 flex-wrap gap-1.5">
                {r.sizes.map((s) => (
                  <div
                    key={s.variant.id}
                    className={`num flex w-14 flex-col items-center rounded-lg py-1 text-xs ring-1 ${
                      s.qty <= 0 ? 'bg-rose-50 text-rose-700 ring-rose-200' : s.qty <= 1 ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-slate-50 ring-slate-200'
                    }`}
                    title={s.oldest ? `Oldest lot received ${daysSince(s.oldest)} days ago` : 'None in stock'}
                  >
                    <span className="text-[10px] text-slate-500">{s.variant.size}</span>
                    {r.manyColours ? <span className="w-full truncate px-0.5 text-center text-[10px]">{s.variant.colour || '–'}</span> : null}
                    <span className="text-sm font-bold">{s.qty}</span>
                  </div>
                ))}
              </div>
              <div className="num w-20 text-right text-sm font-semibold">{r.total} pairs</div>
              <Button
                tone="ghost" aria-label={`History of ${r.design.name}`} title="Item history"
                onClick={() => {
                  setItem({ designId: r.design.id, variantId: '' });
                  setTab('history');
                }}
              >
                <History size={15} />
              </Button>
              {canShelve ? <Button tone="ghost" aria-label={`Shelf of ${r.design.name}`} title="Shelf" onClick={() => setShelving(r.design)}><MapPin size={15} /></Button> : null}
              {canEdit ? (
                <Button tone="ghost" aria-label={`Change ${r.design.name}`} onClick={() => setEditing(r.design)}>
                  <Pencil size={15} />
                </Button>
              ) : null}
            </div>
          ))}
        </div>
        </> : null}
      </div>
      {shelving && activeId ? <ShelfDialog design={shelving} locationId={locationId} staffId={activeId} notify={notify} onClose={() => setShelving(null)} /> : null}
      {editing && activeId ? (
        <DesignDialog
          design={editing}
          staffId={activeId}
          onClose={() => setEditing(null)}
          onSaved={(d) => {
            setEditing(null);
            notify(`${d.name} saved`);
          }}
        />
      ) : null}
    </div>
  );
}

function ShelfDialog({ design, locationId, staffId, notify, onClose }: { design: Design; locationId: string; staffId: string; notify: Notify; onClose: () => void }) {
  const [shelf, setShelf] = useState(useShelves.getState().at[shelfKey(design.id, locationId)] ?? '');
  const place = useData((s) => s.locations.find((l) => l.id === locationId)?.name ?? 'this place');
  const { busy, run } = useChange(notify);
  const save = () => run(async () => {
    if (LIVE) await saveShelf(design.id, locationId, shelf);
    else useShelves.getState().setShelf(design.id, locationId, shelf, staffId);
    onClose();
    return shelf.trim() ? `${design.name} is on shelf ${shelf.trim()}` : `${design.name} has no shelf now`;
  });
  return (
    <Modal title={`Shelf of ${design.name}`} size="sm" onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void save()}>Save shelf</Button></div>}>
      <Field label={`Shelf or rack in ${place}`} hint="For example B3 or Rack 4. Leave it empty to take it away.">
        <input className={inputClass} maxLength={20} autoFocus value={shelf} onChange={(e) => setShelf(e.target.value)} />
      </Field>
    </Modal>
  );
}
