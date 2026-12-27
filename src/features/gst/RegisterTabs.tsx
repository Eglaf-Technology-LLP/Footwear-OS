import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { STATES } from '../../domain/gstin';
import type { InwardRow } from '../../data/gstBooks';
import { creditText, kindText, salesRegister, type SalesRow } from '../../data/gstPack';
import { headColumns, useSubtitle, type GstDesk } from './parts';

const SALES: ReportColumn<SalesRow>[] = [
  { head: 'Number', value: (x) => x.no },
  { head: 'Type', value: (x) => x.type },
  { head: 'Date', kind: 'date', value: (x) => x.day },
  { head: 'Customer', value: (x) => x.name },
  { head: 'GSTIN', value: (x) => x.gstin },
  { head: 'Place of supply', value: (x) => x.place },
  ...headColumns<SalesRow>(),
  { head: 'Value', kind: 'money', total: true, value: (x) => x.value },
];

export function SalesRegister({ desk }: { desk: GstDesk }) {
  const about = useSubtitle(desk.r, desk.month);
  return <ReportTable title="Sales register" subtitle={about} file={`sales-register-${desk.r.gstin}-${desk.month}`} rows={salesRegister(desk.g)} columns={SALES} keyOf={(x) => x.id} empty="No bills this month." />;
}

const BUY: ReportColumn<InwardRow>[] = [
  { head: 'In the books', kind: 'date', value: (x) => x.day },
  { head: 'What', value: kindText, show: (x) => <>{kindText(x)}<span className="block text-xs text-slate-500">{x.text}</span></> },
  { head: 'Vendor', value: (x) => x.party?.name ?? '' },
  { head: 'GSTIN', value: (x) => x.party?.gstin ?? '' },
  { head: 'State', value: (x) => STATES[x.party?.gstin?.slice(0, 2) ?? x.party?.stateCode ?? ''] ?? '' },
  { head: 'Bill number', value: (x) => x.doc_no },
  { head: 'Bill or receipt date', kind: 'date', value: (x) => x.doc_day },
  ...headColumns<InwardRow>(),
  { head: 'Total', kind: 'money', total: true, value: (x) => x.taxable + x.tax },
  { head: 'Credit', value: creditText },
];

export function PurchaseRegister({ desk }: { desk: GstDesk }) {
  const about = useSubtitle(desk.r, desk.month);
  return (
    <>
      <ReportTable title="Purchase register" subtitle={about} file={`purchase-register-${desk.r.gstin}-${desk.month}`} rows={desk.rows.filter((x) => x.month === desk.month)} columns={BUY} keyOf={(x) => x.id} empty="No purchases or expense bills this month." />
      <p className="text-sm text-slate-600">
        Pairs, material, bills of expenses (from Accounts) and pairs sent back, by the day they went into the books. For pairs the date is the day they came. CGST with SGST or IGST follows from the state of the vendor, because Stock in keeps one GST amount. Freight we paid ourselves is not in the taxable amount.
      </p>
    </>
  );
}
