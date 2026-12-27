import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Printer } from 'lucide-react';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { COPIES, invoiceGaps, invoiceRows, upiLink, type PrintSettings } from '../../data/invoice';
import { designColours } from '../../data/lots';
import { useData } from '../../data/store';
import type { Bill } from '../../data/types';
import { printWithPage } from '../../lib/util';
import { settingsAt } from '../../live/actions/orderWork';
import { useBillOpen, usePrint } from '../../live/actions/selling';
import { inputClass } from '../stockin/Field';
import { InvoicePaper } from './InvoicePaper';

const PAGE = { A4: 'size: A4; margin: 12mm', A5: 'size: A5; margin: 8mm' } as const;

/** The same bill as a full page, for a buyer who needs a GST invoice. The figures are those saved with the bill. */
export function InvoiceDialog({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const print = usePrint(bill.locationId);
  const [size, setSize] = useState(print.paper);
  const [copies, setCopies] = useState(1);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const buyer = useData((s) => s.parties.find((p) => p.id === bill.customerId));
  const open = useBillOpen(bill);
  const settings = settingsAt(bill.locationId);
  const rows = useMemo(() => invoiceRows(bill.lines, designColours(designs, variants)), [bill, designs, variants]);
  const gaps = invoiceGaps(bill, settings, buyer, rows.map((r) => r.hsn));
  const link = open && settings.upiVpa ? upiLink(settings.upiVpa, settings.businessName, open, bill.billNo) : '';
  const [qr, setQr] = useState('');
  useEffect(() => {
    setQr('');
    if (!link) return;
    let gone = false;
    QRCode.toDataURL(link, { margin: 1, width: 200 }).then((url) => !gone && setQr(url), () => undefined);
    return () => void (gone = true);
  }, [link]);
  const paper = (copy: string) => <InvoicePaper bill={bill} copy={copy} small={size === 'A5'} print={print} open={open ?? 0} qr={qr} rows={rows} />;
  // The amount and its code must be on the paper before it is printed.
  const ready = open !== undefined && (!link || qr !== '');
  return (
    <Modal
      title={`Invoice ${bill.billNo}`}
      size="xl"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <select aria-label="Paper size" className={`${inputClass} !w-auto`} value={size} onChange={(e) => setSize(e.target.value as PrintSettings['paper'])}>
            <option value="A4">A4</option>
            <option value="A5">A5 (half page)</option>
          </select>
          <select aria-label="Copies" className={`${inputClass} !w-auto`} value={copies} onChange={(e) => setCopies(Number(e.target.value))}>
            <option value={1}>Original only</option>
            <option value={2}>Original and duplicate</option>
            <option value={3}>All three copies</option>
          </select>
          <Button tone="primary" disabled={!ready} onClick={() => printWithPage(PAGE[size])}><Printer size={16} /> Print</Button>
        </div>
      }
    >
      {gaps.length > 0 ? <ul role="alert" className="mb-3 list-disc rounded-xl bg-amber-50 p-3 pl-7 text-sm text-amber-900">{gaps.map((g) => <li key={g}>{g}</li>)}</ul> : null}
      {open === null ? <p role="status" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">What is left to pay on this bill is known only with internet, so it is not on the paper.</p> : null}
      <div className="overflow-x-auto"><div className="min-w-[620px]">{paper(COPIES[0])}</div></div>
      <PrintPortal>
        {COPIES.slice(0, copies).map((c, i) => <div key={c} style={i < copies - 1 ? { breakAfter: 'page' } : undefined}>{paper(c)}</div>)}
      </PrintPortal>
    </Modal>
  );
}
