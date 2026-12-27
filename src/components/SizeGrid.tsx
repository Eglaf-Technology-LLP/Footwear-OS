import { useMemo, useState } from 'react';
import { ScanBarcode, Search } from 'lucide-react';
import { findByTag } from '../data/cart';
import { designColours, type DesignColour } from '../data/lots';
import { useData } from '../data/store';
import type { Batch, Variant } from '../data/types';
import { matchesWords, parseQuery, searchText } from '../lib/search';
import { CameraButton } from './CameraScan';
import type { Notify } from './kit';
import { DesignImage } from './DesignImage';

/** Finds a design and colour by name, number or a scanned tag. */
export function DesignSearch({ onPick, notify, label = 'Add a design' }: { onPick: (group: DesignColour, scanned?: Variant) => void; notify: Notify; label?: string }) {
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const groups = useMemo(() => designColours(designs, variants), [designs, variants]);
  const found = useMemo(() => {
    const q = parseQuery(query);
    return groups.filter((g) => matchesWords(q, searchText([g.design.name, g.design.designNo, g.design.category, g.design.searchTerms, g.design.brand ?? '', g.colour]))).slice(0, 8);
  }, [groups, query]);
  const pick = (g: DesignColour, v?: Variant) => {
    setQuery('');
    setOpen(false);
    onPick(g, v);
  };
  const scan = (code: string) => {
    const tag = findByTag(code, variants, batches);
    const g = tag && groups.find((x) => x.variants.some((v) => v.id === tag.variant.id));
    if (g) pick(g, tag.variant);
    else notify('Tag not recognised', 'error');
  };
  return (
    <div>
      <div className="flex items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-slate-300 focus-within:ring-2 focus-within:ring-brand-500">
        <Search size={16} className="shrink-0 text-slate-400" />
        <input
          aria-label={label}
          placeholder="Design name, number or tag"
          className="w-full bg-transparent py-2.5 text-sm outline-none"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            if (/^\d{12}$/.test(query.trim())) scan(query);
            else if (found[0]) pick(found[0]);
          }}
        />
        <CameraButton once onCode={scan} />
      </div>
      {open ? (
        <div className="mt-1 grid gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200 sm:grid-cols-2">
          {found.map((g) => (
            <button key={g.key} type="button" onClick={() => pick(g)} className="flex items-center gap-2 rounded-lg p-1.5 text-left text-sm hover:bg-slate-100">
              <DesignImage design={g.design} className="h-8 w-12 shrink-0" />
              <span className="min-w-0 truncate">
                {g.design.name} <span className="text-xs text-slate-500">{g.design.designNo}{g.colour ? ` · ${g.colour}` : ''}</span>
              </span>
            </button>
          ))}
          {found.length === 0 ? <p className="p-2 text-sm text-slate-500">Nothing matches.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** One box per size. `hint` is the small line under a box; `warn` colours it. */
export function SizeInputs({
  variants, value, onChange, label, hint,
}: {
  variants: readonly Variant[];
  value: (variantId: string) => number;
  onChange: (variantId: string, qty: number) => void;
  /** Read out before the size: "Pairs to send". */
  label: string;
  hint?: (variantId: string) => { text: string; warn?: boolean };
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {variants.map((v) => {
        const n = value(v.id);
        const h = hint?.(v.id);
        return (
          <label key={v.id} className="block w-16 text-center">
            <span className="num block text-xs font-semibold text-slate-600">{v.size}</span>
            <input
              aria-label={`${label} size ${v.size}`}
              inputMode="numeric"
              autoComplete="off"
              className={`num w-full rounded-lg px-1 py-2 text-center text-base font-semibold ring-1 outline-none focus:ring-2 focus:ring-brand-500 ${n ? 'bg-emerald-50 ring-emerald-300' : 'bg-white ring-slate-300'}`}
              value={n || ''}
              onChange={(e) => onChange(v.id, Number(e.target.value.replace(/\D/g, '').slice(0, 4)))}
            />
            {h ? <span className={`num block text-[11px] leading-tight ${h.warn ? 'font-semibold text-rose-700' : 'text-slate-500'}`}>{h.text}</span> : null}
          </label>
        );
      })}
    </div>
  );
}

/** Scanner box: every Enter is one pair. */
export function ScanBox({ onScan, notify }: { onScan: (batch: Batch, variant: Variant) => void; notify: Notify }) {
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const [code, setCode] = useState('');
  const scan = (text: string) => {
    const tag = findByTag(text, variants, batches);
    if (tag) onScan(tag.batch, tag.variant);
    else notify('Tag not recognised. Type the pairs instead.', 'error');
  };
  return (
    <div className="flex items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-slate-300 focus-within:ring-2 focus-within:ring-brand-500">
      <ScanBarcode size={18} className="shrink-0 text-slate-400" />
      <input
        aria-label="Scan a tag"
        placeholder="Scan each tag, or type the pairs below"
        className="w-full bg-transparent py-2.5 text-sm outline-none"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !code.trim()) return;
          setCode('');
          scan(code);
        }}
      />
      <CameraButton onCode={scan} />
    </div>
  );
}

export function GroupTitle({ group }: { group: DesignColour }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <DesignImage design={group.design} className="h-10 w-14 shrink-0" />
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{group.design.name}</div>
        <div className="text-xs text-slate-500">{group.design.designNo}{group.colour ? ` · ${group.colour}` : ''}</div>
      </div>
    </div>
  );
}
