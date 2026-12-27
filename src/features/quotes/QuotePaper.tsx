/** @jsxImportSource react */
import { MessageCircle } from 'lucide-react';
import { waLink } from '../../components/kit';
import { cellClass as cell, PrintDialog } from '../../components/PrintDialog';
import { itemText, priceQuote, quoteFor, quoteText, type Quote } from '../../data/quotes';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { amountInWords } from '../../domain/words';
import { formatDate } from '../../lib/util';
import { settingsAt } from '../../live/actions/orderWork';
import { usePrint } from '../../live/actions/selling';

const right = `${cell} num text-right`;
const day = (d: string) => formatDate(`${d}T12:00:00`);

export function QuoteLink({ quote }: { quote: Quote }) {
  const data = useData();
  const who = quoteFor(quote, data.parties);
  if (!who.mobile) return null;
  return (
    <a className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer" href={waLink(who.mobile, quoteText(quote, who.name, data, settingsAt(quote.locationId)))}>
      <MessageCircle size={16} /> Send on WhatsApp
    </a>
  );
}

/** A4. It says on top and at the end that it is no tax invoice. */
export function QuotePaper({ quote, onClose }: { quote: Quote; onClose: () => void }) {
  const data = useData();
  const s = settingsAt(quote.locationId);
  const print = usePrint(quote.locationId);
  const who = quoteFor(quote, data.parties);
  const sums = priceQuote(quote.lines, quote.priceMode, data, s);
  return (
    <PrintDialog title={`Quotation ${quote.no}`} onClose={onClose}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex gap-3">
          {print.logo ? <img src={print.logo} alt="" className="max-h-20 max-w-40" /> : null}
          <div><div className="text-lg font-bold">{s.businessName}</div><div>{[s.storeName, s.address].filter(Boolean).join(', ')}</div><div>{s.phone ? `Ph ${s.phone}` : ''}</div>{s.gstin ? <div>GSTIN {s.gstin}</div> : null}</div>
        </div>
        <div className="text-right"><div className="text-base font-bold">QUOTATION</div><div>Not a tax invoice</div></div>
      </div>
      {quote.cancelledAt ? <div className="my-1 border border-black text-center font-bold">CANCELLED</div> : null}
      <div className="my-2 flex justify-between gap-4 border-y border-black py-1.5">
        <div><b>For</b> {who.name}{who.mobile ? <><br />Ph {who.mobile}</> : null}{who.party?.address ? <><br />{who.party.address}</> : null}{who.party?.gstin ? <><br />GSTIN {who.party.gstin}</> : null}</div>
        <div className="text-right">Number <b>{quote.no}</b><br />Date {formatDate(quote.at)}<br />Good until <b>{day(quote.validUntil)}</b></div>
      </div>
      <table className="w-full border-collapse">
        <thead><tr><th className={`${cell} text-left`}>No.</th><th className={`${cell} text-left`}>Goods</th><th className={right}>Pairs</th><th className={right}>Price of one{quote.priceMode === 'inclusive' ? ', with GST' : ', before GST'}</th><th className={right}>Amount</th></tr></thead>
        <tbody>
          {quote.lines.map((l, i) => <tr key={i}><td className={cell}>{i + 1}</td><td className={cell}>{itemText(l.variantId, data)}</td><td className={right}>{l.qty}</td><td className={right}>{formatINR(l.rate)}</td><td className={right}>{formatINR(l.rate * l.qty)}</td></tr>)}
          {quote.priceMode === 'exclusive' && sums.tax ? <tr><td className={cell} colSpan={4}>GST</td><td className={right}>{formatINR(sums.tax)}</td></tr> : null}
          {sums.roundOff && sums.total === quote.total ? <tr><td className={cell} colSpan={4}>Round off</td><td className={right}>{formatINR(sums.roundOff)}</td></tr> : null}
          <tr className="font-bold"><td className={cell} colSpan={2}>Total</td><td className={right}>{quote.lines.reduce((a, l) => a + l.qty, 0)}</td><td className={cell} /><td className={right}>{formatINR(quote.total)}</td></tr>
        </tbody>
      </table>
      <div className="mt-1.5">In words: <b>{amountInWords(quote.total)}</b></div>
      {quote.note ? <div className="mt-1.5">Note: {quote.note}</div> : null}
      <div className="mt-3 flex items-end justify-between gap-4">
        <div>The price is good until {day(quote.validUntil)}, as long as pairs are in stock. No pairs are kept aside.<br />GST is charged at the rate on the day of the bill.</div>
        <div className="shrink-0 pt-10 text-right">For {s.businessName}<br /><br />Signature</div>
      </div>
      {print.footer ? <div className="mt-3 border-t border-black pt-1 text-center">{print.footer}</div> : null}
    </PrintDialog>
  );
}
