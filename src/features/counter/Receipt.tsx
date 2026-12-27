/** @jsxImportSource react */
import { useMemo } from 'react';
import { formatINR } from '../../domain/money';
import { buildLookups } from '../../data/cart';
import { useSelling } from '../../data/sellingStore';
import { useData } from '../../data/store';
import type { Bill, PaymentMode, Settings } from '../../data/types';
import type { Lookups } from '../../data/cart';
import { formatDateTime } from '../../lib/util';
import { settingsAt } from '../../live/actions/orderWork';

function useLookups(): Lookups {
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const staff = useData((s) => s.staff);
  return useMemo(() => buildLookups({ designs, variants, batches, staff }), [designs, variants, batches, staff]);
}

function itemName(lookups: Lookups, variantId: string): { name: string; detail: string; hsn: string } {
  const variant = lookups.variants.get(variantId);
  const design = variant ? lookups.designs.get(variant.designId) : undefined;
  return {
    name: design?.name ?? 'Item',
    detail: [variant?.size !== 'Free' ? `Size ${variant?.size}` : '', variant?.colour].filter(Boolean).join(', '),
    hsn: design?.hsn ?? '',
  };
}

/** 80 mm thermal receipt. The same markup is used on screen and on paper. */
export function Receipt({ bill }: { bill: Bill }) {
  useData((s) => s.settings);
  const settings = settingsAt(bill.locationId);
  const lookups = useLookups();
  const servedBy = [...new Set(bill.lines.map((l) => l.salespersonId))]
    .map((id) => lookups.staff.get(id)?.name)
    .filter(Boolean)
    .join(', ');
  const paid = paidText(bill);
  const customer = useData((s) => s.parties.find((p) => p.id === bill.customerId));
  const note = useSelling((s) => s.extras[bill.id]?.note);

  return (
    <div className="mx-auto w-[72mm] bg-white font-mono text-[11px] leading-snug text-black">
      <div className="text-center">
        <div className="text-[14px] font-bold">{settings.businessName}</div>
        <div>{settings.storeName}</div>
        <div>{settings.address}</div>
        <div>Ph {settings.phone}</div>
        {!settings.composition ? <div>GSTIN {settings.gstin}</div> : null}
        <div className="mt-1 font-bold">{bill.docType === 'tax_invoice' ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>
      </div>
      <div className="mt-1 flex justify-between">
        <span>{bill.billNo}</span>
        <span>{formatDateTime(bill.billedAt)}</span>
      </div>
      {customer || bill.customerMobile ? <div>Customer: {[customer?.name, bill.customerMobile ?? customer?.mobile].filter(Boolean).join(', ')}</div> : null}
      {customer?.gstin ? <div>Customer GSTIN {customer.gstin}</div> : null}
      {bill.status === 'cancelled' ? (
        <div className="my-1 border border-black text-center font-bold">CANCELLED: {bill.cancelReason}</div>
      ) : null}
      <div className="my-1 border-t border-dashed border-black" />
      {bill.lines.map((l, i) => {
        const item = itemName(lookups, l.variantId);
        return (
          <div key={i} className="mb-1">
            <div>
              {item.name}
              {item.detail ? ` (${item.detail})` : ''}
            </div>
            <div className="text-[10px]">
              HSN {item.hsn} · GST {l.rate}%
            </div>
            <div className="flex justify-between">
              <span className="num">
                {l.qty} × {formatINR(l.unitPrice)}
              </span>
              <span className="num">{formatINR(l.unitPrice * l.qty)}</span>
            </div>
            {l.listPrice > l.unitPrice ? (
              <div className="text-[10px]">
                MRP/list {formatINR(l.listPrice)}, you save {formatINR((l.listPrice - l.unitPrice) * l.qty)}
              </div>
            ) : null}
          </div>
        );
      })}
      <div className="my-1 border-t border-dashed border-black" />
      {bill.billDiscount > 0 ? (
        <Row label={bill.offerName ?? 'Bill discount'} value={`-${formatINR(bill.billDiscount)}`} />
      ) : null}
      {bill.docType === 'tax_invoice' ? (
        <>
          <div className="mt-1 grid grid-cols-4 gap-1 text-[10px] font-bold">
            <span>GST</span>
            <span className="text-right">Taxable</span>
            <span className="text-right">{bill.igst ? 'IGST' : 'CGST'}</span>
            <span className="text-right">{bill.igst ? '' : 'SGST'}</span>
          </div>
          {bill.byRate.map((r) => (
            <div key={r.rate} className="num grid grid-cols-4 gap-1 text-[10px]">
              <span>{r.rate}%</span>
              <span className="text-right">{(r.taxable / 100).toFixed(2)}</span>
              <span className="text-right">{((bill.igst ? r.igst : r.cgst) / 100).toFixed(2)}</span>
              <span className="text-right">{bill.igst ? '' : (r.sgst / 100).toFixed(2)}</span>
            </div>
          ))}
        </>
      ) : null}
      {bill.roundOff !== 0 ? <Row label="Round off" value={formatINR(bill.roundOff)} /> : null}
      <div className="mt-1 flex justify-between text-[14px] font-bold">
        <span>TOTAL</span>
        <span className="num">{formatINR(bill.total)}</span>
      </div>
      <div>Paid: {paid}</div>
      <div>Served by: {servedBy}</div>
      {note ? <div className="break-words">Note: {note}</div> : null}
      <div className="my-1 border-t border-dashed border-black" />
      <div className="text-center text-[10px]">
        {bill.priceMode === 'inclusive' ? 'Prices include GST. ' : ''}Size exchange within 7 days with this bill and
        the tag. Thank you!
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

const PAID_AS: Record<PaymentMode, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', credit: 'Udhaar', credit_note: 'Credit note', advance: 'Advance', loyalty: 'Points',
};

function paidText(bill: Bill): string {
  return bill.payments.map((p) => `${PAID_AS[p.mode]} ${formatINR(p.amount)}`).join(' + ');
}

export function whatsAppLink(bill: Bill, settings: Settings): string | null {
  if (!bill.customerMobile) return null;
  const text = [
    `${settings.businessName}, ${settings.storeName}`,
    `Bill ${bill.billNo}`,
    `${bill.lines.reduce((a, l) => a + l.qty, 0)} item(s), total ${formatINR(bill.total)}`,
    `Paid: ${paidText(bill)}`,
    'Size exchange within 7 days with this bill. Thank you!',
  ].join('\n');
  return `https://wa.me/91${bill.customerMobile}?text=${encodeURIComponent(text)}`;
}
