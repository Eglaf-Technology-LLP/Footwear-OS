import { Fragment, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Printer } from 'lucide-react';
import { cellClass as cell } from '../../components/PrintDialog';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { COPIES, invoiceGaps, invoiceRows, placeOfSupply, upiLink, type PrintSettings } from '../../data/invoice';
import { designColours } from '../../data/lots';
import { MODE_NAMES } from '../../data/reports';
import { useSelling } from '../../data/sellingStore';
import { useData } from '../../data/store';
import type { Bill } from '../../data/types';
import { STATES } from '../../domain/gstin';
import { formatINR } from '../../domain/money';
import { amountInWords } from '../../domain/words';
import { formatDate, printWithPage } from '../../lib/util';
import { settingsAt } from '../../live/actions/orderWork';
import { legalName, useBillOpen, usePrint } from '../../live/actions/selling';
import { inputClass } from '../stockin/Field';

const right = `${cell} num text-right`;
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
  const paper = (copy: string) => <Invoice bill={bill} copy={copy} small={size === 'A5'} print={print} open={open ?? 0} qr={qr} rows={rows} />;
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

function Invoice({ bill, copy, small, print, open, qr, rows }: { bill: Bill; copy: string; small: boolean; print: PrintSettings; open: number; qr: string; rows: ReturnType<typeof invoiceRows> }) {
  const buyer = useData((s) => s.parties.find((p) => p.id === bill.customerId));
  const note = useSelling((s) => s.extras[bill.id]?.note);
  const settings = settingsAt(bill.locationId);
  const legal = legalName(bill.locationId);
  const taxed = bill.docType === 'tax_invoice';
  const inter = Boolean(bill.interState || bill.igst);
  const columns = taxed ? 9 : 6;
  const state = (code: string | undefined) => (code ? `${STATES[code] ?? 'State'} (${code})` : '');
  return (
    <div className={`bg-white leading-snug text-black ${small ? 'text-[9px]' : 'text-[12px]'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex gap-3">
          {print.logo ? <img src={print.logo} alt="" className={small ? 'max-h-12 max-w-24' : 'max-h-20 max-w-40'} /> : null}
          <div>
            <div className={`font-bold ${small ? 'text-[13px]' : 'text-lg'}`}>{settings.businessName}</div>
            {legal && legal !== settings.businessName ? <div>{legal}</div> : null}
            <div>{[settings.storeName, settings.address].filter(Boolean).join(', ')}</div>
            <div>{settings.phone ? `Ph ${settings.phone}` : ''}</div>
            {settings.gstin ? <div>GSTIN <b>{settings.gstin}</b></div> : null}
            <div>State: {state(settings.stateCode)}</div>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className={`font-bold ${small ? 'text-[12px]' : 'text-base'}`}>{taxed ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>
          <div className="uppercase">{copy}</div>
        </div>
      </div>
      {!taxed && settings.composition && settings.gstin ? <div className="mt-1 font-semibold">Composition taxable person, not eligible to collect tax on supplies</div> : null}
      {bill.status === 'cancelled' ? <div className="my-1 border border-black text-center font-bold">CANCELLED: {bill.cancelReason}</div> : null}
      <div className="my-2 grid grid-cols-2 border border-black">
        <div className="border-r border-black p-1.5">
          <b>Bill to</b><br />
          {buyer?.name ?? (bill.customerMobile ? `Mobile ${bill.customerMobile}` : 'Cash customer')}<br />
          {buyer?.address ? <>{buyer.address}<br /></> : null}
          {buyer?.mobile ? <>Ph {buyer.mobile}<br /></> : null}
          {buyer?.gstin ? <>GSTIN <b>{buyer.gstin}</b><br /></> : null}
          {buyer?.stateCode ? <>State: {state(buyer.stateCode)}</> : null}
        </div>
        <div className="p-1.5">
          Number: <b>{bill.billNo}</b><br />Date: <b>{formatDate(bill.billedAt)}</b><br />
          Place of supply: {placeOfSupply(bill, settings, buyer)}<br />Reverse charge: No
          {note ? <><br />Note: {note}</> : null}
        </div>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={`${cell} text-left`}>No.</th><th className={`${cell} text-left`}>Goods</th><th className={`${cell} text-left`}>HSN</th>
            <th className={right}>Pairs</th><th className={right}>Price{taxed ? (bill.priceMode === 'inclusive' ? ' with GST' : ' before GST') : ''}</th>
            {taxed ? <><th className={right}>Taxable value</th><th className={right}>GST</th><th className={right}>Tax</th></> : null}
            <th className={right}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key} style={{ breakInside: 'avoid' }}>
              <td className={cell}>{i + 1}</td>
              <td className={cell}>{r.name}{r.discount ? <><br />Bill discount {formatINR(r.discount)}</> : null}</td>
              <td className={cell}>{r.hsn}</td><td className={right}>{r.qty}</td><td className={right}>{formatINR(r.price)}</td>
              {taxed ? <><td className={right}>{formatINR(r.taxable)}</td><td className={right}>{r.rate}%</td><td className={right}>{formatINR(r.tax)}</td></> : null}
              <td className={right}>{formatINR(r.gross)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className={cell} colSpan={3}>Total</td><td className={right}>{rows.reduce((a, r) => a + r.qty, 0)}</td><td className={cell} />
            {taxed ? <><td className={right}>{formatINR(bill.taxable)}</td><td className={cell} /><td className={right}>{formatINR(bill.tax)}</td></> : null}
            <td className={right}>{formatINR(rows.reduce((a, r) => a + r.gross, 0))}</td>
          </tr>
          {bill.roundOff ? <tr><td className={cell} colSpan={columns - 1}>Round off</td><td className={right}>{formatINR(bill.roundOff)}</td></tr> : null}
          <tr className="font-bold"><td className={cell} colSpan={columns - 1}>Invoice total</td><td className={right}>{formatINR(bill.total)}</td></tr>
        </tbody>
      </table>
      <div className="mt-1.5">In words: <b>{amountInWords(bill.total)}</b></div>
      <div className="mt-2 flex items-start justify-between gap-4" style={{ breakInside: 'avoid' }}>
        <div className="num grid grid-cols-[auto_auto_auto_auto] gap-x-3">
          {taxed ? (
            <>
              <b>Rate</b><b className="text-right">Taxable</b>{inter ? <><b className="text-right">IGST</b><span /></> : <><b className="text-right">CGST</b><b className="text-right">SGST</b></>}
              {bill.byRate.map((r) => (
                <Fragment key={r.rate}>
                  <span>{r.rate}%</span><span className="text-right">{formatINR(r.taxable)}</span>
                  {inter ? <><span className="text-right">{formatINR(r.igst)}</span><span /></> : <><span className="text-right">{r.rate / 2}%: {formatINR(r.cgst)}</span><span className="text-right">{r.rate / 2}%: {formatINR(r.sgst)}</span></>}
                </Fragment>
              ))}
            </>
          ) : null}
        </div>
        <div className="num text-right">
          {bill.payments.filter((p) => p.mode !== 'credit').map((p, i) => <div key={i}>Paid by {MODE_NAMES[p.mode].toLowerCase().replace('upi', 'UPI')}: {formatINR(p.amount)}</div>)}
          {open > 0 ? <div className="font-bold">Left to pay: {formatINR(open)}</div> : null}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-[1fr_auto_auto] items-end gap-4" style={{ breakInside: 'avoid' }}>
        <div className="space-y-1.5">
          {print.accountNo ? <div><b>Bank:</b> {print.bankName}<br />{print.accountName ? <>{print.accountName}<br /></> : null}A/c {print.accountNo}, IFSC {print.ifsc}</div> : null}
          {print.terms ? <div className="whitespace-pre-line"><b>Terms</b><br />{print.terms}</div> : null}
        </div>
        {qr ? <div className="text-center"><img src={qr} alt="UPI QR code for the amount left to pay" className={small ? 'mx-auto h-20 w-20' : 'mx-auto h-28 w-28'} />Pay {formatINR(open)} by UPI</div> : <span />}
        <div className="pt-10 text-right">For {legal || settings.businessName}<br /><br /><br />Authorised signature</div>
      </div>
      {print.footer ? <div className="mt-3 border-t border-black pt-1 text-center">{print.footer}</div> : null}
    </div>
  );
}
