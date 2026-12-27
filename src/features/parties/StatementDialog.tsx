/** @jsxImportSource react */
import { useEffect, useState } from 'react';
import { MessageCircle, Printer } from 'lucide-react';
import { cellClass as cell } from '../../components/PrintDialog';
import { PeriodPicker } from '../../components/PeriodPicker';
import { waLink } from '../../components/kit';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { owes, statementText, type PeriodStatement } from '../../data/collect';
import { periodError, quickPeriod } from '../../data/period';
import { useData } from '../../data/store';
import type { Party } from '../../data/types';
import { formatINR } from '../../domain/money';
import { formatDate, printWithPage } from '../../lib/util';
import { partyStatement, usePrint } from '../../live/actions/selling';
import { useLive } from '../../live/engine';
import { loadError } from '../../live/period';

const right = `${cell} num text-right`;
const day = (d: string) => formatDate(`${d}T12:00:00`);

/** One account for any period, to print or to send. Nothing is shown until the whole period is here. */
export function StatementDialog({ party, onClose }: { party: Party; onClose: () => void }) {
  const [period, setPeriod] = useState(() => quickPeriod('month'));
  const settings = useData((s) => s.settings);
  const stamp = useLive((s) => s.snapshot?.stamp);
  const print = usePrint(undefined);
  const key = `${party.id}/${period.from}/${period.to}`;
  const [got, setGot] = useState<{ key: string; s: PeriodStatement } | null>(null);
  const [error, setError] = useState('');
  const bad = periodError(period);
  useEffect(() => {
    if (bad) return;
    let gone = false;
    setError('');
    partyStatement(party.id, period.from, period.to).then((s) => !gone && setGot({ key, s }), (e: unknown) => !gone && setError(loadError(e)));
    return () => void (gone = true);
  }, [key, bad, stamp]);
  const s = !bad && got?.key === key ? got.s : null;
  const sum = (which: 'debit' | 'credit') => (s ? s.rows.reduce((a, r) => a + r[which], 0) : 0);
  const paper = s ? (
    <div className="bg-white text-[12px] leading-snug text-black">
      <div className="flex items-start gap-3">
        {print.logo ? <img src={print.logo} alt="" className="max-h-16 max-w-32" /> : null}
        <div>
          <div className="text-lg font-bold">{settings.businessName}</div>
          <div>{[settings.address, settings.phone ? `Ph ${settings.phone}` : ''].filter(Boolean).join(' · ')}</div>
          {settings.gstin ? <div>GSTIN {settings.gstin}</div> : null}
        </div>
      </div>
      <div className="my-2 flex justify-between gap-4 border-y border-black py-1.5">
        <div><b>Account of {party.name}</b>{party.mobile ? <><br />Ph {party.mobile}</> : null}{party.address ? <><br />{party.address}</> : null}{party.gstin ? <><br />GSTIN {party.gstin}</> : null}</div>
        <div className="text-right">{day(period.from)} to {day(period.to)}</div>
      </div>
      <table className="w-full border-collapse">
        <thead><tr><th className={`${cell} text-left`}>Date</th><th className={`${cell} text-left`}>Entry</th><th className={right}>Given</th><th className={right}>Received</th><th className={right}>Balance</th></tr></thead>
        <tbody>
          <tr className="font-semibold"><td className={cell}>{day(period.from)}</td><td className={cell} colSpan={3}>Opening balance</td><td className={right}>{formatINR(s.opening)}</td></tr>
          {s.rows.map((r) => (
            <tr key={r.id} style={{ breakInside: 'avoid' }}><td className={cell}>{formatDate(r.at)}</td><td className={cell}>{r.text}</td><td className={right}>{r.debit ? formatINR(r.debit) : ''}</td><td className={right}>{r.credit ? formatINR(r.credit) : ''}</td><td className={right}>{formatINR(r.balance)}</td></tr>
          ))}
          <tr className="font-bold"><td className={cell} colSpan={2}>Closing balance</td><td className={right}>{formatINR(sum('debit'))}</td><td className={right}>{formatINR(sum('credit'))}</td><td className={right}>{formatINR(s.closing)}</td></tr>
        </tbody>
      </table>
      <p className="mt-2 font-semibold">{owes(s.closing)}</p>
      {s.advance > 0 ? <p>{formatINR(s.advance)} paid in advance for orders is counted in this balance.</p> : null}
      {s.closing > 0 && print.accountNo ? <p className="mt-1">Bank: {print.bankName}, A/c {print.accountNo}, IFSC {print.ifsc}</p> : null}
    </div>
  ) : null;
  return (
    <Modal
      title={`Statement of ${party.name}`}
      size="xl"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {s && party.mobile ? (
            <a className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer" href={waLink(party.mobile, statementText(s, party.name, settings.businessName, period.from, period.to))}>
              <MessageCircle size={16} /> Send on WhatsApp
            </a>
          ) : null}
          <Button tone="primary" disabled={!s} onClick={() => printWithPage('size: A4; margin: 12mm')}><Printer size={16} /> Print</Button>
        </div>
      }
    >
      <div className="space-y-3">
        <PeriodPicker value={period} onChange={setPeriod} />
        {error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p> : null}
        {paper ? <div className="overflow-x-auto"><div className="min-w-[560px]">{paper}</div></div> : error || bad ? null : <p role="status" className="p-6 text-center text-sm text-slate-600">Loading this period…</p>}
        {paper ? <PrintPortal>{paper}</PrintPortal> : null}
      </div>
    </Modal>
  );
}
