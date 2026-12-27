import { useState } from 'react';
import { CloudAlert, LogOut, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { Button, Modal } from '../components/ui';
import { formatINR } from '../domain/money';
import { formatTime } from '../lib/util';
import { logout, theEngine } from './account';
import { isCounter, useLive } from './engine';
import { blockedBy, useOutbox, waiting, type Queued } from './outbox';

function name(q: Queued): string {
  switch (q.kind) {
    case 'bill': return `Bill ${q.bill.billNo}, ${formatINR(q.bill.total)}`;
    case 'cash': return `Cash ${q.move.kind}: ${q.move.reason}, ${formatINR(q.move.amount)}`;
    case 'party': return `New ${q.party.kind}: ${q.party.name}`;
    case 'design': return `Design ${q.design.designNo}: ${q.design.name}`;
    case 'shift_open': return `Shift opened at ${formatTime(q.shift.openedAt)}`;
    case 'shift_close': return `Shift closed at ${formatTime(q.shift.closedAt ?? q.at)}`;
  }
}

/** Is everything on the server? A tap shows what is not, and why. */
export function SyncBadge() {
  const online = useLive((s) => s.online);
  const heardAt = useLive((s) => s.heardAt);
  const counter = useLive(isCounter);
  const items = useOutbox((s) => s.items);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const left = waiting(items);
  const refused = left.filter((i) => i.error).length;
  const label = refused ? `${refused} refused` : online ? (left.length ? `Sending ${left.length}` : 'Online') : `Offline · ${left.length} to send`;
  const Icon = refused ? CloudAlert : online ? Wifi : WifiOff;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium ${
          refused ? 'bg-rose-50 text-rose-800' : online ? 'text-emerald-700 hover:bg-emerald-50' : 'bg-amber-50 text-amber-800'
        }`}
      >
        <Icon size={15} /> {label}
      </button>
      {open ? (
        <Modal title="This device and the server" onClose={() => setOpen(false)}>
          <div className="space-y-3 text-sm text-slate-600">
            <p>
              {online ? 'The internet works.' : 'No internet. Billing goes on, and everything is sent when it is back.'}
              {heardAt ? ` The server was last heard at ${formatTime(new Date(heardAt).toISOString())}.` : ''}
            </p>
            {left.length === 0 ? <p className="font-medium text-emerald-700">Everything from this device is on the server.</p> : null}
            <ul className="space-y-1.5">
              {left.map((q) => (
                <li key={q.key} className="rounded-xl bg-slate-50 p-2.5">
                  <div className="font-medium text-slate-900">{name(q)}</div>
                  {q.error ? <div className="text-rose-700">Refused: {q.error}</div> : null}
                  {!q.error && blockedBy(q, items) ? <div className="text-amber-800">Waits for the refused paper</div> : null}
                  {q.error && (q.kind === 'design' || q.kind === 'party') ? (
                    <Button tone="ghost" className="mt-1 py-1 text-rose-700" onClick={() => theEngine().discard(q.key)}>Remove it</Button>
                  ) : null}
                </li>
              ))}
            </ul>
            {error ? <p role="alert" className="font-medium text-rose-700">{error}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void theEngine().sync({ force: true, retry: true }).finally(() => setBusy(false));
                }}
              >
                <RefreshCw size={15} className={busy ? 'animate-spin' : ''} /> Try now
              </Button>
              <Button
                tone="ghost"
                onClick={() => {
                  if (counter && !window.confirm('Remove the counter from this browser? The owner must log in here to set it up again.')) return;
                  logout().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Not logged out'));
                }}
              >
                <LogOut size={15} /> {counter ? 'Remove this counter' : 'Log out'}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
