import { useState } from 'react';
import { Button } from '../../components/ui';
import { Card, PartySelect, downloadFile, toCsv, useChange, type Notify } from '../../components/kit';
import { EWAY_LIMIT, eInvoice, pinIn, transportErrors, type Place, type Transport } from '../../data/einvoice';
import type { GstDoc, GstMonth } from '../../data/gst';
import { useGst } from '../../data/gstStore';
import { LIVE } from '../../data/mode';
import { useData } from '../../data/store';
import type { Bill } from '../../data/types';
import { formatINR } from '../../domain/money';
import { savePlaces } from '../../live/actions/money';
import { useLive } from '../../live/engine';
import { Field, inputClass } from '../stockin/Field';

const NO_TRANSPORT: Transport = { mode: '1', km: '', vehicle: '', docNo: '', docDay: '', name: '', gstin: '' };
const MODES = { '1': 'Road', '2': 'Rail', '3': 'Air', '4': 'Ship' } as const;

function PlaceFields({ who, value, onChange }: { who: string; value: Place; onChange: (p: Place) => void }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr]">
      <Field label={`${who} address`}><input className={inputClass} value={value.address} onChange={(e) => onChange({ ...value, address: e.target.value })} /></Field>
      <Field label={`${who} town`}><input className={inputClass} value={value.city} onChange={(e) => onChange({ ...value, city: e.target.value })} /></Field>
      <Field label={`${who} PIN code`}><input inputMode="numeric" className={inputClass} value={value.pin} onChange={(e) => onChange({ ...value, pin: e.target.value.trim() })} /></Field>
    </fieldset>
  );
}

/** firmIds: the firms of the chosen GST number. Missing on an older database: the firm of the place in Settings. */
export function EInvoiceTab({ g, bills, firmIds, notify }: { g: GstMonth; bills: readonly Bill[]; firmIds?: readonly string[] | undefined; notify: Notify }) {
  const shopSettings = useData((s) => s.settings);
  const snapshot = useLive((s) => s.snapshot);
  const home = snapshot?.locations.find((l) => l.id === shopSettings.locationId)?.firm_id;
  const firmId = !firmIds || firmIds.includes(home ?? '') ? home : firmIds[0];
  const firm = snapshot?.firms.find((f) => f.id === firmId);
  // The portal wants the name on the GST certificate, which may differ from the name on the board.
  const settings = firm ? { ...shopSettings, businessName: firm.legal_name, gstin: firm.gstin ?? '', stateCode: firm.state_code, ...(firmId === home ? {} : { address: firm.address ?? '' }) } : shopSettings;
  const shopKey = firmId === home || !firmId ? 'shop' : firmId;
  const parties = useData((s) => s.parties);
  const { places, savePlace } = useGst();
  // Live, what is typed stays here until it is saved for everyone.
  const [typed, setTyped] = useState<Record<string, Place>>({});
  const { busy, run } = useChange(notify);
  const [billId, setBillId] = useState('');
  const [withTransport, setWithTransport] = useState(false);
  const [t, setT] = useState(NO_TRANSPORT);
  const [transporter, setTransporter] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  const doc = g.b2b.find((x) => x.id === billId);
  const bill = bills.find((b) => b.id === billId);
  const placeOf = (id: string, address: string | undefined): Place => typed[id] ?? places[id] ?? { address: address ?? '', city: '', pin: pinIn(address) };
  const shop = placeOf(shopKey, settings.address);
  const buyer = placeOf(doc?.party?.id ?? '', doc?.party?.address);
  const setPlace = (id: string, p: Place) => (LIVE ? setTyped({ ...typed, [id]: p }) : savePlace(id, p));
  const buyerId = doc?.party?.id ?? '';
  const keepPlaces = () =>
    void run(async () => {
      await savePlaces(typed[shopKey] ?? null, typed[buyerId] ? { id: buyerId, place: typed[buyerId] } : null, firmId);
      setTyped(({ [shopKey]: _shop, [buyerId]: _buyer, ...others }) => others);
      return 'Addresses saved';
    });
  const set = (patch: Partial<Transport>) => setT({ ...t, ...patch });

  const save = () => {
    if (!bill || !doc) return;
    const result = eInvoice(bill, doc, settings, shop, buyer, withTransport ? t : null);
    setErrors(result.errors);
    if (!result.json) return;
    // The portal takes a list, even for one bill.
    downloadFile(`einvoice-${doc.no.replaceAll('/', '-')}.json`, JSON.stringify([result.json], null, 2), 'application/json');
    notify('E-invoice file saved. The IRN and QR come from the portal.');
  };
  const saveEway = () => {
    if (!bill || !doc) return;
    const wrong = transportErrors(t, doc.day);
    setErrors(wrong);
    if (wrong.length) return;
    const sum = (pick: (r: GstDoc['rates'][number]) => number) => doc.rates.reduce((a, r) => a + pick(r), 0) / 100;
    downloadFile(`eway-${doc.no.replaceAll('/', '-')}.csv`, toCsv([
      ['Supply type', 'Outward, supply'], ['Document', `Tax invoice ${doc.no}`], ['Date', doc.day.split('-').reverse().join('/')],
      ['From GSTIN', settings.gstin], ['From', `${settings.businessName}, ${shop.address}, ${shop.city} ${shop.pin}`],
      ['To GSTIN', doc.party?.gstin ?? 'URP'], ['To', `${doc.party?.name ?? ''}, ${buyer.address}, ${buyer.city} ${buyer.pin}`],
      ['Taxable value', sum((r) => r.taxable)], ['CGST', sum((r) => r.cgst)], ['SGST', sum((r) => r.sgst)], ['IGST', sum((r) => r.igst)], ['Bill value', doc.value / 100],
      ['Mode', MODES[t.mode]], ['Distance in km', t.km], ['Vehicle', t.vehicle], ['Transporter', t.name], ['Transporter GSTIN or ID', t.gstin],
      ['Transport receipt', t.docNo], ['Transport receipt date', t.docDay], [],
      ['HSN', 'Item', 'Quantity', 'Unit', 'Taxable value', 'GST rate'], ...doc.lines.map((l) => [l.hsn, l.description, l.qty, l.uqc, l.taxable / 100, l.rate]),
    ]));
    notify('E-way bill details saved. Type them on the e-way bill portal.');
  };

  return (
    <Card title="One bill">
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          E-invoice is needed when the yearly sales were over ₹5 crore in any year since 2017-18. An e-way bill is needed when goods over {formatINR(EWAY_LIMIT, true)} move; some states have another limit inside the state.
        </p>
        <Field label="Bill" className="max-w-md">
          <select className={inputClass} value={billId} onChange={(e) => { setBillId(e.target.value); setErrors([]); }}>
            <option value="">{g.b2b.length ? 'Choose a B2B bill…' : 'No B2B bills this month'}</option>
            {g.b2b.map((x) => <option key={x.id} value={x.id}>{x.no}, {x.party?.name}, {formatINR(x.value, true)}</option>)}
          </select>
        </Field>
        {doc && bill ? (
          <>
            <PlaceFields who="Shop" value={shop} onChange={(p) => setPlace(shopKey, p)} />
            <PlaceFields who="Customer" value={buyer} onChange={(p) => setPlace(buyerId, p)} />
            {typed[shopKey] || typed[buyerId] ? <Button disabled={busy} onClick={keepPlaces}>Save the addresses for next time</Button> : null}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={withTransport} onChange={(e) => setWithTransport(e.target.checked)} />
              Add transport details for the e-way bill{doc.value > EWAY_LIMIT ? ' (this bill is over the limit)' : ''}
            </label>
            {withTransport ? (
              <div className="grid gap-2 sm:grid-cols-3">
                <Field label="Sent by">
                  <select className={inputClass} value={t.mode} onChange={(e) => set({ mode: e.target.value as Transport['mode'] })}>
                    {Object.entries(MODES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </Field>
                <Field label="Distance in km"><input inputMode="numeric" className={inputClass} value={t.km} onChange={(e) => set({ km: e.target.value.trim() })} /></Field>
                <Field label="Vehicle number"><input className={inputClass} value={t.vehicle} onChange={(e) => set({ vehicle: e.target.value })} placeholder="MH12AB1234" /></Field>
                <div>
                  <span className="mb-1 block text-xs font-medium text-slate-600">Transporter</span>
                  <PartySelect label="Transporter" kinds={['transporter']} value={transporter} onChange={(id) => {
                    const p = parties.find((x) => x.id === id);
                    setTransporter(id);
                    set({ name: p?.name ?? '', gstin: p?.gstin ?? '' });
                  }} />
                </div>
                <Field label="Transporter GSTIN or ID"><input className={inputClass} value={t.gstin} onChange={(e) => set({ gstin: e.target.value.trim().toUpperCase() })} /></Field>
                <Field label="Transport receipt (LR) number"><input className={inputClass} value={t.docNo} onChange={(e) => set({ docNo: e.target.value.trim() })} /></Field>
                <Field label="Receipt date"><input type="date" className={inputClass} value={t.docDay} onChange={(e) => set({ docDay: e.target.value })} /></Field>
              </div>
            ) : null}
            {errors.length ? <ul role="alert" className="list-disc rounded-xl bg-rose-50 p-3 pl-7 text-sm text-rose-800">{errors.map((e) => <li key={e}>{e}</li>)}</ul> : null}
            <div className="flex flex-wrap gap-2">
              <Button tone="primary" onClick={save}>E-invoice JSON</Button>
              <Button disabled={!withTransport} onClick={saveEway}>E-way bill details</Button>
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}
