import { Table, type Column } from '../../components/kit';
import { Modal } from '../../components/ui';
import { designFinder } from '../../data/gst';
import { buyerFinder, sum } from '../../data/reportCentre';
import { MODE_NAMES } from '../../data/reports';
import type { DataState } from '../../data/store';
import type { SavedLine } from '../../data/types';
import { formatINR } from '../../domain/money';
import { formatDateTime } from '../../lib/util';

/** The lines of one bill. Cost and profit only for the owner. */
export function BillDialog({ data, billId, isOwner, onClose }: { data: Pick<DataState, 'bills' | 'salesReturns' | 'designs' | 'variants' | 'batches' | 'staff' | 'parties'>; billId: string; isOwner: boolean; onClose: () => void }) {
  const bill = data.bills.find((b) => b.id === billId);
  if (!bill) return null;
  const designOf = designFinder(data);
  const buyers = buyerFinder(data.parties);
  const buyer = buyers.get(buyers.keyOf(bill));
  const name = (id: string) => data.staff.find((s) => s.id === id)?.name ?? 'Unknown';
  const profit = (l: SavedLine) => l.taxable - l.landedCost * l.qty;
  const columns: Column<SavedLine>[] = [
    { head: 'Item', cell: (l) => { const [d, v] = [designOf(l.variantId), data.variants.find((x) => x.id === l.variantId)]; return <span className="block min-w-40">{`${d ? `${d.designNo} ${d.name}` : 'Unknown'}, size ${v?.size ?? '?'}${v?.colour ? `, ${v.colour}` : ''}`}</span>; } },
    { head: 'Lot', right: true, cell: (l) => data.batches.find((b) => b.id === l.batchId)?.lotNo ?? '' },
    { head: 'Pairs', right: true, cell: (l) => l.qty },
    { head: 'Full price', right: true, cell: (l) => formatINR(l.listPrice) },
    { head: 'Sold at', right: true, cell: (l) => formatINR(l.unitPrice) },
    { head: 'Bill discount', right: true, cell: (l) => (l.billDiscountShare ? formatINR(l.billDiscountShare) : '') },
    { head: 'Without GST', right: true, cell: (l) => formatINR(l.taxable) },
    { head: 'GST', right: true, cell: (l) => `${formatINR(l.tax)} (${l.rate}%)` },
    { head: 'With GST', right: true, cell: (l) => formatINR(l.gross) },
    { head: 'Salesperson', cell: (l) => name(l.salespersonId) },
    ...(isOwner ? [
      { head: 'Cost', right: true, cell: (l: SavedLine) => formatINR(l.landedCost * l.qty) },
      { head: 'Profit', right: true, cell: (l: SavedLine) => <span className={profit(l) < 0 ? 'font-semibold text-rose-700' : ''}>{formatINR(profit(l))}</span> },
    ] : []),
  ];
  return (
    <Modal title={`Bill ${bill.billNo}`} size="xl" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          {formatDateTime(bill.billedAt)}, made by {name(bill.createdBy)}.{buyer.name || buyer.mobile ? ` For ${[buyer.name, buyer.mobile].filter(Boolean).join(', ')}.` : ''}
          {bill.offerName ? ` Offer: ${bill.offerName}.` : ''}
        </p>
        {bill.status === 'cancelled' ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-900">Cancelled{bill.cancelledAt ? ` on ${formatDateTime(bill.cancelledAt)}` : ''}: {bill.cancelReason}. It counts nothing.</p> : null}
        <Table rows={bill.lines} columns={columns} keyOf={(l) => String(bill.lines.indexOf(l))} empty="" />
        <p>
          {formatINR(bill.taxable)} + GST {formatINR(bill.tax)}{bill.roundOff ? `, round off ${formatINR(bill.roundOff)}` : ''} = <strong>{formatINR(bill.total)}</strong>.
          {' '}{bill.payments.map((p) => `${MODE_NAMES[p.mode]} ${formatINR(p.amount)}`).join(', ')}
          {isOwner && bill.status !== 'cancelled' ? `. Profit ${formatINR(sum(bill.lines, profit))}` : ''}
        </p>
      </div>
    </Modal>
  );
}
