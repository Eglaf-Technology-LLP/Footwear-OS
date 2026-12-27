import { useMemo, useState } from 'react';
import { ClipboardCheck, Search } from 'lucide-react';
import { DesignImage } from '../../components/DesignImage';
import { CameraButton } from '../../components/CameraScan';
import { Button } from '../../components/ui';
import { findByTag } from '../../data/cart';
import { stockByVariant } from '../../data/count';
import { stockByBatch } from '../../data/selectors';
import { LIVE } from '../../data/mode';
import { shelfKey, useShelves } from '../../data/shelves';
import { useCounter, useData, useStockCount } from '../../data/store';
import type { Variant } from '../../data/types';
import { compareSizes } from '../../domain/sizes';
import { matchesWords, parseQuery, searchText } from '../../lib/search';
import { theEngine } from '../../live/account';
import { PlacePicker } from '../../live/PlacePicker';
import { CATEGORIES } from '../counter/ProductGrid';
import { CountReview } from './CountReview';
import { PastCounts } from './PastCounts';

export type Notify = (message: string, tone?: 'info' | 'warn' | 'error') => void;

/**
 * Counting the shelf by scanning tags or typing pairs. The person counting is not shown the
 * system's figure; the owner or a manager sees the differences in the review and saves them.
 */
export function CountPage({ notify }: { notify: Notify }) {
  const staff = useData((s) => s.staff);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const movements = useData((s) => s.movements);
  const locationId = useData((s) => s.settings.locationId);
  const activeId = useCounter((s) => s.activeStaffId);
  const rows = useStockCount((s) => s.rows);
  const setRow = useStockCount((s) => s.setRow);
  const clearCount = useStockCount((s) => s.clearCount);
  const locations = useData((s) => s.locations);
  const countPlace = useStockCount((s) => s.place);
  const active = staff.find((s) => s.id === activeId);
  const canReview = active?.role === 'owner' || active?.role === 'manager';

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const shelves = useShelves((s) => s.at);
  const [byShelf, setByShelf] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  const system = useMemo(() => stockByVariant(batches, stockByBatch(movements, locationId)), [batches, movements, locationId]);
  const shown = useMemo(() => {
    const q = parseQuery(query);
    const shelfOf = (id: string) => shelves[shelfKey(id, locationId)] ?? '~';
    const list = byShelf ? [...designs].sort((a, b) => shelfOf(a.id).localeCompare(shelfOf(b.id), 'en-IN', { numeric: true })) : designs;
    return list.flatMap((d) => {
      if (category !== 'all' && d.category !== category) return [];
      const vs = variants
        .filter((v) => v.designId === d.id)
        .sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size));
      if (vs.length === 0) return [];
      const text = searchText([d.name, d.designNo, d.category, d.occasion, d.searchTerms, d.brand ?? '', ...new Set(vs.map((v) => v.colour))]);
      if (!/^\d+$/.test(query.trim()) && !matchesWords(q, text)) return [];
      return [{ design: d, variants: vs, colours: [...new Set(vs.map((v) => v.colour))] }];
    });
  }, [designs, variants, query, category, byShelf, shelves, locationId]);

  if (!active) return null;
  const counted = Object.keys(rows).length;
  const pairs = Object.values(rows).reduce((a, r) => a + r.count, 0);

  const type = (v: Variant, text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, 4);
    if (digits === '') return setRow(v.id, null, active.id);
    // Typing replaces the scans: the number typed is the whole count for this size.
    setRow(v.id, { count: Number(digits), scans: {}, expected: rows[v.id]?.expected ?? system.get(v.id) ?? 0 }, active.id);
  };

  const scan = (code: string) => {
    const found = findByTag(code, variants, batches);
    if (!found) return notify('Tag not recognised. Type the pairs instead.', 'error');
    const { variant, batch } = found;
    const row = rows[variant.id];
    const count = (row?.count ?? 0) + 1;
    setRow(
      variant.id,
      {
        count,
        scans: { ...row?.scans, [batch.id]: (row?.scans[batch.id] ?? 0) + 1 },
        expected: row?.expected ?? system.get(variant.id) ?? 0,
      },
      active.id,
    );
    const name = designs.find((d) => d.id === variant.designId)?.name ?? '';
    notify(`${name}, size ${variant.size}: ${count} counted`);
  };

  if (LIVE && counted > 0 && countPlace !== locationId) {
    const other = locations.find((l) => l.id === countPlace);
    return (
      <div className="mx-auto max-w-md space-y-3 p-10 text-center">
        <h1 className="text-lg font-semibold">A count of {other?.name ?? 'another shop'} is not saved yet</h1>
        <p className="text-sm text-slate-600">{counted} sizes, {pairs} pairs were counted there. Finish it first, or clear it.</p>
        <div className="flex justify-center gap-2">
          {other ? <Button tone="primary" onClick={() => theEngine().choosePlace(other.id)}>Go on with {other.name}</Button> : null}
          <Button
            onClick={() => {
              if (window.confirm('Clear everything counted so far?')) clearCount();
            }}
          >
            Clear
          </Button>
        </div>
      </div>
    );
  }
  if (reviewing && canReview) {
    return <CountReview staffId={active.id} isOwner={active.role === 'owner'} notify={notify} onBack={() => setReviewing(false)} />;
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-3 p-4">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            <span className="rounded-xl bg-brand-100 p-2 text-brand-700"><ClipboardCheck size={20} /></span> Count stock
          </h1>
          <p className="text-sm text-slate-500">
            Scan each tag, or type the pairs on the shelf. Type 0 when a size has none; a size left empty is not counted and does not change.
          </p>
          {LIVE ? <div className="mt-2 max-w-sm"><PlacePicker disabled={counted > 0} /></div> : null}
        </div>

        <div className="sticky top-0 z-10 space-y-2 bg-slate-100 py-2">
          <div className="flex items-center gap-2 rounded-2xl bg-white px-3 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-brand-500">
            <Search size={18} className="text-slate-400" />
            <input
              className="w-full bg-transparent py-3 text-base outline-none"
              placeholder="Scan a tag, or find a design"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && /^\d{12}$/.test(query.trim())) {
                  scan(query.trim());
                  setQuery('');
                }
              }}
            />
            <CameraButton onCode={scan} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={category === c.id}
                onClick={() => setCategory(c.id)}
                className={`rounded-full px-3 py-1 text-sm font-medium ${
                  category === c.id ? 'bg-brand-800 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {c.label}
              </button>
            ))}
            {Object.keys(shelves).some((k) => k.endsWith(`|${locationId}`)) ? (
              <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={byShelf} onChange={(e) => setByShelf(e.target.checked)} /> In order of shelves</label>
            ) : null}
            <span className="num ml-auto text-sm font-semibold">
              {counted} sizes, {pairs} pairs counted
            </span>
            {counted > 0 ? (
              <Button
                tone="ghost"
                onClick={() => {
                  if (window.confirm('Clear everything counted so far?')) clearCount();
                }}
              >
                Clear
              </Button>
            ) : null}
            <Button
              tone="primary"
              disabled={counted === 0}
              onClick={() =>
                canReview ? setReviewing(true) : notify('The count is kept. Ask the owner or a manager to enter their PIN and review it.', 'warn')
              }
            >
              Review differences
            </Button>
          </div>
        </div>

        {shown.map(({ design, variants: vs, colours }) => (
          <section
            key={design.id}
            aria-label={design.name}
            className="flex flex-wrap items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200"
          >
            <DesignImage design={design} className="h-12 w-18" />
            <div className="w-44 min-w-0">
              <div className="truncate font-semibold">{design.name}</div>
              <div className="text-xs text-slate-500">{design.designNo}{shelves[shelfKey(design.id, locationId)] ? ` · shelf ${shelves[shelfKey(design.id, locationId)]}` : ''}</div>
            </div>
            <div className="flex flex-1 flex-col gap-2">
              {colours.map((colour) => (
                <div key={colour} className="flex flex-wrap items-end gap-1.5">
                  {colours.length > 1 ? <span className="w-16 truncate pb-2 text-xs font-medium">{colour || 'No colour'}</span> : null}
                  {vs
                    .filter((v) => v.colour === colour)
                    .map((v) => {
                      const row = rows[v.id];
                      return (
                        <label key={v.id} className="block w-14 text-center">
                          <span className="num block text-xs font-semibold text-slate-600">{v.size}</span>
                          <input
                            aria-label={`Counted size ${v.size}${v.colour ? ` ${v.colour}` : ''}`}
                            inputMode="numeric"
                            autoComplete="off"
                            className={`num w-full rounded-lg px-1 py-2 text-center text-base font-semibold ring-1 outline-none focus:ring-2 focus:ring-brand-500 ${
                              row ? 'bg-emerald-50 ring-emerald-300' : 'bg-white ring-slate-300'
                            }`}
                            value={row ? String(row.count) : ''}
                            onChange={(e) => type(v, e.target.value)}
                          />
                        </label>
                      );
                    })}
                </div>
              ))}
            </div>
          </section>
        ))}
        {shown.length === 0 ? <p className="p-8 text-center text-slate-500">Nothing matches.</p> : null}

        <PastCounts isOwner={active.role === 'owner'} />
      </div>
    </div>
  );
}
