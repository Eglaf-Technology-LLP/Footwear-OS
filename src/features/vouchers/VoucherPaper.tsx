/** @jsxImportSource react */
import type { GiftVoucher } from '../../data/counterWork';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { settingsAt } from '../../live/actions/orderWork';

/** 80 mm, given to the person who bought it. */
export function VoucherPaper({ voucher: v }: { voucher: GiftVoucher }) {
  const s = settingsAt(v.locationId);
  return (
    <div className="mx-auto w-[72mm] bg-white font-mono text-[11px] leading-snug text-black">
      <div className="text-center"><div className="text-[14px] font-bold">{s.businessName}</div><div>{s.storeName}</div><div>{s.address}</div>{s.phone ? <div>Ph {s.phone}</div> : null}</div>
      <div className="my-2 border-2 border-black p-2 text-center">
        <div className="text-[13px] font-bold">GIFT VOUCHER</div>
        <div className="my-1 text-[26px] font-bold">{formatINR(v.amount, true)}</div>
        <div className="text-[14px] font-bold">{v.no}</div>
      </div>
      <div>Sold: {formatDate(v.at)}</div>
      <div className="font-bold">Use it by: {formatDate(v.expiresAt)}</div>
      <div className="my-1 border-t border-dashed border-black" />
      <div className="text-center text-[10px]">Show this paper or its number at the counter. It can be used for more than one bill. It is not exchanged for cash.</div>
    </div>
  );
}

export const voucherText = (v: GiftVoucher, s: { businessName: string; storeName: string; phone: string }): string =>
  [`Gift voucher of ₹${v.amount / 100} from ${s.businessName}, ${s.storeName}`, `Number: ${v.no}`, `Use it by ${formatDate(v.expiresAt)}`, s.phone].filter(Boolean).join('\n');
