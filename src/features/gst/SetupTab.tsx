import { useState } from 'react';
import { Card, Table, attempt, useChange, type Notify } from '../../components/kit';
import { Button } from '../../components/ui';
import type { GstPapers, Registration } from '../../data/gstBooks';
import { dueDates, type Filing } from '../../data/gstDates';
import { useGstDesk } from '../../data/gstDemo';
import { LIVE } from '../../data/mode';
import { localDay, parseRupees } from '../../data/purchase';
import { gstinCheckOk, isGstin } from '../../domain/gstin';
import { formatDate } from '../../lib/util';
import * as live from '../../live/actions/gst';
import { useLive } from '../../live/engine';
import { Field, inputClass } from '../stockin/Field';
import { HeadInputs, monthName, textOf } from './parts';

export function SetupTab({ p, r, month, notify }: { p: GstPapers; r: Registration; month: string; notify: Notify }) {
  return (
    <>
      <Dates r={r} month={month} />
      {r.composition ? null : <Opening key={r.key + JSON.stringify(p.openings)} p={p} r={r} month={month} notify={notify} />}
      {LIVE ? <AddNumber notify={notify} /> : null}
    </>
  );
}

function Dates({ r, month }: { r: Registration; month: string }) {
  const [chosen, setFiling] = useState<Filing>('monthly');
  const filing = r.composition ? 'composition' : chosen;
  return (
    <Card title={`What falls due for ${monthName(month)}`}>
      {r.composition ? null : (
        <Field label="You file" className="mb-2 max-w-64">
          <select className={inputClass} value={filing} onChange={(e) => setFiling(e.target.value as Filing)}>
            <option value="monthly">Every month</option>
            <option value="quarterly">Every three months (QRMP)</option>
          </select>
        </Field>
      )}
      <Table
        rows={dueDates(month, r.state, filing)}
        keyOf={(x) => x.form}
        empty="Nothing for this month."
        columns={[
          { head: 'By', cell: (x) => <span className={`whitespace-nowrap ${x.day < localDay() ? 'text-slate-500' : 'font-semibold'}`}>{formatDate(`${x.day}T12:00:00`)}</span> },
          { head: 'Form', cell: (x) => x.form },
          { head: 'What', cell: (x) => x.what },
        ]}
      />
      <p className="mt-2 text-xs text-slate-500">Only for information; this app does not know what is filed. The usual dates as in the rules on 27 December 2026. The government often moves a date, so check the portal.</p>
    </Card>
  );
}

function Opening({ p, r, month, notify }: { p: GstPapers; r: Registration; month: string; notify: Notify }) {
  const now = p.openings.find((o) => r.firmIds.includes(o.firm_id));
  const [start, setStart] = useState(now?.month ?? month);
  const [boxes, setBoxes] = useState(textOf(now ?? {}));
  const { busy, run } = useChange(notify);
  const fixed = p.returns.some((x) => r.firmIds.includes(x.firm_id));
  const read = () => {
    const [igst, cgst, sgst] = [boxes.igst, boxes.cgst, boxes.sgst].map((s) => (s.trim() === '' ? 0 : parseRupees(s)));
    if (igst == null || cgst == null || sgst == null || igst < 0 || cgst < 0 || sgst < 0) throw new Error('Enter valid amounts');
    return { igst, cgst, sgst };
  };
  const save = () => {
    const firm = now?.firm_id ?? r.firmIds[0]!;
    if (LIVE) return void run(async () => { await live.saveOpening(firm, start, read()); return 'Starting credit saved'; });
    attempt(notify, () => {
      useGstDesk.setState({ openings: [...useGstDesk.getState().openings.filter((o) => o.firm_id !== firm), { firm_id: firm, month: start, ...read() }] });
      return 'Starting credit saved';
    });
  };
  return (
    <Card title="Credit at the start">
      <p className="mb-2 text-sm text-slate-600">The balance of the electronic credit ledger on the portal when this month began. Enter it once; from then on the app carries the credit from month to month. Months before it are not counted.</p>
      <div className="space-y-2">
        <Field label="At the start of" className="max-w-48"><input type="month" className={inputClass} disabled={fixed} value={start} max={localDay().slice(0, 7)} onChange={(e) => e.target.value && setStart(e.target.value)} /></Field>
        <HeadInputs label="Credit in the ledger" value={boxes} onChange={setBoxes} />
        <Button tone="primary" disabled={busy || fixed} onClick={save}>Save starting credit</Button>
        {fixed ? <p className="text-xs text-slate-500">A return was already kept with this credit, so it stays.</p> : null}
      </div>
    </Card>
  );
}

function AddNumber({ notify }: { notify: Notify }) {
  const snapshot = useLive((s) => s.snapshot);
  const [form, setForm] = useState({ name: '', gstin: '', composition: false, place: '' });
  const { busy, run } = useChange(notify);
  if (!snapshot) return null;
  const save = () =>
    void run(async () => {
      const gstin = form.gstin.trim().toUpperCase();
      if (!isGstin(gstin) || !gstinCheckOk(gstin)) throw new Error('This GSTIN is not right. Type it from the certificate.');
      if (!form.place) throw new Error('Choose the place that works under this number');
      await live.addFirm({ name: form.name, gstin, composition: form.composition, places: [form.place] });
      setForm({ name: '', gstin: '', composition: false, place: '' });
      return 'GST number added';
    });
  return (
    <Card title="GST numbers of this shop">
      <ul className="mb-3 text-sm">
        {snapshot.firms.map((f) => <li key={f.id}><b>{f.gstin ?? 'No GSTIN'}</b> {f.legal_name}: {snapshot.locations.filter((l) => l.firm_id === f.id).map((l) => l.name).join(', ') || 'no place'}</li>)}
      </ul>
      <p className="mb-2 text-sm text-slate-600">A store in another state needs its own number. First add the place in Settings, then its number here, before anything is billed or stocked there. A place with bills or stock keeps its number.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Name on the GST certificate"><input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="New GSTIN"><input className={inputClass} value={form.gstin} maxLength={15} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} /></Field>
        <Field label="Place">
          <select className={inputClass} value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })}>
            <option value="">Choose…</option>
            {snapshot.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={form.composition} onChange={(e) => setForm({ ...form, composition: e.target.checked })} /> Composition scheme</label>
      </div>
      <Button className="mt-2" disabled={busy} onClick={save}>Add this GST number</Button>
    </Card>
  );
}
