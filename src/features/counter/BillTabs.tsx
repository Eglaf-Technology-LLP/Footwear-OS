import { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { itemText } from '../../data/quotes';
import { useCounter, useData, type HeldBill } from '../../data/store';
import { formatINR } from '../../domain/money';
import { noteEvent } from '../../live/actions/counterWork';
import { formatTime } from '../../lib/util';
import { findCustomer } from './CustomerBox';

/** Every customer who is being served has a bill in this row. The one with the deep colour is the one below. */
export function BillTabs({ staffId, total }: { staffId: string | undefined; total: number }) {
  const held = useCounter((s) => s.held);
  const lines = useCounter((s) => s.lines);
  const tab = useCounter((s) => s.tab);
  const mobile = useCounter((s) => s.customerMobile);
  const hold = useCounter((s) => s.holdBill);
  const parties = useData((s) => s.parties);
  if (!staffId || (lines.length === 0 && held.length === 0)) return null;
  const now = tab?.at ?? '~'; // a bill never put aside is the newest
  const sorted = [...held].sort((a, b) => a.at.localeCompare(b.at));
  const current = (
    <span key="now" aria-current="true" className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-brand-700 px-3 py-1.5 text-xs font-medium text-white">
      <b>{tab?.name || findCustomer(parties, mobile)?.name || mobile || 'This bill'}</b>
      <span className="num">{lines.reduce((a, l) => a + l.qty, 0)} · {formatINR(total, true)}</span>
    </span>
  );
  return (
    <div role="group" aria-label="Open bills" className="flex max-w-full flex-wrap items-center gap-1.5">
      {sorted.filter((h) => h.at < now).map((h) => <Held key={h.id} bill={h} staffId={staffId} />)}
      {held.length > 0 ? current : null}
      {sorted.filter((h) => h.at >= now).map((h) => <Held key={h.id} bill={h} staffId={staffId} />)}
      {lines.length > 0 ? (
        <button type="button" onClick={() => hold(staffId)} title="This bill stays open in the row" className="inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-300 hover:bg-brand-50">
          <Plus size={14} /> Next customer
        </button>
      ) : null}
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
    <span className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-amber-50 py-1 pr-1 pl-2.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
      {typing ? (
        <input
          aria-label="Name of the held bill" autoFocus maxLength={40} defaultValue={h.name ?? ''} placeholder="Family Sharma, red bag…" className="w-40 rounded bg-white px-2 py-1 ring-1 ring-amber-300 outline-none"
          onBlur={(e) => keep(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') keep(e.currentTarget.value); }}
        />
      ) : (
        <button type="button" className="text-left hover:underline" title={h.lines.map((l) => itemText(l.variantId, { designs, variants })).join(', ')} onClick={() => resume(h.id, staffId)}>
          <b>{who}</b>, {pairs} pair(s), <span className="num">{formatINR(total, true)}</span>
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
          noteEvent('held_removed', h.lines, itemText(h.lines[0]?.variantId ?? '', { designs, variants }), staffId);
          drop(h.id);
        }}
      >
        <X size={13} />
      </button>
    </span>
  );
}
