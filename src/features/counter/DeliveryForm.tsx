import { useState } from 'react';
import type { Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { checkDelivery, type DeliveryInput } from '../../data/counterWork';
import { localDay, parseRupees } from '../../data/purchase';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

/** Where the pairs of a bill go. The address is printed on the bill. */
export function DeliveryForm({ start, notify, onKeep, onRemove, onClose }: { start: Partial<DeliveryInput>; notify: Notify; onKeep: (d: DeliveryInput) => void; onRemove?: (() => void) | undefined; onClose: () => void }) {
  const [name, setName] = useState(start.name ?? '');
  const [mobile, setMobile] = useState(start.mobile ?? '');
  const [address, setAddress] = useState(start.address ?? '');
  const [note, setNote] = useState(start.note ?? '');
  const [charge, setCharge] = useState(start.charge ? String(start.charge / 100) : '');
  const [dueOn, setDueOn] = useState(start.dueOn ?? localDay());
  const keep = () => {
    try {
      const rupees = charge.trim() ? parseRupees(charge) : 0;
      if (rupees === null) throw new Error('Enter the charge in rupees, or leave it empty');
      onKeep(checkDelivery({ name, mobile, address, note, charge: rupees, dueOn }));
      onClose();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Not saved', 'error');
    }
  };
  return (
    <Modal title="Home delivery" onClose={onClose} footer={<div className="flex justify-end gap-2">{onRemove ? <Button tone="ghost" onClick={() => { onRemove(); onClose(); }}>No delivery</Button> : null}<Button tone="primary" onClick={keep}>Keep the address</Button></div>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name"><input className={inputClass} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Mobile"><input className={inputClass} inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Address" className="col-span-2"><textarea className={inputClass} rows={3} autoFocus maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label="Day of the delivery"><input type="date" className={inputClass} min={localDay()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
        <Field label="Delivery charge" hint="Taken at the door, apart from the bill"><RupeeInput value={charge} onChange={(e) => setCharge(e.target.value)} /></Field>
        <Field label="Note" className="col-span-2"><input className={inputClass} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Call before coming, second floor…" /></Field>
      </div>
      <p className="mt-3 text-xs text-slate-500">If the customer pays at the door, choose Udhaar for the bill and take the money under Parties and udhaar.</p>
    </Modal>
  );
}
