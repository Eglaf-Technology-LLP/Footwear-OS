import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { CameraButton } from '../../components/CameraScan';
import { useChange, useMe, type ModuleProps } from '../../components/kit';
import { DesignSearch } from '../../components/SizeGrid';
import { Button, Modal } from '../../components/ui';
import { PROBLEMS, repairItem, type Problem, type Repair, type RepairInput } from '../../data/care';
import { findByTag } from '../../data/cart';
import type { DesignColour } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { addDays } from '../../data/period';
import { localDay, parseRupees } from '../../data/purchase';
import { useData } from '../../data/store';
import type { Bill } from '../../data/types';
import { shrinkPhoto } from '../../lib/photo';
import { formatDate } from '../../lib/util';
import { theEngine } from '../../live/account';
import { takeRepair } from '../../live/actions/care';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

interface Pair { batchId: string; bill?: Bill }

/** The pair is found by its bill, its tag or its design, because the lot tells which vendor made it. */
export function RepairForm({ start, notify, onClose, onSaved }: { start: Partial<RepairInput>; notify: ModuleProps['notify']; onClose: () => void; onSaved: (r: Repair) => void }) {
  const me = useMe();
  const data = useData();
  const { busy, run } = useChange(notify);
  const file = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<{ query: string; bills: Bill[] } | null>(null);
  const first = data.bills.find((b) => b.id === start.billId);
  const [query, setQuery] = useState(first?.billNo ?? '');
  const [pair, setPair] = useState<Pair | null>(null);
  const [group, setGroup] = useState<DesignColour | null>(null);
  const [how, setHow] = useState<'bill' | 'design' | 'other'>('bill');
  const [item, setItem] = useState('');
  const [kind, setKind] = useState<RepairInput['kind']>('complaint');
  const [problem, setProblem] = useState<Problem>('sole');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [note, setNote] = useState('');
  const [charge, setCharge] = useState('');
  const [dueOn, setDueOn] = useState(addDays(localDay(), 3));
  const [photo, setPhoto] = useState('');
  const q = query.trim().toUpperCase();
  const tag = findByTag(q, data.variants, data.batches);
  const bills = useMemo(() => {
    if (found?.query === q) return found.bills;
    if (q.length < 3) return [];
    return data.bills.filter((b) => b.status !== 'cancelled' && (b.billNo.includes(q) || b.customerMobile === q || (tag && b.lines.some((l) => l.batchId === tag.batch.id)))).slice(0, 5);
  }, [q, found, data.bills, tag?.batch.id]);
  const choose = (batchId: string, bill?: Bill) => {
    setPair({ batchId, ...(bill ? { bill } : {}) });
    if (!bill) return;
    if (!mobile && bill.customerMobile) setMobile(bill.customerMobile);
    if (!name) setName(data.parties.find((p) => p.id === bill.customerId)?.name ?? '');
  };
  // One pair on the bill it was opened from: nothing to choose.
  useEffect(() => {
    if (first?.lines.length === 1) choose(first.lines[0]!.batchId, first);
  }, []);
  const newest = (variantId: string) => data.batches.filter((b) => b.variantId === variantId).sort((a, b) => b.lotNo - a.lotNo)[0];
  const lot = data.batches.find((b) => b.id === pair?.batchId);

  const save = () => run(async () => {
    const paise = charge.trim() ? parseRupees(charge) : 0;
    if (paise === null) throw new Error('Enter the charge in rupees, or leave it empty');
    const r = await takeRepair({
      kind, problem, name, mobile, note, dueOn, charge: paise, ...(pair ? { batchId: pair.batchId, ...(pair.bill ? { billId: pair.bill.id } : {}) } : how === 'other' ? { item } : {}),
    }, photo, me.id);
    onSaved(r);
    return `Slip ${r.no} is made`;
  });
  return (
    <Modal
      title="Take a pair" size="lg" onClose={() => (busy ? undefined : onClose())}
      footer={<div className="flex justify-end gap-2"><Button disabled={busy} onClick={onClose}>Back</Button><Button tone="accent" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Make the slip'}</Button></div>}
    >
      <div className="space-y-4">
        <section aria-label="Which pair" className="space-y-2">
          <h3 className="text-sm font-semibold">Which pair</h3>
          {pair ? (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-emerald-200">
              <span><b>{repairItem(pair, data)}</b><br />{pair.bill ? `Bill ${pair.bill.billNo}, ${formatDate(pair.bill.billedAt)}. ` : ''}{lot ? `Lot ${lot.lotNo}${lot.vendor ? ` of ${lot.vendor}` : ''}` : ''}{pair.bill || how === 'bill' ? '' : ' (the newest lot)'}</span>
              <button type="button" aria-label="Another pair" className="rounded-lg p-1.5 hover:bg-emerald-100" onClick={() => setPair(null)}><X size={16} /></button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {([['bill', 'By bill or tag'], ['design', 'By design'], ['other', 'Not our pair']] as const).map(([id, text]) => (
                  <button key={id} type="button" aria-pressed={how === id} onClick={() => setHow(id)} className={`rounded-full px-3 py-1 text-sm font-medium ${how === id ? 'bg-brand-800 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}>{text}</button>
                ))}
              </div>
              {how === 'bill' ? (
                <>
                  <div className="flex items-center gap-1">
                    <input aria-label="Bill number, mobile or tag" className={inputClass} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Bill number, customer's mobile, or tag" />
                    <CameraButton once onCode={setQuery} />
                  </div>
                  <div className="space-y-1.5">
                    {bills.flatMap((b) => b.lines.map((l, i) => (
                      <button key={`${b.id}-${i}`} type="button" onClick={() => choose(l.batchId, b)} className="flex w-full flex-wrap justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm ring-1 ring-slate-200 hover:ring-brand-400">
                        <span className="font-semibold">{repairItem({ batchId: l.batchId }, data)}</span><span className="num text-slate-500">{b.billNo}, {formatDate(b.billedAt)}</span>
                      </button>
                    )))}
                    {tag ? <button type="button" onClick={() => choose(tag.batch.id)} className="w-full rounded-xl px-3 py-2 text-left text-sm ring-1 ring-slate-200 hover:ring-brand-400"><b>{repairItem({ batchId: tag.batch.id }, data)}</b>, without a bill</button> : null}
                    {q.length >= 3 && bills.length === 0 && !tag ? <p className="text-sm text-slate-500">No bill found{LIVE && found?.query !== q ? ' on this device' : ''}.</p> : null}
                    {LIVE && q.length >= 3 && found?.query !== q ? (
                      <Button disabled={busy} onClick={() => void run(async () => {
                        const answer = await theEngine().findBills(q, tag?.batch.id);
                        setFound({ query: q, bills: answer.bills });
                        return answer.bills.length === 0 ? 'No bill found on the server' : `${answer.bills.length} bill(s) found`;
                      })}>Search old bills and other counters</Button>
                    ) : null}
                  </div>
                </>
              ) : null}
              {how === 'design' ? (
                <>
                  <DesignSearch label="Find the design" notify={notify} onPick={(g, v) => { setGroup(g); const b = v && newest(v.id); if (b) setPair({ batchId: b.id }); }} />
                  {group ? <div className="flex flex-wrap gap-1.5"><span className="w-full text-sm">{group.design.name} {group.colour}: which size?</span>{group.variants.map((v) => <Button key={v.id} onClick={() => { const b = newest(v.id); if (b) setPair({ batchId: b.id }); }}>{v.size}</Button>)}</div> : null}
                </>
              ) : null}
              {how === 'other' ? <input aria-label="Which pair it is" className={inputClass} maxLength={100} value={item} onChange={(e) => setItem(e.target.value)} placeholder="Black leather shoes, size 9" /> : null}
            </>
          )}
        </section>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Mobile"><input className={inputClass} inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="Name"><input className={inputClass} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="What it is"><select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as RepairInput['kind'])}><option value="complaint">Complaint about our goods</option><option value="repair">Repair the customer asks for</option></select></Field>
          <Field label="Problem"><select className={inputClass} value={problem} onChange={(e) => setProblem(e.target.value as Problem)}>{Object.entries(PROBLEMS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></Field>
          <Field label="Promised day"><input type="date" className={inputClass} min={localDay()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
          <Field label="Charge (empty: free)"><RupeeInput value={charge} onChange={(e) => setCharge(e.target.value)} /></Field>
          <Field label="More about it (optional)" className="sm:col-span-2"><input className={inputClass} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <div className="flex items-center gap-3">
          <input
            ref={file} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Photo of the pair"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void shrinkPhoto(f, 640).then(setPhoto, (x: unknown) => notify(x instanceof Error ? x.message : 'The photo could not be read', 'error'));
            }}
          />
          <Button onClick={() => file.current?.click()}><Camera size={16} /> {photo ? 'Change photo' : 'Add photo'}</Button>
          {photo ? <><img src={photo} alt="The pair" className="h-14 rounded-lg" /><Button tone="ghost" onClick={() => setPhoto('')}>Remove photo</Button></> : <span className="text-xs text-slate-500">Shows how the pair was when it came.</span>}
        </div>
      </div>
    </Modal>
  );
}
