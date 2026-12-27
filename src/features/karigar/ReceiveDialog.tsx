import { useMemo, useState } from 'react';
import { attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { formatQty, lineProgress, materialPools, planReceipt, suggestUsed, type Job, type ReceiveJobInput } from '../../data/karigar';
import { karigarMoney, receiveJob, useKarigar } from '../../data/karigarStore';
import { LIVE } from '../../data/mode';
import { allVouchers } from '../../data/books';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import * as live from '../../live/actions/karigar';
import { PayInfo } from './PayInfo';
import { amountOf, rupeeText } from '../payables/MoneyParts';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { readQty } from './MaterialDialogs';
import { wholeNumber } from './JobDialogs';

/** Some or all pairs of a job come back: they enter stock as a new lot, at material plus wage. */
export function ReceiveDialog({ job, notify, onClose }: { job: Job; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const data = useData();
  const { variants, batches, parties, settings } = data;
  const { materials, moves, receipts } = useKarigar();
  const progress = lineProgress(job, receipts);
  const pools = materialPools(moves, job.id);
  const held = [...pools].filter(([, p]) => p.qty > 0);
  const pending = [...progress.values()].reduce((a, p) => a + p.pending, 0);
  const nameOf = (id: string) => materials.find((m) => m.id === id)?.name ?? 'Material';
  const karigar = parties.find((p) => p.id === job.karigarId);
  const money = useMemo(() => karigarMoney(job.karigarId, allVouchers(data)), [job.karigarId, data]);

  const [good, setGood] = useState<Record<string, string>>({});
  const [bad, setBad] = useState<Record<string, string>>({});
  const [used, setUsed] = useState<Record<string, string>>({});
  const [wasted, setWasted] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [charge, setCharge] = useState(false);
  const [cut, setCut] = useState<string | null>(null);
  const [gst, setGst] = useState('');
  // Prices of the last lot of this design, so a repeat job needs only the pairs.
  const last = variants
    .filter((v) => v.designId === job.lines[0]?.designId && v.colour.toLowerCase() === job.lines[0]?.colour.toLowerCase())
    .flatMap((v) => batches.filter((b) => b.variantId === v.id).map((b) => ({ v, b })))
    .sort((a, b) => b.b.lotNo - a.b.lotNo)[0];
  const [list, setList] = useState(rupeeText(last?.v.listPrice ?? 0));
  const [mrp, setMrp] = useState(rupeeText(last?.v.mrp ?? 0));
  const [floor, setFloor] = useState(rupeeText(last?.b.floorPrice ?? 0));
  const priced = job.lines.every((l) => l.prices);

  const pairs = [...Object.values(good), ...Object.values(bad)].reduce((a, t) => a + (Number(t) || 0), 0);
  const anyBad = Object.values(bad).some((t) => Number(t) > 0);
  const usedText = (id: string) => used[id] ?? rupeeQty(suggestUsed(pools.get(id)!, pairs, pending));

  const read = (): ReceiveJobInput => ({
    jobId: job.id, chargeRejected: anyBad && charge, rejectReason: reason, cutAdvance: 0,
    lines: job.lines.map((l) => ({ lineId: l.id, good: wholeNumber(good[l.id] ?? '', `Size ${l.size}`), rejected: wholeNumber(bad[l.id] ?? '', `Size ${l.size}`) })),
    material: held.map(([id]) => ({ materialId: id, used: readQty(usedText(id), nameOf(id)), wasted: readQty(wasted[id] ?? '', nameOf(id)) })),
    ...(priced ? {} : { prices: { list: amountOf(list, 'Selling price'), mrp: amountOf(mrp, 'MRP'), floor: amountOf(floor, 'Floor price') } }),
    ...(gst.trim() ? { gst: amountOf(gst, 'GST') } : {}),
  });
  let plan: ReturnType<typeof planReceipt> | null = null;
  let problem = '';
  try {
    plan = planReceipt(read(), job, receipts, pools, nameOf);
  } catch (e) {
    problem = e instanceof Error ? e.message : '';
  }
  const suggestCut = plan ? Math.max(0, Math.min(money.advance, money.wages + plan.wages)) : 0;
  const cutText = cut ?? rupeeText(suggestCut);

  const { busy, run } = useChange(notify);
  const save = async () => {
    const all = () => ({ ...read(), cutAdvance: amountOf(cutText, 'Advance to cut') });
    const done = (lot: number | null | undefined) => (lot ? `Lot ${lot} is in stock. Print its tags from Tags.` : 'Rejected pairs noted');
    const ok = LIVE
      ? await run(async () => {
          // The same checks as below the form, with their plain words.
          planReceipt(read(), job, receipts, pools, nameOf);
          return done(await live.receiveJob(all()));
        })
      : attempt(notify, () => done(receiveJob(all(), me.id).lotNo));
    if (ok) onClose();
  };

  return (
    <Modal
      title={`Receive pairs of job ${job.no}`}
      size="lg"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-600">{pairs > 0 && problem ? problem : ''}</span>
          <Button tone="primary" className="shrink-0" disabled={busy} onClick={() => void save()}>Receive pairs</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-xs text-slate-500">Rejected means finished with. A pair that goes back for repair is still to come: leave it out.</p>
          {job.lines.filter((l) => progress.get(l.id)!.pending > 0).map((l) => (
            <div key={l.id} className="grid grid-cols-[1fr_5rem_5rem] items-end gap-2">
              <span className="pb-2 text-sm">Size <b>{l.size}</b> <span className="text-slate-500">{l.colour}, {progress.get(l.id)!.pending} to come</span></span>
              <Field label="Good"><input aria-label={`Good pairs of size ${l.size}`} className={`num ${inputClass}`} inputMode="numeric" value={good[l.id] ?? ''} onChange={(e) => setGood({ ...good, [l.id]: e.target.value })} /></Field>
              <Field label="Rejected"><input aria-label={`Rejected pairs of size ${l.size}`} className={`num ${inputClass}`} inputMode="numeric" value={bad[l.id] ?? ''} onChange={(e) => setBad({ ...bad, [l.id]: e.target.value })} /></Field>
            </div>
          ))}
        </div>
        {anyBad ? (
          <div className="space-y-2 rounded-xl bg-rose-50 p-3">
            <Field label="Why rejected"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={charge} onChange={(e) => setCharge(e.target.checked)} /> Cut the material of rejected pairs from the wages</label>
          </div>
        ) : null}
        {held.length > 0 ? (
          <div>
            <p className="mb-1 text-sm font-semibold text-slate-700">Our material in these pairs</p>
            {held.map(([id, p]) => (
              <div key={id} className="mb-2 grid grid-cols-[1fr_5rem_5rem] items-end gap-2">
                <span className="pb-2 text-sm">{nameOf(id)} <span className="text-slate-500">{formatQty(p.qty)} {materials.find((m) => m.id === id)?.unit} with karigar</span></span>
                <Field label="Used"><input aria-label={`${nameOf(id)} used`} className={`num ${inputClass}`} inputMode="decimal" value={usedText(id)} onChange={(e) => setUsed({ ...used, [id]: e.target.value })} /></Field>
                <Field label="Wasted"><input aria-label={`${nameOf(id)} wasted`} className={`num ${inputClass}`} inputMode="decimal" value={wasted[id] ?? ''} onChange={(e) => setWasted({ ...wasted, [id]: e.target.value })} /></Field>
              </div>
            ))}
          </div>
        ) : null}
        {priced ? null : (
          <div className="grid grid-cols-3 gap-3">
            <Field label="Selling price"><RupeeInput value={list} onChange={(e) => setList(e.target.value)} /></Field>
            <Field label="MRP"><RupeeInput value={mrp} onChange={(e) => setMrp(e.target.value)} /></Field>
            <Field label="Floor price"><RupeeInput value={floor} onChange={(e) => setFloor(e.target.value)} /></Field>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {money.advance > 0 ? <Field label="Advance to cut now" hint={`${karigar?.name} has ${formatINR(money.advance)}`}><RupeeInput value={cutText} onChange={(e) => setCut(e.target.value)} /></Field> : null}
          {karigar?.gstin && !settings.composition ? <Field label="GST on the karigar's bill"><RupeeInput value={gst} onChange={(e) => setGst(e.target.value)} /></Field> : null}
        </div>
        {plan ? <PayInfo plan={plan} showCost={me.role === 'owner'} /> : null}
      </div>
    </Modal>
  );
}

const rupeeQty = (q: number) => (q === 0 ? '' : String(q / 1000));
