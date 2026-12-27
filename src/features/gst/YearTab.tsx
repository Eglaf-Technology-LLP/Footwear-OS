import { useState } from 'react';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Card, downloadFile } from '../../components/kit';
import { Button } from '../../components/ui';
import { gstr3b, keptReturn } from '../../data/gstBooks';
import { caPack, yearRows, type YearRow } from '../../data/gstPack';
import { monthPeriod } from '../../data/period';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { toXlsx } from '../../lib/xlsx';
import { firstOfYear } from '../../live/gstPapers';
import { Loaded, useBooks } from '../../live/period';
import { monthName, type GstDesk } from './parts';

const YEAR: ReportColumn<YearRow>[] = [
  { head: 'Month', value: (x) => x.month, show: (x) => monthName(x.month) },
  { head: 'Sales with GST', kind: 'money', total: true, value: (x) => x.sales },
  { head: 'Sales at 0%', kind: 'money', total: true, value: (x) => x.nil },
  { head: 'CGST', kind: 'money', total: true, value: (x) => x.tax.cgst },
  { head: 'SGST', kind: 'money', total: true, value: (x) => x.tax.sgst },
  { head: 'IGST', kind: 'money', total: true, value: (x) => x.tax.igst },
  { head: 'Reverse charge', kind: 'money', total: true, value: (x) => x.reverse },
  { head: 'Credit CGST', kind: 'money', total: true, value: (x) => x.credit.cgst },
  { head: 'Credit SGST', kind: 'money', total: true, value: (x) => x.credit.sgst },
  { head: 'Credit IGST', kind: 'money', total: true, value: (x) => x.credit.igst },
  { head: 'Paid by credit', kind: 'money', total: true, value: (x) => x.usedCredit },
  { head: 'To pay in money', kind: 'money', total: true, value: (x) => x.money },
  { head: 'Credit left', kind: 'money', value: (x) => x.left },
  { head: 'From', value: (x) => (x.state === 'filed' ? 'Return as filed' : x.state === 'changed' ? 'Return as filed; the books changed since' : 'Books') },
];

export function YearTab({ desk }: { desk: GstDesk }) {
  const { p, r, month, rows, chain, g } = desk;
  const parties = useData((s) => s.parties);
  const business = useData((s) => s.settings.businessName);
  const [pack, setPack] = useState(false);
  const books = useBooks(pack ? monthPeriod(month) : null);
  const first = firstOfYear(month);
  const year = `${first.slice(0, 4)}-${String(Number(first.slice(2, 4)) + 1).padStart(2, '0')}`;
  return (
    <>
      <ReportTable title={`Year ${year}`} subtitle={`${r.name}, GSTIN ${r.gstin || 'none'}, April to March`} file={`gst-year-${r.gstin}-${year}`} rows={yearRows(p, r, parties, first, localDay().slice(0, 7))} columns={YEAR} keyOf={(x) => x.month} />
      <p className="text-sm text-slate-600">
        For your CA and GSTR-9. Months kept as filed show what was filed; the others come from the books as they are now. "To pay in money" is worked out here; the payments you made are in Accounts.
      </p>
      <Card title={`CA pack of ${monthName(month)}`}>
        <p className="mb-2 text-sm text-slate-600">One Excel file with sales, credit notes, purchases, expense bills, HSN, GSTR-3B, tax payment and trial balance.</p>
        {pack ? (
          <Loaded view={books}>
            {(vouchers) => (
              <Button
                tone="primary"
                disabled={books.refreshing}
                onClick={() => {
                  const r3 = gstr3b(g, rows, r, chain.opening, keptReturn(p, r, month)?.figures.typed);
                  downloadFile(`ca-pack-${r.gstin || 'shop'}-${month}.xlsx`, toXlsx(caPack({ g, r3, rows, books: vouchers, r, business, monthName: monthName(month) })), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                }}
              >
                Download CA pack
              </Button>
            )}
          </Loaded>
        ) : <Button onClick={() => setPack(true)}>Prepare CA pack</Button>}
      </Card>
    </>
  );
}
