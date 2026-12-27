import { useMemo, useState } from 'react';
import { DesignImage } from '../../components/DesignImage';
import { useChange, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { placesFor, similarHere, wishText, type Wish } from '../../data/care';
import { nPairs } from '../../data/lots';
import { useData } from '../../data/store';
import type { Variant } from '../../data/types';
import { formatINR } from '../../domain/money';
import { normaliseSize } from '../../domain/sizes';
import { noteRequest } from '../../live/actions/care';
import { bringPair } from '../../live/actions/counterWork';
import { Field, inputClass } from '../stockin/Field';
import { useFree } from './useFree';

/** A customer wants a pair that is not here: where it is, what else fits, and a note of the lost sale. */
export function MissedDialog({ wish, staffId, mobile: known = '', pairsByVariant, onPick, onClose, notify }: {
  wish: Wish; staffId: string; mobile?: string; pairsByVariant: ReadonlyMap<string, number>; onPick: (variant: Variant) => void; onClose: () => void; notify: Notify;
}) {
  const data = useData();
  const free = useFree();
  const [size, setSize] = useState(wish.size ?? '');
  const [what, setWhat] = useState(wish.what ?? '');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState(known);
  const design = data.designs.find((d) => d.id === wish.designId);
  const asked: Wish = wish.variantId ? wish : { ...(design ? { designId: design.id } : { what }), ...(size.trim() ? { size: normaliseSize(size) } : {}) };
  const elsewhere = placesFor(asked, data, free).filter((p) => p.locationId !== data.settings.locationId);
  const others = useMemo(() => (design && asked.size ? similarHere(design, asked.size, data, pairsByVariant) : []), [design, asked.size, data.designs, data.variants, pairsByVariant]);
  const { busy, run } = useChange(notify);
  const variantId = asked.variantId ?? data.variants.find((v) => v.designId === asked.designId && v.size === asked.size)?.id;
  const save = () => {
    try {
      const r = noteRequest({ ...asked, name, mobile }, staffId);
      notify(`${wishText(r, data)}: ${r.mobile ? 'noted. You will see it under "Missed sizes" when it comes.' : 'noted as not here'}`);
      onClose();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Not saved', 'error');
    }
  };
  return (
    <Modal
      title="Not here" onClose={onClose}
      footer={<div className="flex justify-end gap-2"><Button onClick={onClose}>Back</Button><Button tone="accent" onClick={save}>{mobile.trim() ? 'Note it and tell them later' : 'Note: it was not here'}</Button></div>}
    >
      <div className="space-y-4">
        <p className="font-semibold">{design ? wishText(asked, data) : 'A pair that is not in our list'}</p>
        {wish.variantId ? null : (
          <div className="grid grid-cols-3 gap-3">
            {design ? null : <Field label="What was asked for" className="col-span-2"><input className={inputClass} autoFocus maxLength={100} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="White sports shoes" /></Field>}
            <Field label="Size"><input className={inputClass} maxLength={10} autoFocus={Boolean(design)} value={size} onChange={(e) => setSize(e.target.value)} /></Field>
          </div>
        )}
        {elsewhere.length > 0 ? (
          <section aria-label="At other places" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
            <h3 className="font-semibold">It is at another place</h3>
            <ul className="num space-y-1">
              {elsewhere.map((p) => {
                const place = data.locations.find((l) => l.id === p.locationId)?.name ?? '';
                return (
                  <li key={p.locationId} className="flex items-center justify-between gap-2">
                    <span>{place}: {nPairs(p.pairs)}</span>
                    {variantId ? <Button className="py-1 text-xs" disabled={busy} onClick={() => void run(async () => { await bringPair(variantId, p.locationId, staffId); return `${place} is asked for one pair. See Transfers.`; })}>Ask for one pair</Button> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {others.length > 0 ? (
          <section aria-label="Like it, in this size">
            <h3 className="mb-2 text-sm font-semibold">Like it, and here in size {asked.size}</h3>
            <div className="grid grid-cols-2 gap-2">
              {others.map((v) => {
                const d = data.designs.find((x) => x.id === v.designId)!;
                return (
                  <button key={v.id} type="button" onClick={() => onPick(v)} className="flex items-center gap-2 rounded-xl p-2 text-left ring-1 ring-slate-200 hover:bg-brand-50 hover:ring-brand-400">
                    <DesignImage design={d} className="h-9 w-14 shrink-0" />
                    <span className="min-w-0 text-xs"><span className="block truncate font-semibold">{d.name}</span><span className="num block text-slate-500">{[v.colour, formatINR(v.listPrice, true)].filter(Boolean).join(' · ')}</span></span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}
        <section aria-label="Tell them when it comes" className="border-t border-slate-100 pt-3">
          <h3 className="text-sm font-semibold">Tell them when it comes (only if they want)</h3>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Field label="Mobile"><input className={inputClass} inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label="Name"><input className={inputClass} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          </div>
          <p className="mt-1 text-xs text-slate-500">The number is used only for this message, and removed when it is done.</p>
        </section>
      </div>
    </Modal>
  );
}
