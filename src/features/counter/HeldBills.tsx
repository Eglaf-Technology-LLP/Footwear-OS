import { Pause, Play, X } from 'lucide-react';
import { Button } from '../../components/ui';
import { useCounter, useData } from '../../data/store';
import { formatTime } from '../../lib/util';

/** Bills put aside while a family is still choosing, so the next customer need not wait. */
export function HeldBills({ canHold, staffId }: { canHold: boolean; staffId: string | undefined }) {
  const held = useCounter((s) => s.held);
  const hold = useCounter((s) => s.holdBill);
  const resume = useCounter((s) => s.resumeBill);
  const drop = useCounter((s) => s.dropHeld);
  const log = useData((s) => s.log);
  if (!staffId || (!canHold && held.length === 0)) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      {canHold ? (
        <Button className="py-1.5 text-xs" onClick={() => hold(staffId)}>
          <Pause size={14} /> Hold this bill
        </Button>
      ) : null}
      {held.map((h) => (
        <span key={h.id} className="inline-flex items-center gap-1 rounded-xl bg-amber-50 py-1 pr-1 pl-2.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
          <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => resume(h.id, staffId)}>
            <Play size={13} /> {h.customerMobile || formatTime(h.at)}, {h.lines.length} pair(s)
          </button>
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
      ))}
    </div>
  );
}
