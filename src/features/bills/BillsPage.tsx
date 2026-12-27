import { useState } from 'react';
import { Ban, CircleCheck, Clock, ReceiptText, Send } from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { formatINR } from '../../domain/money';
import { LIVE } from '../../data/mode';
import { useApprovals, useCounter, useData } from '../../data/store';
import type { Bill } from '../../data/types';
import { formatDateTime } from '../../lib/util';
import { go } from '../../lib/router';
import { ReceiptDialog, makeRequest } from '../counter/CounterPage';

type Notify = (message: string, tone?: 'info' | 'warn' | 'error') => void;

/**
 * Bills are never deleted or edited. The counter can only ask to cancel one; the owner or a
 * manager approves from their phone, and then the bill is marked cancelled and its stock comes back.
 */
export function BillsPage({ notify }: { notify: Notify }) {
  const bills = useData((s) => s.bills);
  const staff = useData((s) => s.staff);
  const returns = useData((s) => s.salesReturns);
  const returned = new Set(returns.map((r) => r.billId));
  const requests = useApprovals((s) => s.requests);
  const addRequest = useApprovals((s) => s.add);
  const activeId = useCounter((s) => s.activeStaffId);
  const [viewing, setViewing] = useState<Bill | null>(null);
  const [cancelling, setCancelling] = useState<Bill | null>(null);
  const [reason, setReason] = useState('');
  const name = (id?: string) => staff.find((s) => s.id === id)?.name ?? '—';

  const cancelRequest = (billId: string) =>
    requests.find((r) => r.reason === 'cancel_bill' && r.billId === billId && (r.status === 'pending' || r.status === 'rejected'));

  const askToCancel = () => {
    if (!cancelling || !activeId) return;
    addRequest(
      makeRequest({
        requestedBy: activeId,
        approverRole: 'manager',
        reason: 'cancel_bill',
        qty: 1,
        billId: cancelling.id,
        note: reason.trim(),
        listPrice: cancelling.total,
        floorPrice: 0,
        landedCost: 0,
        asked: 0,
        discountPercent: 0,
      }),
    );
    notify(`Asked to cancel ${cancelling.billNo}. The owner or a manager approves from the phone.`, 'warn');
    setCancelling(null);
    setReason('');
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl p-4">
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <ReceiptText size={22} /> Bills
        </h1>
        <p className="text-sm text-slate-500">
          Every bill stays on record. Cancelling needs the owner's or a manager's approval from the phone.
        </p>
        <div className="mt-3 overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Bill</th>
                <th className="px-2 py-2 text-left font-medium">Time</th>
                <th className="px-2 py-2 text-left font-medium">Sold by</th>
                <th className="px-2 py-2 text-right font-medium">Items</th>
                <th className="px-2 py-2 text-left font-medium">Paid</th>
                <th className="px-2 py-2 text-right font-medium">Total</th>
                <th className="px-2 py-2 text-left font-medium">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {bills.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                    No bills yet.
                  </td>
                </tr>
              ) : null}
              {bills.map((b) => {
                const req = b.status === 'paid' ? cancelRequest(b.id) : undefined;
                return (
                  <tr key={b.id} className={`border-t border-slate-100 ${b.status === 'cancelled' ? 'bg-rose-50/50' : ''}`}>
                    <td className="num px-3 py-2">
                      <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setViewing(b)}>
                        {b.billNo}
                      </button>
                    </td>
                    <td className="px-2 py-2 text-slate-500">{formatDateTime(b.billedAt)}</td>
                    <td className="px-2 py-2">{[...new Set(b.lines.map((l) => name(l.salespersonId)))].join(', ')}</td>
                    <td className="num px-2 py-2 text-right">{b.lines.reduce((a, l) => a + l.qty, 0)}</td>
                    <td className="px-2 py-2 text-xs uppercase">{b.payments.map((p) => p.mode.replace('_', ' ')).join(' + ')}</td>
                    <td className={`num px-2 py-2 text-right font-semibold ${b.status === 'cancelled' ? 'text-slate-400 line-through' : ''}`}>
                      {formatINR(b.total)}
                    </td>
                    <td className="px-2 py-2 text-xs">
                      {b.status === 'cancelled' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-rose-700">
                          <Ban size={13} /> Cancelled by {name(b.cancelledBy)}
                        </span>
                      ) : returned.has(b.id) ? (
                        <span className="font-medium text-amber-700">Pairs returned</span>
                      ) : req?.status === 'pending' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                          <Clock size={13} className="animate-pulse" /> Cancel requested
                        </span>
                      ) : req?.status === 'rejected' ? (
                        <span className="text-slate-600">Cancel rejected by {name(req.decidedBy)}</span>
                      ) : b.synced ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CircleCheck size={13} /> Synced
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700">
                          <Clock size={13} /> Waiting to sync
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {b.status === 'paid' && !LIVE ? (
                        <Button tone="ghost" className="text-xs" onClick={() => go(`returns?bill=${b.id}`)}>
                          Return
                        </Button>
                      ) : null}
                      {b.status === 'paid' && req?.status !== 'pending' && !returned.has(b.id) ? (
                        <Button tone="ghost" className="text-xs text-rose-700" onClick={() => setCancelling(b)}>
                          Cancel
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {viewing ? <ReceiptDialog bill={viewing} onClose={() => setViewing(null)} /> : null}

      {cancelling ? (
        <Modal
          title={`Cancel bill ${cancelling.billNo}`}
          size="sm"
          onClose={() => setCancelling(null)}
          footer={
            <div className="flex justify-end gap-2">
              <Button onClick={() => setCancelling(null)}>Keep bill</Button>
              <Button tone="danger" disabled={reason.trim().length < 3 || !activeId} onClick={askToCancel}>
                <Send size={14} /> Send for approval
              </Button>
            </div>
          }
        >
          <p className="text-sm text-slate-600">
            {formatINR(cancelling.total)} · once the owner or a manager approves on the phone, the bill is marked cancelled and
            the pairs go back into stock.
          </p>
          <label className="mt-3 block text-sm font-medium text-slate-700" htmlFor="cancel-reason">
            Reason
          </label>
          <input
            id="cancel-reason"
            autoFocus
            className="mt-1 w-full rounded-xl px-3 py-2 ring-1 ring-slate-300 outline-none focus:ring-indigo-500"
            placeholder="Wrong size billed, customer returned at the counter…"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Modal>
      ) : null}
    </div>
  );
}
