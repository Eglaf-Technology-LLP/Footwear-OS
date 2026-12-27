import { useMemo, useState } from 'react';
import { FileUp, Lock, PackagePlus, Pencil, Plus, Search, Tags } from 'lucide-react';
import { DesignImage } from '../../components/DesignImage';
import { CameraButton } from '../../components/CameraScan';
import { Button } from '../../components/ui';
import { findByTag } from '../../data/cart';
import { checkDraft, localDay, type DraftLine } from '../../data/purchase';
import { LIVE } from '../../data/mode';
import { useCounter, useData, usePurchaseDraft } from '../../data/store';
import type { Batch, Design, Purchase } from '../../data/types';
import { formatINR } from '../../domain/money';
import { SIZE_RUNS, compareSizes } from '../../domain/sizes';
import { matchesWords, parseQuery, searchText } from '../../lib/search';
import { formatDate, uid } from '../../lib/util';
import { designColours } from '../../data/lots';
import { orderStates } from '../../data/reorder';
import { go } from '../../lib/router';
import { theEngine } from '../../live/account';
import { useVendorOrders } from '../reorder/useVendorOrders';
import { CATEGORY_DEFAULTS } from './catalog';
import { DesignDialog } from './DesignDialog';
import { Field, RupeeInput, inputClass } from './Field';
import { LineCard } from './LineCard';
import { LotDialog } from './LotDialog';
import { VendorDialog } from './VendorDialog';

type Notify = (message: string, tone?: 'info' | 'warn' | 'error') => void;

const rupeeText = (paise: number) => String(paise / 100);

/** Receiving stock: who it came from, what came, what it cost. Saving puts it in stock with a new lot. */
export function StockInPage({ notify, onPrintTags }: { notify: Notify; onPrintTags: (lotNo: number) => void }) {
  const staff = useData((s) => s.staff);
  const activeId = useCounter((s) => s.activeStaffId);
  const active = staff.find((s) => s.id === activeId);
  if (!active) return null;
  if (active.role !== 'owner' && active.role !== 'manager') {
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <Lock size={28} className="mx-auto text-slate-400" />
        <h1 className="mt-3 text-lg font-semibold">Only the owner or a manager can enter stock</h1>
        <p className="mt-1 text-sm text-slate-500">This page shows what each pair cost. Tap your name at the top to change person.</p>
      </div>
    );
  }
  return <StockIn staffId={active.id} isOwner={active.role === 'owner'} notify={notify} onPrintTags={onPrintTags} />;
}

function StockIn({
  staffId,
  isOwner,
  notify,
  onPrintTags,
}: {
  staffId: string;
  isOwner: boolean;
  notify: Notify;
  onPrintTags: (lotNo: number) => void;
}) {
  const settings = useData((s) => s.settings);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const purchases = useData((s) => s.purchases);
  const parties = useData((s) => s.parties);
  const vendors = useMemo(() => parties.filter((p) => p.kind === 'vendor' || p.kind === 'karigar'), [parties]);
  const receivePurchase = useData((s) => s.receivePurchase);
  const draft = usePurchaseDraft((s) => s.draft);
  const setDraft = usePurchaseDraft((s) => s.setDraft);
  const clearDraft = usePurchaseDraft((s) => s.clearDraft);

  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<'design' | 'vendor' | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [correcting, setCorrecting] = useState<number | null>(null);
  const [retag, setRetag] = useState<number | null>(null);
  const [saved, setSaved] = useState<{ lotNo: number; pairs: number } | null>(null);

  const check = useMemo(
    () => checkDraft(draft, { designs, variants, batches, purchases, parties }, settings),
    [draft, designs, variants, batches, purchases, parties, settings],
  );

  const matches = useMemo(() => {
    const q = parseQuery(query);
    if (!query.trim()) return [];
    return designs
      .filter((d) => {
        const colours = new Set(variants.filter((v) => v.designId === d.id).map((v) => v.colour));
        return (
          d.designNo.toLowerCase().includes(query.trim().toLowerCase()) ||
          matchesWords(q, searchText([d.name, d.designNo, d.category, d.occasion, d.searchTerms, d.brand ?? '', ...colours]))
        );
      })
      .slice(0, 6);
  }, [query, designs, variants]);

  const coloursOf = (designId: string) => [...new Set(variants.filter((v) => v.designId === designId).map((v) => v.colour))].filter(Boolean);

  /** Prices of the last lot of this design and colour, so a repeat order needs only pairs and cost. */
  const lastPrices = (designId: string, colour: string): Pick<DraftLine, 'list' | 'mrp' | 'floor'> | null => {
    const own = variants.filter((v) => v.designId === designId && v.colour.toLowerCase() === colour.trim().toLowerCase());
    let latest: Batch | undefined;
    for (const b of batches) {
      if (own.some((v) => v.id === b.variantId) && (!latest || b.lotNo > latest.lotNo)) latest = b;
    }
    const variant = own.find((v) => v.id === latest?.variantId);
    if (!latest || !variant) return null;
    return { list: rupeeText(variant.listPrice), mrp: rupeeText(variant.mrp), floor: rupeeText(latest.floorPrice) };
  };

  const addDesign = (d: Design, newColour?: string) => {
    const colour = newColour ?? coloursOf(d.id)[0] ?? '';
    const known = [...new Set(variants.filter((v) => v.designId === d.id).map((v) => v.size))].sort(compareSizes);
    const run = CATEGORY_DEFAULTS.find((c) => c.id === d.style)?.run;
    const line: DraftLine = {
      key: uid(),
      designId: d.id,
      colour,
      sizes: known.length > 0 ? known : (SIZE_RUNS.find((r) => r.id === run)?.sizes ?? []),
      qty: {},
      cost: '',
      ...(lastPrices(d.id, colour) ?? { list: '', mrp: '', floor: '' }),
    };
    setDraft({ lines: [...draft.lines, line] });
    setQuery('');
    setSaved(null);
  };

  /** A design that came before still has its old tag: every scan is one more pair of that size. */
  const scan = (code: string) => {
    const tag = findByTag(code, variants, batches);
    if (!tag) return notify('Tag not recognised. Find the design by name.', 'error');
    const { designId, colour, size } = tag.variant;
    const { lines } = usePurchaseDraft.getState().draft;
    const old = lines.find((l) => l.designId === designId && l.colour.trim().toLowerCase() === colour.toLowerCase());
    const line: DraftLine = old ?? { key: uid(), designId, colour, sizes: variants.filter((v) => v.designId === designId && v.colour === colour).map((v) => v.size).sort(compareSizes), qty: {}, cost: '', ...(lastPrices(designId, colour) ?? { list: '', mrp: '', floor: '' }) };
    const next = { ...line, sizes: line.sizes.includes(size) ? line.sizes : [...line.sizes, size].sort(compareSizes), qty: { ...line.qty, [size]: String(Number(line.qty[size] || 0) + 1) } };
    setDraft({ lines: old ? lines.map((l) => (l === old ? next : l)) : [...lines, next] });
    setSaved(null);
    notify(`${designs.find((d) => d.id === designId)?.name}, size ${size}: ${next.qty[size]}`);
  };

  const patchLine = (key: string, patch: Partial<DraftLine>) =>
    setDraft({ lines: draft.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });

  const { data: placed } = useVendorOrders();
  const waiting = useMemo(() => {
    const vendor = parties.find((p) => p.id === draft.vendorId);
    if (!vendor || draft.kind !== 'purchase' || !placed) return [];
    return orderStates(placed, batches, purchases).filter((s) => s.due > 0 && (s.order.vendorId ? s.order.vendorId === vendor.id : s.order.vendor === vendor.name)).reverse();
  }, [placed, batches, purchases, parties, draft.vendorId, draft.kind]);
  /** The pairs still to come of all open orders of this vendor. The person corrects what did not come. */
  const fillOrders = () => {
    const due = new Map<string, number>();
    for (const s of waiting) for (const l of s.lines) if (l.due > 0) due.set(l.variantId, (due.get(l.variantId) ?? 0) + l.due);
    const lines = designColours(designs, variants).filter((g) => g.variants.some((v) => due.has(v.id))).map((g): DraftLine => {
      const typed = draft.lines.find((l) => l.designId === g.design.id && l.colour.trim().toLowerCase() === g.colour.toLowerCase());
      const qty = Object.fromEntries(g.variants.flatMap((v) => (due.has(v.id) ? [[v.size, String(due.get(v.id))]] : [])));
      const sizes = [...new Set([...(typed?.sizes ?? []), ...g.variants.map((v) => v.size)])].sort(compareSizes);
      return { ...(typed ?? { key: uid(), designId: g.design.id, colour: g.colour, cost: '', ...(lastPrices(g.design.id, g.colour) ?? { list: '', mrp: '', floor: '' }) }), sizes, qty: { ...typed?.qty, ...qty } };
    });
    const keys = new Set(lines.map((l) => l.key));
    setDraft({ lines: [...draft.lines.filter((l) => !keys.has(l.key)), ...lines] });
  };

  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    if (!check.input) {
      setShowErrors(true);
      notify('Correct the marked fields first', 'warn');
      return;
    }
    setSaving(true);
    try {
      const purchase = LIVE ? await theEngine().receivePurchase(check.input) : receivePurchase(check.input, staffId);
      setSaved({ lotNo: purchase.lotNo, pairs: check.pairs });
      setShowErrors(false);
      clearDraft();
      notify(`Lot ${purchase.lotNo}: ${check.pairs} pairs are in stock`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The purchase was not saved', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
              <span className="rounded-xl bg-brand-100 p-2 text-brand-700"><PackagePlus size={20} /></span> Stock in
            </h1>
            <p className="text-sm text-slate-500">Each delivery becomes one lot, with its own cost and floor price.</p>
          </div>
          <Button onClick={() => go('stock-import')}><FileUp size={16} /> Bring in from Excel</Button>
        </div>

        {saved ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
            <span className="text-sm font-medium text-emerald-900">
              Lot {saved.lotNo} saved: {saved.pairs} pairs are in stock and can be billed.
            </span>
            <Button tone="success" onClick={() => onPrintTags(saved.lotNo)}>
              <Tags size={16} /> Print {saved.pairs} tags
            </Button>
          </div>
        ) : null}

        {retag !== null ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
            <span className="text-sm font-medium text-amber-900">
              The MRP or floor price of lot {retag} changed, so the tags on its pairs are wrong. Print new ones before selling.
            </span>
            <Button tone="warning" onClick={() => onPrintTags(retag)}>
              <Tags size={16} /> Print new tags
            </Button>
          </div>
        ) : null}

        <section aria-label="Delivery" className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <div className="mb-3 flex gap-1.5">
            {(['purchase', 'opening'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={draft.kind === k}
                onClick={() => setDraft({ kind: k })}
                className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                  draft.kind === k ? 'bg-brand-800 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {k === 'purchase' ? 'New delivery' : 'Old stock already in the shop'}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex items-end gap-1.5">
              <Field label={draft.kind === 'purchase' ? 'Vendor or karigar' : 'Vendor or karigar (if known)'} className="min-w-0 flex-1">
                <select aria-label="Vendor or karigar" className={inputClass} value={draft.vendorId} onChange={(e) => setDraft({ vendorId: e.target.value })}>
                  <option value="">Choose…</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Button onClick={() => setDialog('vendor')} aria-label="New vendor or karigar">
                <Plus size={18} />
              </Button>
            </div>
            <Field label="Vendor's bill number (optional)">
              <input className={inputClass} value={draft.vendorBillNo} onChange={(e) => setDraft({ vendorBillNo: e.target.value })} />
            </Field>
            <Field label="Date received">
              <input
                type="date"
                className={inputClass}
                max={localDay()}
                value={draft.receivedOn || localDay()}
                onChange={(e) => setDraft({ receivedOn: e.target.value })}
              />
            </Field>
            <Field label="Freight">
              <RupeeInput value={draft.freight} onChange={(e) => setDraft({ freight: e.target.value })} />
            </Field>
            <Field label="Packing">
              <RupeeInput value={draft.packing} onChange={(e) => setDraft({ packing: e.target.value })} />
            </Field>
            <Field label="Other charges">
              <RupeeInput value={draft.other} onChange={(e) => setDraft({ other: e.target.value })} />
            </Field>
            {settings.composition ? null : (
              <Field label="GST on the vendor's bill">
                <RupeeInput value={draft.gst ?? ''} onChange={(e) => setDraft({ gst: e.target.value })} />
              </Field>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Freight, packing and other charges are shared equally by every pair.{' '}
            {settings.composition
              ? 'Enter costs with GST.'
              : 'Enter costs without GST if you claim it back; include GST if you cannot.'}
          </p>
        </section>

        {waiting.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-brand-50 p-3 ring-1 ring-brand-200">
            <span className="text-sm text-brand-900">
              Ordered from this vendor and not yet received: {waiting.map((s) => `PO-${s.order.no ?? '?'}, ${s.due} pairs`).join('; ')}.
            </span>
            <Button onClick={fillOrders}>Fill in these pairs</Button>
          </div>
        ) : null}

        {draft.lines.map((l) => (
          <LineCard
            key={l.key}
            line={l}
            design={designs.find((d) => d.id === l.designId)}
            colours={coloursOf(l.designId)}
            isNew={!variants.some((v) => v.designId === l.designId)}
            summary={check.lines.get(l.key)}
            showErrors={showErrors}
            onChange={(patch) => patchLine(l.key, patch)}
            onColour={(colour) => patchLine(l.key, { colour, ...(l.list || l.mrp || l.floor ? {} : lastPrices(l.designId, colour)) })}
            onRemove={() => setDraft({ lines: draft.lines.filter((x) => x.key !== l.key) })}
          />
        ))}

        <section aria-label="Add a design" className="rounded-2xl border border-dashed border-slate-300 p-3">
          <div className="flex flex-wrap gap-2">
            <div className="flex min-w-60 flex-1 items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-brand-500">
              <Search size={17} className="text-slate-400" />
              <input
                className="w-full bg-transparent py-2.5 text-sm outline-none"
                placeholder="Add a design: name, colour, number or old tag"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || !/^\d{12}$/.test(query.trim())) return;
                  scan(query);
                  setQuery('');
                }}
              />
              <CameraButton onCode={scan} />
            </div>
            <Button onClick={() => setDialog('design')}>
              <Plus size={16} /> New design
            </Button>
          </div>
          {query.trim() ? (
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {matches.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => addDesign(d)}
                  className="flex items-center gap-3 rounded-xl bg-white p-2 text-left ring-1 ring-slate-200 hover:ring-brand-400"
                >
                  <DesignImage design={d} className="h-10 w-16" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{d.name}</span>
                    <span className="block text-xs text-slate-500">{d.designNo}</span>
                  </span>
                </button>
              ))}
              {matches.length === 0 ? <p className="p-2 text-sm text-slate-500">No design matches. Add it with New design.</p> : null}
            </div>
          ) : null}
        </section>

        <section aria-label="Total" className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="num text-sm text-slate-600">
              <span className="font-semibold text-slate-900">{check.pairs} pairs</span> · goods {formatINR(check.goods)} · charges{' '}
              {formatINR(check.charges)} · <span className="font-semibold text-slate-900">total {formatINR(check.goods + check.charges)}</span>
            </div>
            <div className="flex gap-2">
              {draft.lines.length > 0 ? (
                <Button
                  tone="ghost"
                  onClick={() => {
                    if (!window.confirm('Clear everything typed for this purchase?')) return;
                    clearDraft();
                    setShowErrors(false);
                  }}
                >
                  Clear
                </Button>
              ) : null}
              <Button tone="primary" onClick={() => void save()} disabled={saving}>
                {saving ? 'Saving…' : 'Save to stock'}
              </Button>
            </div>
          </div>
          {showErrors && check.errors.length > 0 ? (
            <p role="alert" className="mt-2 text-sm font-medium text-rose-700">
              {check.errors.join('. ')}
            </p>
          ) : null}
        </section>

        <PastLots purchases={purchases} batches={batches} isOwner={isOwner} onPrintTags={onPrintTags} onCorrect={setCorrecting} />
      </div>

      {correcting !== null ? (
        <LotDialog
          lotNo={correcting}
          staffId={staffId}
          onClose={() => setCorrecting(null)}
          onSaved={(tagsChanged) => {
            notify(`Lot ${correcting} corrected`);
            if (tagsChanged) setRetag(correcting);
            setCorrecting(null);
          }}
        />
      ) : null}

      {dialog === 'design' ? (
        <DesignDialog
          staffId={staffId}
          onClose={() => setDialog(null)}
          onSaved={(d, colour) => {
            setDialog(null);
            addDesign(d, colour);
          }}
        />
      ) : null}
      {dialog === 'vendor' ? (
        <VendorDialog
          staffId={staffId}
          onClose={() => setDialog(null)}
          onSaved={(v) => {
            setDialog(null);
            setDraft({ vendorId: v.id });
          }}
        />
      ) : null}
    </div>
  );
}

function PastLots({
  purchases,
  batches,
  isOwner,
  onPrintTags,
  onCorrect,
}: {
  purchases: readonly Purchase[];
  batches: readonly Batch[];
  isOwner: boolean;
  onPrintTags: (lotNo: number) => void;
  onCorrect: (lotNo: number) => void;
}) {
  return (
    <section aria-label="Lots received">
      <h2 className="mb-2 text-sm font-semibold text-slate-700">Lots received</h2>
      <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Lot</th>
              <th className="px-2 py-2 text-left font-medium">Received</th>
              <th className="px-2 py-2 text-left font-medium">From</th>
              <th className="px-2 py-2 text-left font-medium">Bill</th>
              <th className="px-2 py-2 text-right font-medium">Pairs</th>
              {isOwner ? <th className="px-2 py-2 text-right font-medium">Landed value</th> : null}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {purchases.map((p) => {
              const lot = batches.filter((b) => b.lotNo === p.lotNo);
              return (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="num px-3 py-2 font-medium">L{p.lotNo}</td>
                  <td className="px-2 py-2 whitespace-nowrap text-slate-500">{formatDate(`${p.receivedOn}T12:00:00`)}</td>
                  <td className="px-2 py-2">{lot[0]?.vendor}</td>
                  <td className="px-2 py-2 text-slate-500">{p.vendorBillNo ?? '–'}</td>
                  <td className="num px-2 py-2 text-right">{lot.reduce((a, b) => a + b.qtyReceived, 0)}</td>
                  {isOwner ? (
                    <td className="num px-2 py-2 text-right">{formatINR(lot.reduce((a, b) => a + b.landedCost * b.qtyReceived, 0), true)}</td>
                  ) : null}
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {isOwner ? (
                      <Button tone="ghost" className="py-1" onClick={() => onCorrect(p.lotNo)} aria-label={`Correct lot ${p.lotNo}`}>
                        <Pencil size={15} /> Correct
                      </Button>
                    ) : null}
                    <Button tone="ghost" className="py-1" onClick={() => onPrintTags(p.lotNo)}>
                      <Tags size={15} /> Tags
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
