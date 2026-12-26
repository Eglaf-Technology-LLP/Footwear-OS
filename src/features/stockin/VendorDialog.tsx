import { useState } from 'react';
import { Button, Modal } from '../../components/ui';
import { useData } from '../../data/store';
import type { Vendor } from '../../data/types';
import { isValidMobile } from '../../lib/util';
import { Field, inputClass } from './Field';

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function VendorDialog({ staffId, onSaved, onClose }: { staffId: string; onSaved: (v: Vendor) => void; onClose: () => void }) {
  const addVendor = useData((s) => s.addVendor);
  const [kind, setKind] = useState<Vendor['kind']>('karigar');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [gstin, setGstin] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const tax = gstin.trim().toUpperCase();
    if (mobile && !isValidMobile(mobile)) return setError('Mobile must be 10 digits, starting 6 to 9');
    if (tax && !GSTIN.test(tax)) return setError('This GSTIN is not in the right format');
    try {
      onSaved(addVendor({ kind, name, ...(mobile ? { mobile } : {}), ...(tax ? { gstin: tax } : {}) }, staffId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Not saved');
    }
  };

  return (
    <Modal
      title="New vendor or karigar"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span role="alert" className="text-sm font-medium text-rose-700">
            {error}
          </span>
          <Button tone="primary" onClick={save}>
            Save vendor
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Type">
          <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as Vendor['kind'])}>
            <option value="karigar">Karigar (makes the pairs)</option>
            <option value="vendor">Vendor or distributor</option>
          </select>
        </Field>
        <Field label="Name">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Mobile (optional)">
          <input
            className={`num ${inputClass}`}
            inputMode="numeric"
            value={mobile}
            onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
          />
        </Field>
        <Field label="GSTIN (optional)" hint="Leave empty for an unregistered karigar">
          <input className={`${inputClass} uppercase`} value={gstin} onChange={(e) => setGstin(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
