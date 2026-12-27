import { useState } from 'react';
import { Pause, Pencil, Play, X } from 'lucide-react';
import { Button } from '../../components/ui';
import { itemText } from '../../data/quotes';
import { useCounter, useData, type HeldBill } from '../../data/store';
import { formatINR } from '../../domain/money';
import { formatTime } from '../../lib/util';
import { findCustomer } from './CustomerBox';

/** Bills put aside while a family is still choosing, so the next customer need not wait. */
export function HeldBills({ canHold, staffId }: { canHold: boolean; staffId: string | undefined }) {
  const held = useCounter((s) => s.held);
  const hold = useCounter((s) => s.holdBill);
  if (!staffId || (!canHold && held.length === 0)) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      {canHold ? (
        <Button className="py-1.5 text-xs" onClick={() => hold(staffId)}>
          <Pause size={14} /> Hold this bill
        </Button>
      ) : null}
      {held.map((h) => <Held key={h.id} bill={h} staffId={staffId} />)}
    </div>
  );
}

function Held({ bill: h, staffId }: { bill: HeldBill; staffId: string }) {
  const resume = useCounter((s) => s.resumeBill);
  const drop = useCounter((s) => s.dropHeld);
  const rename = useCounter((s) => s.renameHeld);
  const log = useData((s) => s.log);
  const parties = useData((s) => s.parties);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const [typing, setTyping] = useState(false);
  const who = h.name || findCustomer(parties, h.customerMobile)?.name || h.customerMobile || (h.quote ? `Quotation ${h.quote.no}` : `Held ${formatTime(h.at)}`);
  const pairs = h.lines.reduce((a, l) => a + l.qty, 0);
  const total = h.lines.reduce((a, l) => a + l.unitPrice * l.qty, 0);
  const keep = (name: string) => {
    rename(h.id, name);
    setTyping(false);
  };
  return (
    <span className="inline-flex items-center gap-1 rounded-xl bg-amber-50 py-1 pr-1 pl-2.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
      {typing ? (
        <input
          aria-label="Name of the held bill" autoFocus maxLength={40} defaultValue={h.name ?? ''} placeholder="Family Sharma, red bag…" className="w-40 rounded bg-white px-2 py-1 ring-1 ring-amber-300 outline-none"
          onBlur={(e) => keep(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') keep(e.currentTarget.value); }}
        />
      ) : (
        <button type="button" className="inline-flex items-center gap-1.5 text-left hover:underline" onClick={() => resume(h.id, staffId)}>
          <Play size={13} className="shrink-0" />
          <span><b>{who}</b>, {pairs} pair(s), <span className="num">{formatINR(total, true)}</span>{h.lines[0] ? <span className="block max-w-52 truncate font-normal">{itemText(h.lines[0].variantId, { designs, variants })}{h.lines.length > 1 ? ` and ${h.lines.length - 1} more` : ''}</span> : null}</span>
        </button>
      )}
      <button type="button" aria-label="Name this held bill" className="rounded p-1 hover:bg-amber-100" onClick={() => setTyping(true)}><Pencil size={13} /></button>
      <button
        type="button"
        aria-label="Remove held bill"
        className="rounded p-1 hover:bg-amber-100"
        onClick={() => {
          if (!window.confirm('Remove this held bill?')) return;
          log('line_removed', `Held bill removed (${h.lines.length} item(s))`, staffId);
          drop(h.id);
        }}
      >
        <X size={13} />
      </button>
    </span>
  );
}
