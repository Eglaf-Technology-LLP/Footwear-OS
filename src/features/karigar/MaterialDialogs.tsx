import { useState } from 'react';
import { Plus } from 'lucide-react';
import { PartySelect, attempt, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { formatQty, materialPools, parseQty, type Material } from '../../data/karigar';
import { addMaterial, buyMaterial, correctMaterial, useKarigar } from '../../data/karigarStore';
import { LIVE } from '../../data/mode';
import type { Pay } from '../../data/moneyRules';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import * as live from '../../live/actions/karigar';
import { LivePay } from '../../live/OfficeMoney';
import { amountOf } from '../payables/MoneyParts';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

interface DialogProps {
  notify: Notify;
  onClose: () => void;
}

export interface QtyRow {
  materialId: string;
  qty: string;
}

export function readQty(text: string, name: string): number {
  if (text.trim() === '') return 0;
  const q = parseQty(text);
  if (q === null) throw new Error(`${name}: enter a valid quantity`);
  return q;
}

/** One quantity box per material that is in our store. */
export function MaterialPicker({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const { materials, moves } = useKarigar();
  const store = materialPools(moves);
  const have = materials.filter((m) => (store.get(m.id)?.qty ?? 0) > 0);
  if (have.length === 0) return <p className="text-sm text-slate-500">No material in the store. If the karigar uses our material, enter it first under Material.</p>;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {have.map((m) => (
        <Field key={m.id} label={`${m.name} (${m.unit})`} hint={`${formatQty(store.get(m.id)!.qty)} in store`}>
          <input className={`num ${inputClass}`} inputMode="decimal" value={value[m.id] ?? ''} onChange={(e) => onChange({ ...value, [m.id]: e.target.value })} />
        </Field>
      ))}
    </div>
  );
}

export function readMaterials(value: Record<string, string>, materials: readonly Material[]): { materialId: string; qty: number }[] {
  return Object.entries(value).map(([materialId, text]) => ({ materialId, qty: readQty(text, materials.find((m) => m.id === materialId)?.name ?? 'Material') })).filter((r) => r.qty > 0);
}

export function NewMaterialDialog({ notify, onClose }: DialogProps) {
  const me = useMe();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const { busy, run } = useChange(notify);
  const save = async () => {
    const done = `${name.trim()} added`;
    const ok = LIVE ? await run(async () => { await live.addMaterial({ name, unit }); return done; }) : attempt(notify, () => { addMaterial({ name, unit }, me.id); return done; });
    if (ok) onClose();
  };
  return (
    <Modal
      title="New material"
      size="sm"
      onClose={onClose}
      footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void save()}>Save material</Button></div>}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Zari lace" autoFocus /></Field>
        <Field label="Measured in"><input className={inputClass} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="metre" /></Field>
      </div>
    </Modal>
  );
}

export function CountDialog({ material, notify, onClose }: DialogProps & { material: Material }) {
  const me = useMe();
  const moves = useKarigar((s) => s.moves);
  const have = materialPools(moves).get(material.id)?.qty ?? 0;
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const { busy, run } = useChange(notify);
  const save = async () => {
    const read = () => {
      const q = parseQty(qty);
      if (q === null) throw new Error('Enter the quantity counted');
      return q;
    };
    const done = (q: number) => `${material.name} is now ${formatQty(q)} ${material.unit}`;
    const ok = LIVE
      ? await run(async () => { await live.countMaterial(material.id, read(), reason); return done(read()); })
      : attempt(notify, () => { correctMaterial(material.id, read(), reason, me.id); return done(read()); });
    if (ok) onClose();
  };
  return (
    <Modal title={`Count ${material.name}`} size="sm" onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void save()}>Save count</Button></div>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">The system says {formatQty(have)} {material.unit} in our store. What is short becomes a loss.</p>
        <Field label={`Counted (${material.unit})`}><input className={`num ${inputClass}`} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus /></Field>
        <Field label="Reason"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function BuyDialog({ notify, onClose }: DialogProps) {
  const me = useMe();
  const materials = useKarigar((s) => s.materials);
  const composition = useData((s) => s.settings.composition);
  const [rows, setRows] = useState([{ materialId: '', qty: '', cost: '' }]);
  const [vendorId, setVendorId] = useState('');
  const [billNo, setBillNo] = useState('');
  const [gst, setGst] = useState('');
  const [when, setWhen] = useState<'now' | 'later' | 'old'>('now');
  const [pay, setPay] = useState<Pay>({ how: 'cash' });
  const patch = (n: number, p: Partial<(typeof rows)[number]>) => setRows(rows.map((r, i) => (i === n ? { ...r, ...p } : r)));

  let total = 0;
  try {
    total = rows.reduce((a, r) => a + amountOf(r.cost, ''), 0) + amountOf(gst, '');
  } catch {
    total = 0;
  }
  const { busy, run } = useChange(notify);
  const read = () => {
    const lines = rows
      .filter((r) => r.materialId || r.qty || r.cost)
      .map((r) => {
        const name = materials.find((m) => m.id === r.materialId)?.name ?? 'Material';
        return { materialId: r.materialId, qty: readQty(r.qty, name), cost: amountOf(r.cost, `${name}: cost`) };
      });
    const bill = when === 'old' ? {} : { ...(vendorId ? { vendorId } : {}), ...(billNo ? { billNo } : {}) };
    return { lines, payment: when === 'now' ? pay : when, gst: when === 'old' ? 0 : amountOf(gst, 'GST'), staffId: me.id, ...bill };
  };
  const save = async () => {
    const done = 'Material is in the store';
    const ok = LIVE ? await run(async () => { await live.buyMaterial(read()); return done; }) : attempt(notify, () => { buyMaterial(read()); return done; });
    if (ok) onClose();
  };

  return (
    <Modal
      title="Buy material"
      size="lg"
      onClose={onClose}
      footer={<div className="flex items-center justify-between gap-3"><span className="num text-sm">Total <b>{formatINR(total)}</b></span><Button tone="primary" disabled={busy} onClick={() => void save()}>Save material</Button></div>}
    >
      <div className="space-y-4">
        {rows.map((r, n) => (
          <div key={n} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Material" className="col-span-2 sm:col-span-1">
              <select className={inputClass} value={r.materialId} onChange={(e) => patch(n, { materialId: e.target.value })}>
                <option value="">Choose…</option>
                {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </Field>
            <Field label={`Quantity${r.materialId ? ` (${materials.find((m) => m.id === r.materialId)?.unit})` : ''}`}>
              <input className={`num ${inputClass}`} inputMode="decimal" value={r.qty} onChange={(e) => patch(n, { qty: e.target.value })} />
            </Field>
            <Field label="Cost of all of it"><RupeeInput value={r.cost} onChange={(e) => patch(n, { cost: e.target.value })} /></Field>
          </div>
        ))}
        <Button tone="ghost" onClick={() => setRows([...rows, { materialId: '', qty: '', cost: '' }])}><Plus size={16} /> One more material</Button>
        <Field label="Payment">
          <select className={inputClass} value={when} onChange={(e) => setWhen(e.target.value as typeof when)}>
            <option value="now">Paid now</option>
            <option value="later">Pay the vendor later</option>
            <option value="old">We already had it before using this software</option>
          </select>
        </Field>
        {when === 'old' ? null : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label={when === 'later' ? 'Vendor' : 'Vendor (optional)'} className="col-span-2 sm:col-span-1"><PartySelect label="Vendor" kinds={['vendor']} value={vendorId} onChange={setVendorId} /></Field>
            <Field label="Bill number (optional)"><input className={inputClass} value={billNo} onChange={(e) => setBillNo(e.target.value)} /></Field>
            {composition ? null : <Field label="GST on the bill"><RupeeInput value={gst} onChange={(e) => setGst(e.target.value)} /></Field>}
          </div>
        )}
        {when === 'now' ? <LivePay value={pay} onChange={setPay} /> : null}
      </div>
    </Modal>
  );
}
