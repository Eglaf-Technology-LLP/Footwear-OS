/** @jsxImportSource react */
import { cellClass as cell, PrintDialog } from '../../components/PrintDialog';
import { designColours } from '../../data/lots';
import { useData } from '../../data/store';
import type { SavedLine } from '../../data/types';
import type { Dispatch } from '../../data/wholesale';
import { useWholesale } from '../../data/wholesaleStore';
import { formatINR } from '../../domain/money';
import { settingsAt } from '../../live/actions/orderWork';
import { useInvoices } from './useOwed';
import { formatDate } from '../../lib/util';

const right = `${cell} num text-right`;
const Head = ({ names }: { names: string[] }) => (
  <thead><tr>{names.map((n, i) => <th key={n} className={`${cell} ${i > 1 ? 'text-right' : 'text-left'}`}>{n}</th>)}</tr></thead>
);

function usePaper(dispatch: Dispatch) {
  const data = useData();
  const bills = useInvoices();
  const order = useWholesale((s) => s.orders.find((o) => o.id === dispatch.orderId));
  return {
    ...data, order,
    settings: settingsAt(dispatch.place),
    bill: bills.find((b) => b.id === dispatch.billId),
    party: data.parties.find((p) => p.id === order?.partyId),
    transporter: data.parties.find((p) => p.id === dispatch.transport.transporterId)?.name,
    from: data.locations.find((l) => l.id === dispatch.place)?.name,
    groups: designColours(data.designs, data.variants),
  };
}

function TransportText({ dispatch, transporter, from }: { dispatch: Dispatch; transporter: string | undefined; from: string | undefined }) {
  const t = dispatch.transport;
  return (
    <>
      Sent from: {from}<br />
      {transporter ? <>Transporter: {transporter}<br /></> : null}
      {t.lrNo ? <>LR no.: {t.lrNo}<br /></> : null}
      {t.vehicleNo ? <>Vehicle: {t.vehicleNo}<br /></> : null}
      {t.ewayNo ? <>E-way bill: {t.ewayNo}<br /></> : null}
      {t.freight ? <>Freight: {formatINR(t.freight)} ({t.freightBy === 'party' ? 'to pay' : 'paid by us'})<br /></> : null}
      Cartons: {dispatch.cartons.length}
    </>
  );
}

export function InvoicePaper({ dispatch, onClose }: { dispatch: Dispatch; onClose: () => void }) {
  const { bill, party, order, transporter, from, groups, settings } = usePaper(dispatch);
  if (!bill || !party) return null;
  const rows = groups.flatMap((g) => {
    const own = bill.lines.filter((l) => g.variants.some((v) => v.id === l.variantId));
    return [...new Set(own.map((l) => `${l.unitPrice}|${l.rate}`))].map((key) => {
      const same = own.filter((l) => `${l.unitPrice}|${l.rate}` === key);
      const sum = (pick: (l: SavedLine) => number) => same.reduce((a, l) => a + pick(l), 0);
      const sizes = g.variants.flatMap((v) => {
        const n = same.filter((l) => l.variantId === v.id).reduce((a, l) => a + l.qty, 0);
        return n ? [`${v.size}×${n}`] : [];
      });
      return { key: g.key + key, g, sizes, first: same[0]!, qty: sum((l) => l.qty), taxable: sum((l) => l.taxable), tax: sum((l) => l.tax) };
    });
  });
  const credit = bill.payments.filter((p) => p.mode === 'credit').reduce((a, p) => a + p.amount, 0);
  const due = new Date(Date.parse(bill.billedAt) + (party.creditDays ?? 0) * 86_400_000).toISOString();
  const state = party.stateCode || party.gstin?.slice(0, 2);
  return (
    <PrintDialog title={`Invoice ${bill.billNo}`} onClose={onClose}>
      <div className="text-center">
        <div className="text-lg font-bold">{settings.businessName}</div>
        <div>{settings.address} · Ph {settings.phone}</div>
        <div>GSTIN {settings.gstin} · State code {settings.stateCode}</div>
        <div className="mt-1 font-bold">{bill.docType === 'tax_invoice' ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>
        {bill.status === 'cancelled' ? <div className="my-1 border border-black font-bold">CANCELLED: {bill.cancelReason}</div> : null}
      </div>
      <div className="my-3 grid grid-cols-3 gap-3">
        <div><b>Bill to</b><br />{party.name}<br />{party.address ? <>{party.address}<br /></> : null}{party.gstin ? `GSTIN ${party.gstin}` : 'No GSTIN'}<br />Place of supply: state {state}</div>
        <div><TransportText dispatch={dispatch} transporter={transporter} from={from} /></div>
        <div className="text-right">Invoice <b>{bill.billNo}</b><br />Date {formatDate(bill.billedAt)}<br />Order {order?.no}<br />Reverse charge: No</div>
      </div>
      <table className="w-full border-collapse">
        <Head names={['Goods', 'HSN', 'Pairs', 'Rate', 'Value', 'GST', 'Tax']} />
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className={cell}>{r.g.design.designNo} {r.g.design.name}{r.g.colour ? `, ${r.g.colour}` : ''}<br />Sizes {r.sizes.join(', ')}</td>
              <td className={cell}>{r.g.design.hsn}</td>
              <td className={right}>{r.qty}</td><td className={right}>{formatINR(r.first.unitPrice)}</td>
              <td className={right}>{formatINR(r.taxable)}</td><td className={right}>{r.first.rate}%</td><td className={right}>{formatINR(r.tax)}</td>
            </tr>
          ))}
          <tr className="font-bold"><td className={cell} colSpan={2}>Total</td><td className={right}>{rows.reduce((a, r) => a + r.qty, 0)}</td><td className={cell} /><td className={right}>{formatINR(bill.taxable)}</td><td className={cell} /><td className={right}>{formatINR(bill.tax)}</td></tr>
        </tbody>
      </table>
      <div className="num mt-2 ml-auto w-72">
        {bill.byRate.map((r) => (
          <div key={r.rate} className="flex justify-between"><span>{bill.interState ? `IGST ${r.rate}%` : `CGST ${r.rate / 2}% + SGST ${r.rate / 2}%`}</span><span>{bill.interState ? formatINR(r.igst) : `${formatINR(r.cgst)} + ${formatINR(r.sgst)}`}</span></div>
        ))}
        {bill.roundOff ? <div className="flex justify-between"><span>Round off</span><span>{formatINR(bill.roundOff)}</span></div> : null}
        <div className="flex justify-between border-t border-black text-sm font-bold"><span>Invoice total</span><span>{formatINR(bill.total)}</span></div>
        {credit < bill.total ? <div className="flex justify-between"><span>Received</span><span>{formatINR(bill.total - credit)}</span></div> : null}
        {credit > 0 ? <div className="flex justify-between"><span>To pay{party.creditDays ? ` by ${formatDate(due)}` : ''}</span><span>{formatINR(credit)}</span></div> : null}
      </div>
      <div className="mt-12 text-right">For {settings.businessName}<br /><br />Authorised signature</div>
    </PrintDialog>
  );
}

export function PackingPaper({ dispatch, onClose }: { dispatch: Dispatch; onClose: () => void }) {
  const { bill, party, transporter, from, groups, settings } = usePaper(dispatch);
  const pairs = (c: Record<string, number>) => Object.values(c).reduce((a, n) => a + n, 0);
  return (
    <PrintDialog title={`Packing list ${bill?.billNo ?? ''}`} onClose={onClose}>
      <div className="text-center"><div className="text-lg font-bold">{settings.businessName}</div><div className="font-bold">PACKING LIST</div></div>
      <div className="my-3 flex justify-between gap-4">
        <div><b>To</b><br />{party?.name}{party?.address ? <><br />{party.address}</> : null}{party?.mobile ? <><br />Ph {party.mobile}</> : null}</div>
        <div><TransportText dispatch={dispatch} transporter={transporter} from={from} /></div>
        <div className="text-right">Invoice {bill?.billNo}<br />Date {formatDate(dispatch.at)}</div>
      </div>
      <table className="w-full border-collapse">
        <Head names={['Carton', 'Goods and sizes', 'Pairs']} />
        <tbody>
          {dispatch.cartons.map((c, i) => (
            <tr key={i}>
              <td className={cell}>{i + 1} of {dispatch.cartons.length}</td>
              <td className={cell}>
                {groups.filter((g) => g.variants.some((v) => c[v.id])).map((g) => (
                  <div key={g.key}>{g.design.designNo} {g.design.name}{g.colour ? `, ${g.colour}` : ''}: {g.variants.filter((v) => c[v.id]).map((v) => `${v.size}×${c[v.id]}`).join(', ')}</div>
                ))}
              </td>
              <td className={right}>{pairs(c)}</td>
            </tr>
          ))}
          <tr className="font-bold"><td className={cell} colSpan={2}>Total</td><td className={right}>{dispatch.cartons.reduce((a, c) => a + pairs(c), 0)}</td></tr>
        </tbody>
      </table>
    </PrintDialog>
  );
}
