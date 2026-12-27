import { useMemo, useState } from 'react';
import { PartySelect, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { formatQty, jobProgress, materialPools, type Job } from '../../data/karigar';
import { closeJob, giveJob, issueMaterial, useKarigar } from '../../data/karigarStore';
import { LIVE } from '../../data/mode';
import type { Pay } from '../../data/moneyRules';
import { addDays } from '../../data/payables';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';

import * as live from '../../live/actions/karigar';
import { LivePay } from '../../live/OfficeMoney';
import { SIZE_RUNS, compareSizes } from '../../domain/sizes';
import { amountOf, countOf } from '../payables/MoneyParts';
import { CATEGORY_DEFAULTS } from '../stockin/catalog';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { MaterialPicker, readMaterials, readQty } from './MaterialDialogs';

interface DialogProps {
  notify: Notify;
  onClose: () => void;
}

export function wholeNumber(text: string, label: string): number {
  if (text.trim() === '') return 0;
  if (!/^\d{1,4}$/.test(text.trim())) throw new Error(`${label}: pairs must be whole numbers`);
  return Number(text);
}

export function NewJobDialog({ notify, onClose, onSaved }: DialogProps & { onSaved: () => void }) {
  const me = useMe();
  const { designs, variants } = useData();
  const materials = useKarigar((s) => s.materials);
  const [karigarId, setKarigarId] = useState('');
  const [designId, setDesignId] = useState('');
  const [colour, setColour] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [rate, setRate] = useState('');
  const [dueOn, setDueOn] = useState(addDays(localDay(), 15));
  const [note, setNote] = useState('');
  const [material, setMaterial] = useState<Record<string, string>>({});
  const [advance, setAdvance] = useState('');
  const [pay, setPay] = useState<Pay>({ how: 'cash' });

  const design = designs.find((d) => d.id === designId);
  const own = variants.filter((v) => v.designId === designId && !v.colour.includes('(order '));
  const sizes = useMemo(() => {
    const run = CATEGORY_DEFAULTS.find((c) => c.id === design?.style)?.run;
    return [...new Set([...own.map((v) => v.size), ...(SIZE_RUNS.find((r) => r.id === run)?.sizes ?? [])])].sort(compareSizes);
  }, [designId, variants]);
  const pairs = Object.values(qty).reduce((a, t) => a + (Number(t) || 0), 0);

  const { busy, run } = useChange(notify);
  const read = () => {
    const wage = amountOf(rate, 'Wage');
    return {
      karigarId, dueOn, note, pay, advance: amountOf(advance, 'Advance'), staffId: me.id, material: readMaterials(material, materials),
      lines: sizes.map((size) => ({ designId, colour, size, qty: wholeNumber(qty[size] ?? '', `Size ${size}`), rate: wage })),
    };
  };
  const save = async () => {
    const ok = LIVE ? await run(async () => `Job ${await live.giveJob(read())} given`) : attempt(notify, () => `Job ${giveJob(read()).no} given`);
    if (ok) onSaved();
  };

  return (
    <Modal title="Give work to a karigar" size="lg" onClose={onClose} footer={<div className="flex items-center justify-between"><span className="num text-sm">{countOf(pairs, 'pair')}</span><Button tone="primary" disabled={busy} onClick={() => void save()}>Give work</Button></div>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Karigar"><PartySelect label="Karigar" kinds={['karigar']} value={karigarId} onChange={setKarigarId} /></Field>
          <Field label="Design">
            <select className={inputClass} value={designId} onChange={(e) => { setDesignId(e.target.value); setQty({}); setColour(variants.find((v) => v.designId === e.target.value && !v.colour.includes('(order '))?.colour ?? ''); }}>
              <option value="">Choose…</option>
              {designs.filter((d) => d.style !== 'accessory').map((d) => <option key={d.id} value={d.id}>{d.name} · {d.designNo}</option>)}
            </select>
          </Field>
          <Field label="Colour"><input className={inputClass} value={colour} onChange={(e) => setColour(e.target.value)} /></Field>
          <Field label="Wage per pair"><RupeeInput value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        </div>
        {design ? (
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">Pairs in each size</p>
            <div className="flex flex-wrap gap-2">
              {sizes.map((s) => (
                <label key={s} className="w-14 text-center text-xs text-slate-600">
                  {s}
                  <input aria-label={`Pairs of size ${s}`} className={`num ${inputClass} text-center`} inputMode="numeric" value={qty[s] ?? ''} onChange={(e) => setQty({ ...qty, [s]: e.target.value })} />
                </label>
              ))}
            </div>
          </div>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Due date"><input type="date" className={inputClass} min={localDay()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
          <Field label="Note for the karigar (optional)"><input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <div>
          <p className="mb-1 text-sm font-semibold text-slate-700">Our material given</p>
          <MaterialPicker value={material} onChange={setMaterial} />
        </div>
        <Field label="Advance (optional)"><RupeeInput value={advance} onChange={(e) => setAdvance(e.target.value)} /></Field>
        {advance.trim() ? <LivePay value={pay} onChange={setPay} /> : null}
      </div>
    </Modal>
  );
}

export function IssueDialog({ job, notify, onClose }: DialogProps & { job: Job }) {
  const me = useMe();
  const materials = useKarigar((s) => s.materials);
  const [value, setValue] = useState<Record<string, string>>({});
  const { busy, run } = useChange(notify);
  const save = async () => {
    const done = `Material given for job ${job.no}`;
    const ok = LIVE
      ? await run(async () => { await live.issueMaterial(job.id, readMaterials(value, materials)); return done; })
      : attempt(notify, () => { issueMaterial(job.id, readMaterials(value, materials), me.id); return done; });
    if (ok) onClose();
  };
  return (
    <Modal title={`Material for job ${job.no}`} onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void save()}>Give material</Button></div>}>
      <MaterialPicker value={value} onChange={setValue} />
    </Modal>
  );
}

export function CloseJobDialog({ job, notify, onClose }: DialogProps & { job: Job }) {
  const me = useMe();
  const { materials, moves, receipts } = useKarigar();
  const held = [...materialPools(moves, job.id)].filter(([, p]) => p.qty > 0);
  const pending = jobProgress(job, receipts).pending;
  const [back, setBack] = useState<Record<string, string>>(() => Object.fromEntries(held.map(([id, p]) => [id, String(p.qty / 1000)])));
  const [charge, setCharge] = useState(false);
  const [reason, setReason] = useState('');
  let lost = 0;
  try {
    lost = held.reduce((a, [id, p]) => a + Math.max(0, p.qty - readQty(back[id] ?? '', '')), 0);
  } catch {
    lost = 1;
  }
  const { busy, run } = useChange(notify);
  const save = async () => {
    const read = () => ({ jobId: job.id, returned: readMaterials(back, materials), chargeLost: charge, reason, staffId: me.id });
    const done = `Job ${job.no} closed`;
    const ok = LIVE ? await run(async () => { await live.closeJob(read()); return done; }) : attempt(notify, () => { closeJob(read()); return done; });
    if (ok) onClose();
  };
  return (
    <Modal title={`Close job ${job.no}`} onClose={onClose} footer={<div className="flex justify-end"><Button tone="danger" disabled={busy} onClick={() => void save()}>Close job</Button></div>}>
      <div className="space-y-3">
        {pending > 0 ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{countOf(pending, 'pair')} not received. After closing they cannot be received on this job.</p> : null}
        {held.length > 0 ? <p className="text-sm text-slate-600">Material the karigar brought back. What is less than given counts as missing.</p> : null}
        <div className="grid grid-cols-2 gap-3">
          {held.map(([id, p]) => {
            const m = materials.find((x) => x.id === id);
            return (
              <Field key={id} label={`${m?.name} back (${m?.unit})`} hint={`${formatQty(p.qty)} with the karigar`}>
                <input className={`num ${inputClass}`} inputMode="decimal" value={back[id] ?? ''} onChange={(e) => setBack({ ...back, [id]: e.target.value })} />
              </Field>
            );
          })}
        </div>
        {lost > 0 ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={charge} onChange={(e) => setCharge(e.target.checked)} />
            Cut the missing material from the karigar&apos;s wages
          </label>
        ) : null}
        {pending > 0 || lost > 0 ? <Field label="Reason"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field> : null}
      </div>
    </Modal>
  );
}

