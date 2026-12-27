import { useState } from 'react';
import { attempt, Table, useChange, useMe, type Notify } from '../../components/kit';
import { Button, Modal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { useData } from '../../data/store';
import { commissionDue, EWAY_LIMIT, type Dispatch } from '../../data/wholesale';
import { useWholesale } from '../../data/wholesaleStore';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { Field, inputClass } from '../stockin/Field';
import * as live from '../../live/actions/wholesale';
import { InvoicePaper, PackingPaper } from './Papers';
import { useInvoices } from './useOwed';

export function Invoices({ notify }: { notify: Notify }) {
  const { parties, salesReturns } = useData();
  const bills = useInvoices();
  const { dispatches, orders } = useWholesale();
  const [open, setOpen] = useState<{ kind: 'invoice' | 'packing' | 'transport'; id: string } | null>(null);
  const bill = (d: Dispatch) => bills.find((b) => b.id === d.billId);
  const order = (d: Dispatch) => orders.find((o) => o.id === d.orderId);
  const name = (id?: string) => parties.find((p) => p.id === id)?.name ?? '';
  const row = dispatches.find((d) => d.id === open?.id);
  return (
    <>
      <p className="text-sm text-slate-600">To cancel an invoice, ask from the Bills page. Its pairs go back to stock and to the order, and the commission is reversed.</p>
      <Table
        rows={dispatches}
        keyOf={(d) => d.id}
        empty="Nothing sent yet."
        columns={[
          { head: 'Invoice', cell: (d) => <span className="num whitespace-nowrap font-medium">{bill(d)?.billNo}<br /><span className="font-normal text-slate-500">{formatDate(d.at)}</span></span> },
          { head: 'Retailer', cell: (d) => <span className="block min-w-28">{name(order(d)?.partyId)}</span> },
          { head: 'Total', right: true, cell: (d) => (bill(d)?.status === 'cancelled' ? <span className="text-rose-700">Cancelled</span> : formatINR(bill(d)?.total ?? 0)) },
          {
            head: 'Transport',
            cell: (d) => (
              <span className="block min-w-40">
                {[name(d.transport.transporterId), d.transport.lrNo ? `LR ${d.transport.lrNo}` : 'No LR yet', d.transport.vehicleNo].filter(Boolean).join(' · ')}
                {bill(d)?.status !== 'cancelled' && (bill(d)?.total ?? 0) > EWAY_LIMIT && !d.transport.ewayNo ? <b className="block text-xs text-amber-800">E-way bill missing</b> : null}
              </span>
            ),
          },
          {
            head: 'Commission', right: true,
            cell: (d) => {
              const o = order(d);
              const b = bill(d);
              return o?.brokerId && b ? <span>{formatINR(d.commission ?? commissionDue(o.brokerBps, b, salesReturns))}<br /><span className="text-xs text-slate-500">{name(o.brokerId)}</span></span> : '—';
            },
          },
          {
            head: '',
            cell: (d) => (
              <span className="flex gap-1.5">
                <Button onClick={() => setOpen({ kind: 'invoice', id: d.id })}>Invoice</Button>
                <Button className="whitespace-nowrap" onClick={() => setOpen({ kind: 'packing', id: d.id })}>Packing list</Button>
                <Button onClick={() => setOpen({ kind: 'transport', id: d.id })}>Transport</Button>
              </span>
            ),
          },
        ]}
      />
      {row && open?.kind === 'invoice' ? <InvoicePaper dispatch={row} onClose={() => setOpen(null)} /> : null}
      {row && open?.kind === 'packing' ? <PackingPaper dispatch={row} onClose={() => setOpen(null)} /> : null}
      {row && open?.kind === 'transport' ? <TransportDialog row={row} notify={notify} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function TransportDialog({ row, notify, onClose }: { row: Dispatch; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const [lrNo, setLr] = useState(row.transport.lrNo ?? '');
  const [vehicleNo, setVehicle] = useState(row.transport.vehicleNo ?? '');
  const [ewayNo, setEway] = useState(row.transport.ewayNo ?? '');
  const { busy, run } = useChange(notify);
  const save = async () => {
    const patch = { lrNo: lrNo.trim(), vehicleNo: vehicleNo.trim(), ewayNo: ewayNo.trim() };
    const done = 'Transport details saved';
    const ok = LIVE
      ? await run(async () => { await live.setTransport(row.id, patch); return done; })
      : attempt(notify, () => { useWholesale.getState().setTransport(row.id, patch, me.id); return done; });
    if (ok) onClose();
  };
  return (
    <Modal title="Transport details" size="sm" onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void save()}>Save</Button></div>}>
      <div className="space-y-3">
        <Field label="LR number"><input className={inputClass} value={lrNo} onChange={(e) => setLr(e.target.value)} /></Field>
        <Field label="Vehicle number"><input className={inputClass} value={vehicleNo} onChange={(e) => setVehicle(e.target.value.toUpperCase())} /></Field>
        <Field label="E-way bill number" hint="Made on the government e-way bill site; type its number here"><input className={inputClass} inputMode="numeric" value={ewayNo} onChange={(e) => setEway(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
