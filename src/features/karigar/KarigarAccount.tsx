import { useEffect, useMemo, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { attempt, useChange, useMe, waLink, type Notify } from '../../components/kit';
import { Button, Modal, Stat } from '../../components/ui';
import { karigarStats } from '../../data/karigar';
import { giveAdvance, karigarMoney, partyBooks, settleKarigar, useKarigar } from '../../data/karigarStore';
import { LIVE } from '../../data/mode';
import type { Pay } from '../../data/moneyRules';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { allVouchers } from '../../data/books';
import { statement, type StatementRow } from '../../domain/ageing';
import { formatINR } from '../../domain/money';
import { theEngine } from '../../live/account';
import * as live from '../../live/actions/karigar';
import { useLive } from '../../live/engine';
import { LivePay } from '../../live/OfficeMoney';
import { StatementTable, amountOf, rupeeText } from '../payables/MoneyParts';
import { Field, RupeeInput } from '../stockin/Field';

/** One karigar: what they made, what we owe, every entry, and paying them. */
export function KarigarAccount({ karigarId, notify, onClose }: { karigarId: string; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const data = useData();
  const { jobs, receipts, moves } = useKarigar();
  const vouchers = useMemo(() => allVouchers(data), [data]);
  const ownRows = useMemo(() => (LIVE ? [] : statement(partyBooks(vouchers, receipts), karigarId)), [vouchers, receipts, karigarId]);
  const stamp = useLive((s) => s.snapshot?.stamp);
  const [served, setServed] = useState<StatementRow[] | string>('Loading the statement…');
  // Live, single entries are only on the server. Read again after every change of the shop.
  useEffect(() => {
    if (!LIVE) return;
    let gone = false;
    theEngine().statement(karigarId).then(
      (r) => { if (!gone) setServed(r); },
      () => { if (!gone) setServed((old) => (typeof old === 'string' ? 'The statement opens when the internet is back.' : old)); },
    );
    return () => { gone = true; };
  }, [karigarId, stamp]);
  const rows = LIVE ? served : ownRows;
  const party = data.parties.find((p) => p.id === karigarId);
  const money = karigarMoney(karigarId, vouchers);
  const stats = karigarStats(karigarId, jobs, receipts, moves, localDay());
  const [amount, setAmount] = useState<string | null>(null);
  const [advance, setAdvance] = useState('');
  const [pay, setPay] = useState<Pay>({ how: 'cash' });
  const due = Math.abs(money.net);
  const amountText = amount ?? rupeeText(due);
  const openJobs = jobs.filter((j) => j.karigarId === karigarId && !j.closedAt);

  const { busy, run } = useChange(notify);
  if (!party) return null;

  const settle = async (final: boolean) => {
    const read = () => ({ karigarId, amount: amountOf(amountText, 'Amount'), pay, final, staffId: me.id });
    const done = () => (final ? `${party.name}'s account is settled` : `${formatINR(read().amount)} saved`);
    const ok = LIVE ? await run(async () => { await live.settleKarigar(read()); return done(); }) : attempt(notify, () => { settleKarigar(read()); return done(); });
    if (ok) setAmount(null);
  };
  const giveMore = async () => {
    const read = () => amountOf(advance, 'Advance');
    const done = () => `Advance of ${formatINR(read())} given`;
    const ok = LIVE ? await run(async () => { await live.giveAdvance(karigarId, read(), pay); return done(); }) : attempt(notify, () => { giveAdvance(karigarId, read(), pay, me.id); return done(); });
    if (!ok) return;
    setAdvance('');
    setAmount(null);
  };

  return (
    <Modal title={party.name} size="lg" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Wages owed" value={formatINR(money.wages)} />
          <Stat label="Advance with them" value={formatINR(money.advance)} />
          <Stat label="Good / rejected" value={`${stats.good} / ${stats.rejected}`} hint={`${stats.pending} to come`} />
          <Stat label="Material wasted" value={`${stats.wastePercent}%`} hint="of what was used, by value" tone={stats.wastePercent > 10 ? 'bad' : undefined} />
        </div>
        <section aria-label="Settle" className="space-y-3 rounded-xl p-3 ring-1 ring-slate-200">
          <p className="text-sm">
            {money.net > 0 ? <>After the advance, <b>{formatINR(money.net)}</b> is to be paid.</> : money.net < 0 ? <>{party.name} owes us <b>{formatINR(-money.net)}</b>.</> : 'Nothing is due on either side.'}
            {openJobs.length ? <span className="text-slate-500"> {openJobs.length} job(s) still open.</span> : null}
          </p>
          <Field label={money.net < 0 ? 'Amount received back' : 'Amount to pay'}><RupeeInput value={amountText} onChange={(e) => setAmount(e.target.value)} /></Field>
          <LivePay value={pay} onChange={setPay} label={money.net < 0 ? 'Received by' : 'Paid by'} />
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" disabled={busy} onClick={() => void settle(false)}>{money.net < 0 ? 'Save money received' : 'Pay wages'}</Button>
            <Button disabled={busy} onClick={() => void settle(true)}>Final settlement</Button>
            {party.mobile ? (
              <a className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50" target="_blank" rel="noreferrer"
                href={waLink(party.mobile, `${data.settings.businessName}: ${party.name}, wages due ${formatINR(money.wages)}, advance ${formatINR(money.advance)}, ${money.net < 0 ? 'you owe' : 'to be paid'} ${formatINR(due)}.`)}>
                <MessageCircle size={16} /> Send on WhatsApp
              </a>
            ) : null}
          </div>
          <p className="text-xs text-slate-500">Any advance is cut from the wages first. Final settlement needs every job closed.</p>
        </section>
        <section aria-label="New advance" className="flex flex-wrap items-end gap-2">
          <Field label="New advance" className="min-w-40 flex-1"><RupeeInput value={advance} onChange={(e) => setAdvance(e.target.value)} /></Field>
          <Button disabled={busy} onClick={() => void giveMore()}>Give advance</Button>
        </section>
        {typeof rows === 'string' ? <p role="status" className="text-sm text-slate-500">{rows}</p> : <StatementTable rows={rows} name={party.name} />}
      </div>
    </Modal>
  );
}
