/** @jsxImportSource react */
import { Fragment } from 'react';
import { cellClass as cell } from '../../components/PrintDialog';
import { invoiceRows, placeOfSupply, type PrintSettings } from '../../data/invoice';
import { MODE_NAMES } from '../../data/reports';
import { useSelling } from '../../data/sellingStore';
import { useData } from '../../data/store';
import type { Bill } from '../../data/types';
import { STATES } from '../../domain/gstin';
import { formatINR } from '../../domain/money';
import { amountInWords } from '../../domain/words';
import { formatDate } from '../../lib/util';
import { settingsAt } from '../../live/actions/orderWork';
import { legalName } from '../../live/actions/selling';

const right = `${cell} num text-right`;

/** The page itself, always in English: it goes to the buyer and the tax office. */
export function InvoicePaper({ bill, copy, small, print, open, qr, rows }: { bill: Bill; copy: string; small: boolean; print: PrintSettings; open: number; qr: string; rows: ReturnType<typeof invoiceRows> }) {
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
