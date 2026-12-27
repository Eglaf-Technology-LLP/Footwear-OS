import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { attempt, useChange, useMe, useSenior, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { saveCustomer } from '../../data/customersStore';
import { LIVE } from '../../data/mode';
import { useData } from '../../data/store';
import type { Party } from '../../data/types';
import { saveCustomerLive } from '../../live/actions/customers';
import { Field, inputClass } from '../stockin/Field';

export function CustomerForm({ customer, mobile: firstMobile = '', notify, onSaved, onClose }: { customer?: Party; mobile?: string; notify: Notify; onSaved: (p: Party) => void; onClose: () => void }) {
  const me = useMe();
  const senior = useSenior();
  const { busy, run } = useChange(notify);
  const [name, setName] = useState(customer?.name ?? '');
  const [mobile, setMobile] = useState(customer?.mobile ?? firstMobile);
  const [birthday, setBirthday] = useState(customer?.birthday ?? '');
  const [sizes, setSizes] = useState(() => {
    const rows = Object.entries(customer?.sizes ?? {}).map(([who, size]) => ({ who, size }));
    return rows.length > 0 ? rows : [{ who: '', size: '' }];
  });
  const setRow = (i: number, patch: Partial<{ who: string; size: string }>) => setSizes(sizes.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const saveLive = async () => {
    let id = '';
    const ok = await run(async () => {
      id = await saveCustomerLive({ ...(customer ? { id: customer.id } : {}), name, mobile, birthday, sizes }, me.id);
      return `${name.trim()} saved`;
    });
    const saved = useData.getState().parties.find((p) => p.id === id);
    if (ok && saved) onSaved(saved);
    else if (ok) onClose();
  };
  const save = () =>
    LIVE ? void saveLive() : attempt(notify, () => {
      const saved = saveCustomer({ ...(customer ? { id: customer.id } : {}), name, mobile, birthday, sizes }, me.id);
      onSaved(saved);
      return `${saved.name} saved`;
    });

  return (
    <Modal
      title={customer ? `Change ${customer.name}` : 'New customer'}
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <Button tone="primary" disabled={busy} onClick={save}>
            Save customer
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Name">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Mobile" {...(customer?.mobile && !senior ? { hint: 'Only the owner or a manager can change the number' } : {})}>
          <input
            className={`num ${inputClass}`}
            inputMode="numeric"
            value={mobile}
            disabled={Boolean(customer?.mobile) && !senior}
            onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
          />
        </Field>
        <Field label="Birthday (optional)">
          <input type="date" className={inputClass} value={birthday} onChange={(e) => setBirthday(e.target.value)} />
        </Field>
        <div>
          <div className="mb-1 text-xs font-medium text-slate-600">Family sizes</div>
          <div className="space-y-2">
            {sizes.map((r, i) => (
              <div key={i} className="flex gap-2">
                <input aria-label={`Family member ${i + 1}`} className={inputClass} placeholder="Papa" value={r.who} onChange={(e) => setRow(i, { who: e.target.value })} />
                <input aria-label={`Size of member ${i + 1}`} className={`${inputClass} max-w-24`} placeholder="9" value={r.size} onChange={(e) => setRow(i, { size: e.target.value })} />
                <button type="button" aria-label={`Remove member ${i + 1}`} className="px-1 text-slate-400 hover:text-slate-700" onClick={() => setSizes(sizes.filter((_, j) => j !== i))}>
                  <X size={16} />
                </button>
              </div>
            ))}
            <Button tone="ghost" onClick={() => setSizes([...sizes, { who: '', size: '' }])}>
              <Plus size={15} /> Add a family member
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
