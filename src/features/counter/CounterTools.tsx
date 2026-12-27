import { useState } from 'react';
import { FileText, Repeat, SlidersHorizontal, StickyNote, Truck, X } from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { useCounter, type QuoteLink } from '../../data/store';
import { inputClass } from '../stockin/Field';
import { SHORTCUTS } from './shortcuts';

/** Less used things of the counter, in one small row. */
export function CounterTools({ empty, note, quote, onRepeat, onNote, onQuote, onDelivery, onCounter }: {
  empty: boolean; note: string; quote: QuoteLink | null; onRepeat: () => void; onNote: () => void; onQuote: () => void; onDelivery: () => void; onCounter: () => void;
}) {
  const small = 'py-1.5 text-xs';
  const delivery = useCounter((s) => s.delivery);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      {empty ? <Button className={small} onClick={onRepeat}><Repeat size={14} /> Repeat last bill</Button> : (
        <>
          <Button className={`${small} max-w-60`} onClick={onNote}><StickyNote size={14} className="shrink-0" /> <span className="truncate">{note ? `Note: ${note}` : 'Bill note'}</span></Button>
          <Button className={small} onClick={onQuote}><FileText size={14} /> Save as quotation</Button>
          <Button className={`${small} max-w-60`} onClick={onDelivery}><Truck size={14} className="shrink-0" /> <span className="truncate">{delivery ? `Delivery: ${delivery.name ?? delivery.address}` : 'Home delivery'}</span></Button>
        </>
      )}
      <Button tone="ghost" className={small} onClick={onCounter}><SlidersHorizontal size={14} /> This counter</Button>
      {quote ? (
        <span className="num inline-flex items-center gap-1 rounded-xl bg-sky-50 py-1 pr-1 pl-2.5 text-xs font-medium text-sky-900 ring-1 ring-sky-200">
          Quotation {quote.no}
          <button type="button" aria-label="This bill is not from the quotation" className="rounded p-1 hover:bg-sky-100" onClick={() => useCounter.getState().setQuote(null)}><X size={13} /></button>
        </span>
      ) : null}
    </div>
  );
}

export function BillNoteDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(useCounter.getState().billNote);
  const save = () => {
    useCounter.getState().setBillNote(text.trim());
    onClose();
  };
  return (
    <Modal title="Note on this bill" size="sm" onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" onClick={save}>Keep the note</Button></div>}>
      <input aria-label="Note" autoFocus maxLength={300} className={inputClass} placeholder="Heel to be fixed, alteration, who will collect…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
      <p className="mt-2 text-xs text-slate-500">The customer sees it: it is printed on the bill.</p>
    </Modal>
  );
}

export function KeysDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keys of the counter" size="sm" onClose={onClose}>
      <dl className="divide-y divide-slate-100 text-sm">
        {SHORTCUTS.map(([key, what]) => <div key={key} className="flex justify-between py-1.5"><dt>{what}</dt><dd><kbd className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs ring-1 ring-slate-300">{key}</kbd></dd></div>)}
      </dl>
    </Modal>
  );
}
