import { useMemo, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { Card, useChange, useMe, type Notify } from '../../components/kit';
import { PeriodPicker } from '../../components/PeriodPicker';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { DesignSearch, GroupTitle, ScanBox, SizeInputs } from '../../components/SizeGrid';
import { Button, Modal } from '../../components/ui';
import { ADJUST_REASONS, adjustHere, freeAt, gstNote, takeBackHere, useAdjust, type Adjustment, type AdjustReason } from '../../data/adjust';
import { addScan, designColours, nPairs, NOTHING_PICKED, setTyped, sumByVariant, variantLabel, type LotQty, type Picked } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { dayOf, inPeriod, periodError, quickPeriod, type Period } from '../../data/period';
import { useData } from '../../data/store';
import { formatINR, type Paise } from '../../domain/money';
import { shrinkPhoto } from '../../lib/photo';
import { formatDate, formatDateTime } from '../../lib/util';
import { theEngine } from '../../live/account';
import { reverseAdjustment, saveAdjustment } from '../../live/actions/stockPlus';
import { bounds } from '../../live/papers';
import { loadError, Loaded, type View } from '../../live/period';
import { PlacePicker } from '../../live/PlacePicker';
import { useServer } from '../../live/serverAnswer';
import { Field, inputClass } from '../stockin/Field';

interface Answer {
  stamp: string;
  rows: {
    id: string; no: number; at: string; location_id: string; staff_id: string; reason: AdjustReason; note: string | null; photo: boolean;
    reverses: number | null; reversed_by: number | null; lots: { batch_id: string; qty: number }[]; value: Paise | null;
  }[];
}

function useAdjustments(period: Period): View<Adjustment[]> {
  const here = useAdjust((s) => s.list);
  const { data: got, ...rest } = useServer<Answer>('adjustment_list', periodError(period) ? null : bounds(period));
  const live = useMemo(() => got && got.rows.map((r): Adjustment => ({
    id: r.id, no: r.no, at: r.at, locationId: r.location_id, staffId: r.staff_id, reason: r.reason, lots: r.lots.map((l) => ({ batchId: l.batch_id, qty: l.qty })),
    ...(r.note ? { note: r.note } : {}), ...(r.photo ? { photo: true as const } : {}), ...(r.value !== null ? { value: r.value } : {}),
    ...(r.reverses ? { reverses: r.reverses } : {}), ...(r.reversed_by ? { reversedBy: r.reversed_by } : {}),
  })), [got]);
  return { ...rest, data: LIVE ? live : here.filter((a) => inPeriod(a.at, period)) };
}

/** Pairs damaged, lost, found, given away or used, one by one, without counting the shelf. */
export function Adjustments({ notify }: { notify: Notify }) {
  const [period, setPeriod] = useState<Period>(() => quickPeriod('month'));
  const view = useAdjustments(period);
  const [open, setOpen] = useState<Adjustment | null>(null);
  const { locations, staff } = useData();
  const owner = useMe().role === 'owner';
  const columns: ReportColumn<Adjustment>[] = [
    { head: 'No.', value: (a) => `SA-${a.no}` },
    { head: 'Date', kind: 'date', value: (a) => dayOf(a.at) },
    { head: 'Reason', value: (a) => (a.reverses ? `Takes back SA-${a.reverses}` : `${ADJUST_REASONS[a.reason].label}${a.reversedBy ? `, taken back by SA-${a.reversedBy}` : ''}`) },
    { head: 'Pairs', kind: 'number', value: (a) => a.lots.reduce((x, l) => x + l.qty, 0), total: true },
    ...(owner ? [{ head: 'Value at cost', kind: 'money' as const, value: (a: Adjustment) => a.value ?? null, total: true }] : []),
    { head: 'Place', value: (a) => locations.find((l) => l.id === a.locationId)?.name ?? '' },
    { head: 'Person', value: (a) => staff.find((s) => s.id === a.staffId)?.name ?? '' },
    { head: 'Note', value: (a) => a.note ?? '' },
  ];
  return (
    <div className="space-y-4">
      <NewAdjustment notify={notify} />
      <PeriodPicker value={period} onChange={setPeriod} />
      {periodError(period) ? null : (
        <Loaded view={view}>
          {(rows) => (
            <ReportTable
              title="Stock adjustments" file={`stock-adjustments-${period.from}-${period.to}`} rows={rows} columns={columns} keyOf={(a) => a.id} onOpen={setOpen}
              subtitle={`${formatDate(`${period.from}T12:00:00`)} to ${formatDate(`${period.to}T12:00:00`)}`} empty="No adjustment in these days."
            />
          )}
        </Loaded>
      )}
      {open ? <Detail a={open} notify={notify} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function NewAdjustment({ notify }: { notify: Notify }) {
  const me = useMe();
  const { designs, variants, batches, settings, locations, movements } = useData();
  const place = settings.locationId;
  const [reason, setReason] = useState<AdjustReason | ''>('');
  const [picked, setPicked] = useState<Picked>(NOTHING_PICKED);
  const [shown, setShown] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const { busy, run } = useChange(notify);
  const groups = useMemo(() => designColours(designs, variants), [designs, variants]);
  const free = useMemo(() => sumByVariant(batches, freeAt(place)), [batches, movements, place]);
  const pairs = Object.values(picked.count).reduce((a, n) => a + n, 0);
  const show = (key: string) => setShown((s) => (s.includes(key) ? s : [...s, key]));
  const gst = reason ? gstNote(reason, settings.composition) : null;

  const save = () => run(async () => {
    if (!reason) throw new Error('Choose the reason');
    if (pairs === 0) throw new Error('Enter the pairs');
    const input = { locationId: place, reason, note, picked, ...(photo ? { photo } : {}) };
    const no = LIVE ? await saveAdjustment(input) : adjustHere(input, me.id);
    setPicked(NOTHING_PICKED);
    setShown([]);
    setNote('');
    setPhoto('');
    setReason('');
    return `SA-${no} saved: ${nPairs(pairs)} ${reason === 'found' ? 'added to' : 'taken off'} the stock`;
  });
  return (
    <Card title="New adjustment">
      <div className="space-y-3">
        <PlacePicker disabled={pairs > 0} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Reason">
            <select className={inputClass} value={reason} onChange={(e) => setReason(e.target.value as AdjustReason)}>
              <option value="">Choose…</option>
              {(Object.keys(ADJUST_REASONS) as AdjustReason[]).map((r) => <option key={r} value={r}>{ADJUST_REASONS[r].label}</option>)}
            </select>
          </Field>
          <Field label="Note (optional)"><input className={inputClass} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <ScanBox
          notify={notify}
          onScan={(b, v) => {
            setPicked((p) => addScan(p, b));
            show(`${v.designId}|${v.colour}`);
          }}
        />
        <DesignSearch label="Find the pairs" notify={notify} onPick={(g) => show(g.key)} />
        {shown.flatMap((k) => groups.filter((g) => g.key === k)).map((g) => (
          <div key={g.key} className="flex flex-wrap items-center gap-3">
            <div className="w-56"><GroupTitle group={g} /></div>
            <SizeInputs
              variants={g.variants} label="Pairs of" value={(id) => picked.count[id] ?? 0} onChange={(id, n) => setPicked((p) => setTyped(p, id, n, batches))}
              hint={(id) => ({ text: `${free.get(id) ?? 0} free`, warn: reason !== 'found' && (picked.count[id] ?? 0) > (free.get(id) ?? 0) })}
            />
          </div>
        ))}
        {reason === 'single_shoe' ? <p className="text-sm text-slate-600">Enter the whole pair. When the other shoe turns up, take this adjustment back.</p> : null}
        {gst ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{gst}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={file} type="file" accept="image/*" aria-label="Photo of the pairs" className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void shrinkPhoto(f).then(setPhoto, (x: unknown) => notify(x instanceof Error ? x.message : 'The photo could not be read', 'error'));
            }}
          />
          <Button onClick={() => file.current?.click()}><Camera size={16} /> {photo ? 'Change photo' : 'Add photo'}</Button>
          {photo ? <><img src={photo} alt="The pairs" className="h-12 rounded-lg" /><Button tone="ghost" onClick={() => setPhoto('')}>Remove photo</Button></> : null}
          <Button tone="primary" className="ml-auto" disabled={busy || pairs === 0 || !reason} onClick={() => void save()}>
            {busy ? 'Saving…' : `Save ${pairs ? nPairs(pairs) : ''} at ${locations.find((l) => l.id === place)?.name ?? 'this place'}`}
          </Button>
        </div>
      </div>
    </Card>
  );
}

const lotText = (l: LotQty, d: ReturnType<typeof useData.getState>) => {
  const b = d.batches.find((x) => x.id === l.batchId);
  return `${variantLabel(b?.variantId ?? '', d.designs, d.variants)}, lot ${b?.lotNo ?? '?'}: ${l.qty > 0 ? '+' : '−'}${nPairs(Math.abs(l.qty))}`;
};

function Detail({ a, notify, onClose }: { a: Adjustment; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const d = useData();
  const [why, setWhy] = useState('');
  const [photo, setPhoto] = useState<string | null>(typeof a.photo === 'string' ? a.photo : null);
  const { busy, run } = useChange(notify);
  const loadPhoto = () => void theEngine().query<string | null>('adjustment_photo', { p_id: a.id }).then(setPhoto, (e: unknown) => notify(loadError(e), 'error'));
  const back = () => run(async () => {
    const no = LIVE ? await reverseAdjustment(a.id, why.trim()) : takeBackHere(a.id, why, me.id);
    onClose();
    return `SA-${a.no} is taken back by SA-${no}`;
  });
  const gst = a.reverses ? null : gstNote(a.reason, d.settings.composition);
  return (
    <Modal title={`Stock adjustment SA-${a.no}`} onClose={onClose} size="lg">
      <div className="space-y-3 text-sm">
        <p>{formatDateTime(a.at)}, {d.locations.find((l) => l.id === a.locationId)?.name}, {d.staff.find((s) => s.id === a.staffId)?.name}. {ADJUST_REASONS[a.reason].label}{a.note ? `: ${a.note}` : ''}</p>
        <ul className="list-disc pl-5">{a.lots.map((l) => <li key={l.batchId}>{lotText(l, d)}</li>)}</ul>
        {a.value !== undefined && me.role === 'owner' ? <p>At cost {formatINR(a.value)}</p> : null}
        {photo ? <img src={photo} alt="The pairs" className="max-h-72 rounded-xl" /> : a.photo ? <Button onClick={loadPhoto}><Camera size={16} /> Show photo</Button> : null}
        {gst ? <p className="rounded-xl bg-amber-50 p-3 text-amber-900">{gst}</p> : null}
        {a.reverses ? <p>It takes back SA-{a.reverses}.</p> : a.reversedBy ? <p>It was taken back by SA-{a.reversedBy}.</p> : (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Why take it back" className="flex-1"><input className={inputClass} value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
            <Button tone="danger" disabled={busy || why.trim().length < 3} onClick={() => void back()}>Take back</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
