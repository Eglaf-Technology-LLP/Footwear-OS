import { useState } from 'react';
import { Eye } from 'lucide-react';
import { CameraButton } from '../../components/CameraScan';
import { Button, Modal } from '../../components/ui';
import { findByTag } from '../../data/cart';
import { putBack, useTrials } from '../../data/counterWork';
import { itemText } from '../../data/quotes';
import { useData } from '../../data/store';
import { play } from '../../lib/sound';
import { formatTime } from '../../lib/util';
import { inputClass } from '../stockin/Field';

const LONG = 30;
const minutes = (at: string) => Math.floor((Date.now() - Date.parse(at)) / 60_000);

/** How many pairs are out of their boxes, amber when one is out for long. */
export function TrialButton({ onOpen }: { onOpen: () => void }) {
  const items = useTrials((s) => s.items);
  if (items.length === 0) return null;
  const long = items.some((t) => minutes(t.at) >= LONG);
  return <Button tone={long ? 'warning' : 'secondary'} className="py-1.5 text-xs" onClick={onOpen}><Eye size={14} /> {items.length} out to show</Button>;
}

/** Pairs taken out to show: each one is billed or goes back in its box, so none is forgotten or lost. */
export function TrialDialog({ onBill, onClose }: { onBill: (variantId: string) => void; onClose: () => void }) {
  const items = useTrials((s) => s.items);
  const { designs, variants, batches, staff } = useData();
  const [code, setCode] = useState('');
  const [said, setSaid] = useState('');
  const scan = (tag: string) => {
    const found = findByTag(tag, variants, batches);
    const mine = found && items.find((t) => t.variantId === found.variant.id);
    play(mine ? 'right' : 'wrong');
    setSaid(mine ? `${itemText(mine.variantId, { designs, variants })} is back` : 'This pair is not in the list');
    if (mine) putBack(mine.id);
    setCode('');
  };
  return (
    <Modal title="Out to show" size="lg" onClose={onClose} footer={<div className="flex justify-end gap-2">{items.length > 0 ? <Button onClick={() => { if (window.confirm('Are all these pairs back in their boxes?')) items.forEach((t) => putBack(t.id)); }}>All are back</Button> : null}<Button tone="primary" onClick={onClose}>Close</Button></div>}>
      {items.length === 0 ? <p className="text-sm text-slate-600">No pair is out. To add one, tap a design and choose "Only take out to show".</p> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {items.map((t) => {
            const name = itemText(t.variantId, { designs, variants });
            const long = minutes(t.at) >= LONG;
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1"><b>{name}</b><span className={`block text-xs ${long ? 'font-semibold text-amber-800' : 'text-slate-500'}`}>Since {formatTime(t.at)}, {staff.find((s) => s.id === t.by)?.name}</span></span>
                <Button className="py-1.5 text-xs" aria-label={`Back in the box: ${name}`} onClick={() => putBack(t.id)}>Back in the box</Button>
                <Button tone="primary" className="py-1.5 text-xs" aria-label={`Put on the bill: ${name}`} onClick={() => onBill(t.variantId)}>Put on the bill</Button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-3 flex items-center gap-2">
        <input aria-label="Scan a pair that came back" className={inputClass} placeholder="Scan a pair that came back" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) scan(code.trim()); }} />
        <CameraButton onCode={scan} />
      </div>
      {said ? <p role="status" className="mt-2 text-sm font-medium">{said}</p> : null}
      <p className="mt-3 text-xs text-slate-500">This list is only on this counter. The pairs stay in stock until they are billed.</p>
    </Modal>
  );
}
