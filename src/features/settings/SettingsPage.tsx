import { useState } from 'react';
import { Plus, Settings as Cog } from 'lucide-react';
import { Card, Page, Table, attempt, useMe, type ModuleProps } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { DEMO_STAFF } from '../../data/demo';
import { resetModuleStores } from '../../data/moduleStore';
import { findOpenShift } from '../../data/selectors';
import { useApprovals, useCounter, useData, usePurchaseDraft, useStockCount } from '../../data/store';
import type { Location, Staff } from '../../data/types';
import { validateCodeWord } from '../../domain/priceCode';
import type { StaffRole } from '../../domain/pricing';
import { go } from '../../lib/router';
import { PrintSettingsCard } from '../bills/PrintSettingsCard';
import { Field, inputClass } from '../stockin/Field';

const COLOURS = ['#4f46e5', '#0891b2', '#db2777', '#ea580c', '#16a34a', '#9333ea', '#ca8a04', '#475569'];

export function SettingsPage({ notify }: ModuleProps) {
  const me = useMe();
  const settings = useData((s) => s.settings);
  const staff = useData((s) => s.staff);
  const locations = useData((s) => s.locations);
  const shifts = useData((s) => s.shifts);
  const saveSettings = useData((s) => s.saveSettings);
  const saveLocation = useData((s) => s.saveLocation);
  const startShop = useData((s) => s.startShop);
  const [f, setF] = useState(settings);
  const [person, setPerson] = useState<Staff | 'new' | null>(null);
  const [place, setPlace] = useState('');
  const [placeKind, setPlaceKind] = useState<Location['kind']>('store');
  const [confirm, setConfirm] = useState('');
  const text = (key: 'businessName' | 'storeName' | 'address' | 'phone' | 'gstin' | 'upiVpa' | 'codeWord' | 'seriesPrefix') => ({
    className: inputClass, value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }),
  });

  const saveShop = () =>
    attempt(notify, () => {
      const gstin = f.gstin.trim().toUpperCase();
      const codeWord = f.codeWord.trim().toUpperCase();
      const seriesPrefix = f.seriesPrefix.trim().toUpperCase();
      if (!f.businessName.trim()) throw new Error('Enter the shop name');
      if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) throw new Error('This GSTIN is not in the right format');
      const badWord = validateCodeWord(codeWord);
      if (badWord) throw new Error(badWord);
      if (!/^[A-Z0-9]{2,4}$/.test(seriesPrefix)) throw new Error('The bill series must be 2 to 4 letters or digits');
      if (f.upiVpa && !/^[\w.-]+@[\w.-]+$/.test(f.upiVpa)) throw new Error('Check the UPI ID');
      saveSettings(
        { businessName: f.businessName.trim(), storeName: f.storeName.trim(), address: f.address.trim(), phone: f.phone.trim(), gstin, codeWord, seriesPrefix, upiVpa: f.upiVpa.trim(), composition: f.composition, hidePins: f.hidePins ?? false, ...(gstin ? { stateCode: gstin.slice(0, 2) } : {}) },
        me.id,
      );
      return 'Saved. New bills use these details.';
    });

  const moveDevice = (id: string) =>
    attempt(notify, () => {
      if (findOpenShift(shifts)) throw new Error('Close the shift before moving this device');
      if (useCounter.getState().lines.length > 0 || Object.keys(useStockCount.getState().rows).length > 0) throw new Error('Finish the open bill and stock count first');
      saveSettings({ locationId: id }, me.id);
      return 'This device now works there';
    });

  const start = () =>
    attempt(notify, () => {
      if (confirm.trim().toUpperCase() !== 'START') throw new Error('Type START to confirm');
      if (DEMO_STAFF.some((d) => d.pin === me.pin)) throw new Error('First change your own PIN: everyone can see the demo PIN');
      startShop(me.id);
      useApprovals.setState({ requests: [] });
      useCounter.setState({ held: [], quoteToBill: null });
      useCounter.getState().clearCart();
      usePurchaseDraft.getState().clearDraft();
      useStockCount.getState().clearCount();
      resetModuleStores();
      go('stock-in');
      return 'Your shop is ready. Enter the first stock.';
    });

  return (
    <Page icon={Cog} title="Settings">
      <Card title="Shop">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Shop name"><input {...text('businessName')} /></Field>
          <Field label="Store name on the bill"><input {...text('storeName')} /></Field>
          <Field label="Phone"><input {...text('phone')} /></Field>
          <Field label="Address" className="sm:col-span-2"><input {...text('address')} /></Field>
          <Field label="GSTIN"><input {...text('gstin')} /></Field>
          <Field label="UPI ID for the QR code"><input {...text('upiVpa')} /></Field>
          <Field label="Secret price word" hint="10 different letters. Tags already printed keep the old word."><input {...text('codeWord')} /></Field>
          <Field label="Bill series of this device" hint="Each device needs its own"><input {...text('seriesPrefix')} /></Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-5 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.composition} onChange={(e) => setF({ ...f, composition: e.target.checked })} />
            Composition scheme (bill of supply, no GST on bills)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.hidePins ?? false} onChange={(e) => setF({ ...f, hidePins: e.target.checked })} />
            Hide PINs on the lock screen
          </label>
          <Button tone="primary" className="ml-auto" onClick={saveShop}>Save shop details</Button>
        </div>
      </Card>

      <PrintSettingsCard notify={notify} />

      <Card title="Staff">
        <Table
          rows={staff}
          keyOf={(s) => s.id}
          empty="No staff"
          columns={[
            { head: 'Name', cell: (s) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setPerson(s)}>{s.name}</button> },
            { head: 'Work', cell: (s) => s.role },
            { head: 'Discount limit', right: true, cell: (s) => `${s.maxDiscountPercent}%` },
            { head: 'Status', cell: (s) => (s.inactive ? 'Left' : 'Working') },
          ]}
        />
        <Button className="mt-2" onClick={() => setPerson('new')}><Plus size={16} /> Add a person</Button>
      </Card>

      <Card title="Stores and godown">
        <div className="space-y-1.5">
          {locations.map((l) => (
            <label key={l.id} className="flex items-center gap-2 text-sm">
              <input type="radio" name="location" checked={settings.locationId === l.id} onChange={() => moveDevice(l.id)} />
              {l.name} ({l.kind}){settings.locationId === l.id ? ': this device is here' : ''}
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="New place"><input className={inputClass} value={place} onChange={(e) => setPlace(e.target.value)} /></Field>
          <Field label="Kind of place">
            <select className={inputClass} value={placeKind} onChange={(e) => setPlaceKind(e.target.value as Location['kind'])}>
              <option value="store">Store</option>
              <option value="godown">Godown</option>
              <option value="stall">Exhibition stall</option>
            </select>
          </Field>
          <Button onClick={() => attempt(notify, () => { saveLocation({ name: place, kind: placeKind }, me.id); setPlace(''); return 'Place added'; })}>Add place</Button>
        </div>
      </Card>

      <Card title="Start my own shop">
        <p className="text-sm text-slate-600">
          Removes all demo items, bills, people and parties from this browser and keeps your settings and your own PIN. This cannot be undone: save a backup first if you need anything.
        </p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Field label="Type START to confirm"><input className={inputClass} value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          <Button tone="danger" onClick={start}>Remove demo and start</Button>
        </div>
      </Card>
      {person ? <StaffDialog person={person === 'new' ? undefined : person} notify={notify} onClose={() => setPerson(null)} /> : null}
    </Page>
  );
}

function StaffDialog({ person, notify, onClose }: { person: Staff | undefined; notify: ModuleProps['notify']; onClose: () => void }) {
  const me = useMe();
  const saveStaff = useData((s) => s.saveStaff);
  const count = useData((s) => s.staff.length);
  const [name, setName] = useState(person?.name ?? '');
  const [role, setRole] = useState<StaffRole>(person?.role ?? 'salesperson');
  const [pin, setPin] = useState(person?.pin ?? '');
  const [limit, setLimit] = useState(String(person?.maxDiscountPercent ?? 5));
  const [mobile, setMobile] = useState(person?.mobile ?? '');
  const [inactive, setInactive] = useState(person?.inactive ?? false);
  const save = () =>
    attempt(notify, () => {
      if (!limit.trim() || Number.isNaN(Number(limit))) throw new Error('Enter the discount limit');
      saveStaff({ ...(person ? { id: person.id } : {}), name, role, pin, maxDiscountPercent: Number(limit), color: person?.color ?? COLOURS[count % COLOURS.length]!, inactive, ...(mobile ? { mobile } : {}) }, me.id);
      onClose();
      return `${name} saved`;
    });
  return (
    <Modal title={person ? `Change ${person.name}` : 'Add a person'} onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" onClick={save}>Save person</Button></div>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name"><input className={inputClass} autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Work">
          <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
            {['salesperson', 'cashier', 'manager', 'owner'].map((r) => <option key={r}>{r}</option>)}
          </select>
        </Field>
        <Field label="4-digit PIN"><input className={inputClass} inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Discount without approval (%)"><input className={inputClass} inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} /></Field>
        <Field label="Mobile"><input className={inputClass} inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))} /></Field>
        {person ? <label className="flex items-center gap-2 pt-5 text-sm"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Left the job (cannot log in)</label> : null}
      </div>
    </Modal>
  );
}
