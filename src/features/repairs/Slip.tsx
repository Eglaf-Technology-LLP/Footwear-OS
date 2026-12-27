/** @jsxImportSource react */
import { PROBLEMS, type Repair } from '../../data/care';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { settingsAt } from '../../live/actions/orderWork';

const day = (d: string) => formatDate(`${d}T12:00:00`);

/** 80 mm, for the customer. */
export function Slip({ repair: r, item }: { repair: Repair; item: string }) {
  const s = settingsAt(r.locationId);
  return (
    <div className="mx-auto w-[72mm] bg-white font-mono text-[11px] leading-snug text-black">
      <div className="text-center"><div className="text-[14px] font-bold">{s.businessName}</div><div>{s.storeName}</div><div>{s.address}</div>{s.phone ? <div>Ph {s.phone}</div> : null}<div className="mt-1 font-bold">{r.kind === 'complaint' ? 'COMPLAINT SLIP' : 'REPAIR SLIP'}</div></div>
      <div className="my-1 border-t border-dashed border-black" />
      <div className="text-[14px] font-bold">{r.no}</div>
      <div>Taken: {formatDate(r.at)}</div>
      <div>Customer: {[r.name, r.mobile].filter(Boolean).join(', ')}</div>
      <div>Pair: {item}</div>
      <div>Problem: {PROBLEMS[r.problem]}{r.note ? `, ${r.note}` : ''}</div>
      <div>Charge: {r.charge ? formatINR(r.charge) : 'none'}</div>
      <div className="mt-1 text-[14px] font-bold">Ready by: {day(r.dueOn)}</div>
      <div className="my-1 border-t border-dashed border-black" />
      <div className="text-center text-[10px]">Bring this slip to collect the pair.</div>
    </div>
  );
}
