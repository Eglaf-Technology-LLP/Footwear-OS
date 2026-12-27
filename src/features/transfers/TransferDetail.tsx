import { useMemo, useState } from 'react';
import { useOnline } from '../../data/onlineStore';
import { ArrowLeft, Printer } from 'lucide-react';
import { attempt, Card, useChange, useMe, useSenior, type Notify } from '../../components/kit';
import { cellClass, PrintDialog } from '../../components/PrintDialog';
import { GroupTitle, ScanBox, SizeInputs } from '../../components/SizeGrid';
import { Button } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { addScan, designColours, freeStock, nPairs, NOTHING_PICKED, setTyped, sumByVariant, type LotQty } from '../../data/lots';
import { useCounter, useData } from '../../data/store';
import {
  canActFor, onTheWay, pairsOf, pickKey, SHORT_REASONS, STATUS_LABEL, transferStatus, useTransfers, type ShortReason, type Transfer,
} from '../../data/transfersStore';
import { formatINR } from '../../domain/money';
import { formatDate, formatDateTime } from '../../lib/util';
import { cancelTransfer, freeToSend, receiveTransfer, sendTransfer, writeOffTransfer } from '../../live/actions/stock';
import { isCounter, useLive } from '../../live/engine';
import { Field, inputClass } from '../stockin/Field';
import { inEnglish } from '../../lang/say';

export function TransferDetail({ transfer: t, notify, onBack }: { transfer: Transfer; notify: Notify; onBack: () => void }) {
  const me = useMe();
  const { locations, designs, variants, batches, movements, staff, settings } = useData();
  const cart = useCounter((s) => s.lines);
  const pickId = LIVE ? pickKey(t) : t.id;
  const typed = useTransfers((s) => s.picked[pickId]) ?? NOTHING_PICKED;
  const kept = useTransfers((s) => s.kept);
  const { busy, run } = useChange(notify);
  /** A counter asks and cancels; pairs are sent and received from the owner's or a manager's own login. */
  const counter = useLive(isCounter);
  const askOnly = LIVE && counter;
  const actions = useTransfers.getState();
  const [carrier, setCarrier] = useState('');
  const [place, setPlace] = useState(t.to);
  const [reason, setReason] = useState<ShortReason | ''>(t.shortage?.reason ?? '');
  const [why, setWhy] = useState('');
  const [printing, setPrinting] = useState(false);
  const sent = t.dispatch;

  const status = transferStatus(t);
  const name = (id: string) => locations.find((l) => l.id === id)?.name ?? '?';
  const who = (id: string) => staff.find((s) => s.id === id)?.name ?? '?';
  const sending = status === 'requested';
  const receiving = status === 'in_transit' || status === 'short';
  const way = useMemo(() => sumByVariant(batches, onTheWay(t)), [batches, t]);
  const webOrders = useOnline((s) => s.orders);
  const free = useMemo(() => sumByVariant(batches, LIVE ? freeToSend(movements, kept, t.from) : freeStock(movements, t.from, cart, settings.locationId, webOrders, { shelfOnly: true })), [batches, movements, t.from, cart, settings.locationId, webOrders, kept]);
  const asked = new Map(t.lines.map((l) => [l.variantId, l.qty]));
  const limit = sending ? asked : way;
  // Live, another login can receive some of these pairs meanwhile. A size that is gone has no box to clear.
  const picked = LIVE ? { ...typed, count: Object.fromEntries(Object.entries(typed.count).filter(([id]) => limit.has(id))) } : typed;
  const groups = designColours(designs, variants)
    .map((g) => ({ ...g, variants: g.variants.filter((v) => limit.has(v.id)) }))
    .filter((g) => g.variants.length > 0);
  const total = Object.values(picked.count).reduce((a, n) => a + n, 0);
  const left = [...way.values()].reduce((a, n) => a + n, 0) - total;
  const senior = useSenior();
  const mayAct = LIVE ? senior : sending ? canActFor(t.from, me.role, settings.locationId) : canActFor(place, me.role, settings.locationId);

  const words = (lots: readonly LotQty[]) => {
    const sum = sumByVariant(batches, new Map(lots.map((l) => [l.batchId, l.qty])));
    return designColours(designs, variants)
      .map((g) => ({ g, own: g.variants.filter((v) => sum.has(v.id)) }))
      .filter((x) => x.own.length > 0)
      .map(({ g, own }) => ({ key: g.key, name: `${g.design.designNo} ${g.design.name}${g.colour ? `, ${g.colour}` : ''}`, hsn: g.design.hsn, sizes: own.map((v) => `${v.size}×${sum.get(v.id)}`).join(', '), pairs: own.reduce((a, v) => a + (sum.get(v.id) ?? 0), 0) }));
  };
  const line = (lots: readonly LotQty[]) => words(lots).map((w) => `${w.name}: ${w.sizes}`).join('; ');

  const moveLive = () =>
    void run(async () => {
      if (sending) {
        await sendTransfer(t.id, picked, carrier);
        setPlace(t.to);
        return `${nPairs(total)} are on the way to ${name(t.to)}`;
      }
      await receiveTransfer(t.id, picked, place, place === t.to && left > 0 ? reason || undefined : undefined);
      return `${nPairs(total)} received at ${name(place)}`;
    });

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button tone="ghost" onClick={onBack}><ArrowLeft size={16} /> Transfers</Button>
          <h1 className="text-2xl font-bold tracking-tight">{t.no}</h1>
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${status === 'short' ? 'bg-rose-100 text-rose-800' : status === 'done' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>{STATUS_LABEL[status]}</span>
          {t.dispatch ? <Button className="ml-auto" onClick={() => setPrinting(true)}><Printer size={16} /> Delivery challan</Button> : null}
        </div>
        <p className="text-sm font-medium">{name(t.from)} → {name(t.to)}</p>

        {askOnly && (sending || receiving) ? (
          <Card title={sending ? 'Pairs asked for' : 'Still on the way'}>
            <p className="num text-sm">
              {groups.map((g) => `${g.design.designNo} ${g.design.name}${g.colour ? `, ${g.colour}` : ''}: ${g.variants.map((v) => `${v.size}×${limit.get(v.id)}`).join(', ')}`).join('; ')}
            </p>
            <p className="mt-2 text-sm text-amber-800">The owner or a manager {sending ? 'sends' : 'receives'} these pairs from their own login.</p>
          </Card>
        ) : null}
        {(sending || receiving) && !askOnly ? (
          <>
            <Card title={sending ? 'What is going into the carton' : 'What is in the carton'}>
              <div className="space-y-3">
                {receiving ? (
                  <Field label="The pairs are now at">
                    <select className={`${inputClass} sm:w-80`} value={place} onChange={(e) => setPlace(e.target.value)}>
                      <option value={t.to}>{name(t.to)}</option>
                      <option value={t.from}>{name(t.from)} (came back)</option>
                    </select>
                  </Field>
                ) : null}
                <ScanBox
                  notify={notify}
                  onScan={(batch, v) => {
                    if ((picked.count[v.id] ?? 0) + 1 > (limit.get(v.id) ?? 0)) {
                      return notify(sending ? `Size ${v.size}: not asked, or already enough` : `Size ${v.size}: more than was sent. Keep it aside and call ${name(t.from)}.`, 'error');
                    }
                    actions.setPicked(pickId, addScan(picked, batch));
                    notify(`Size ${v.size}: ${(picked.count[v.id] ?? 0) + 1}`);
                  }}
                />
                {groups.map((g) => (
                  <section key={g.key} aria-label={g.design.name} className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                    <div className="w-56"><GroupTitle group={g} /></div>
                    <SizeInputs
                      variants={g.variants}
                      label={sending ? 'Pairs to send' : 'Pairs received'}
                      value={(id) => picked.count[id] ?? 0}
                      onChange={(id, n) => actions.setPicked(pickId, setTyped(picked, id, n, batches))}
                      hint={(id) => {
                        const n = picked.count[id] ?? 0;
                        return sending
                          ? { text: `of ${asked.get(id)}, have ${free.get(id) ?? 0}`, warn: n > (asked.get(id) ?? 0) || n > (free.get(id) ?? 0) }
                          : { text: `of ${way.get(id)} sent`, warn: n > (way.get(id) ?? 0) };
                      }}
                    />
                  </section>
                ))}
              </div>
            </Card>
            <Card>
              <div className="flex flex-wrap items-end gap-3">
                {sending ? (
                  <Field label="Sent with (driver, vehicle)" className="w-full sm:w-64">
                    <input className={inputClass} value={carrier} onChange={(e) => setCarrier(e.target.value)} />
                  </Field>
                ) : place === t.to && left > 0 ? (
                  <Field label={`${nPairs(left)} short. Why?`} className="w-full sm:w-64">
                    <select className={inputClass} value={reason} onChange={(e) => setReason(e.target.value as ShortReason | '')}>
                      <option value="">Choose…</option>
                      {Object.entries(SHORT_REASONS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
                    </select>
                  </Field>
                ) : null}
                <span className="num ml-auto text-sm font-semibold">{nPairs(total)}</span>
                {sending ? (
                  <Button
                    onClick={() => {
                      let p = NOTHING_PICKED;
                      for (const l of t.lines) p = setTyped(p, l.variantId, Math.max(0, Math.min(l.qty, free.get(l.variantId) ?? 0)), batches);
                      actions.setPicked(pickId, p);
                    }}
                  >
                    Fill all
                  </Button>
                ) : null}
                {mayAct ? (
                  <Button
                    tone="primary"
                    disabled={busy}
                    onClick={() =>
                      LIVE ? moveLive() : attempt(notify, () => {
                        if (sending) {
                          actions.dispatch(t.id, carrier, me.id);
                          setPlace(t.to);
                          return `${nPairs(total)} are on the way to ${name(t.to)}`;
                        }
                        actions.receive(t.id, place, reason || undefined, me.id);
                        return `${nPairs(total)} received at ${name(place)}`;
                      })
                    }
                  >
                    {busy ? 'Saving…' : sending ? 'Send' : 'Receive'}
                  </Button>
                ) : null}
              </div>
              {!mayAct ? (
                <p className="mt-2 text-sm text-amber-800">
                  {senior ? `Only ${name(sending ? t.from : place)} or the owner can do this step.` : 'What you scan is kept. The owner or a manager must enter their PIN to finish.'}
                </p>
              ) : null}
            </Card>
          </>
        ) : null}

        {status === 'short' && senior ? (
          <Card title="Settle the missing pairs">
            <p className="text-sm text-slate-600">
              Still missing: {line([...onTheWay(t)].map(([batchId, qty]) => ({ batchId, qty })))}. Found them? Receive them above. Lost for good? Write them off as a loss.
            </p>
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <Field label="Reason for the loss" className="w-full sm:w-72">
                <input className={inputClass} value={why} onChange={(e) => setWhy(e.target.value)} />
              </Field>
              <Button tone="danger" disabled={busy} onClick={() => LIVE ? void run(async () => { await writeOffTransfer(t.id, why); return 'Written off as a loss'; }) : attempt(notify, () => { actions.writeOff(t.id, why, me.id); return 'Written off as a loss'; })}>Write off</Button>
            </div>
          </Card>
        ) : null}

        {sending && (senior || t.requestedBy === me.id) ? (
          <Card title="Not needed any more?">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Reason" className="w-full sm:w-72">
                <input className={inputClass} value={why} onChange={(e) => setWhy(e.target.value)} />
              </Field>
              <Button disabled={busy} onClick={() => LIVE ? void run(async () => { await cancelTransfer(t.id, why, me.id); return `${t.no} cancelled`; }) : attempt(notify, () => { actions.cancel(t.id, why, me.id); return `${t.no} cancelled`; })}>Cancel transfer</Button>
            </div>
          </Card>
        ) : null}

        <Card title="What happened">
          <ol className="space-y-1.5 text-sm">
            <li>{formatDateTime(t.requestedAt)} · {who(t.requestedBy)} asked for {nPairs(pairsOf(t.lines))}{t.note ? `: ${t.note}` : ''}</li>
            {t.cancelled ? <li>{formatDateTime(t.cancelled.at)} · {who(t.cancelled.by)} cancelled: {t.cancelled.reason}</li> : null}
            {t.dispatch ? <li>{formatDateTime(t.dispatch.at)} · {who(t.dispatch.by)} sent {nPairs(pairsOf(t.dispatch.lots))}{t.dispatch.carrier ? ` with ${t.dispatch.carrier}` : ''} ({line(t.dispatch.lots)})</li> : null}
            {t.receipts.map((r) => <li key={r.id ?? r.at}>{formatDateTime(r.at)} · {who(r.by)} received {nPairs(pairsOf(r.lots))} at {name(r.place)} ({line(r.lots)})</li>)}
            {t.shortage ? <li>{formatDateTime(t.shortage.at)} · {who(t.shortage.by)} reported a shortage: {SHORT_REASONS[t.shortage.reason]}</li> : null}
            {t.writeOffs.map((r) => <li key={r.id ?? r.at}>{formatDateTime(r.at)} · {who(r.by)} wrote off {nPairs(pairsOf(r.lots))}: {r.reason}{me.role === 'owner' ? ` (${formatINR(r.value)})` : ''}</li>)}
          </ol>
        </Card>
      </div>

      {printing && sent ? (
        <PrintDialog title={`Delivery challan ${t.no}`} onClose={() => setPrinting(false)}>{inEnglish(() => <>
          <div className="text-center">
            <div className="text-lg font-bold">{settings.businessName}</div>
            <div>GSTIN {settings.gstin}</div>
            <div className="mt-1 font-bold">DELIVERY CHALLAN (moved between our own places, not a sale)</div>
          </div>
          <div className="my-3 flex justify-between gap-4">
            <div>From: {name(t.from)}<br />To: {name(t.to)}</div>
            <div className="text-right">No. {t.no}<br />Date {formatDate(sent.at)}{sent.carrier ? <><br />With {sent.carrier}</> : null}</div>
          </div>
          <table className="w-full border-collapse">
            <thead><tr>{['Design', 'HSN', 'Sizes', 'Pairs', 'Received'].map((h) => <th key={h} className={`${cellClass} text-left`}>{h}</th>)}</tr></thead>
            <tbody>
              {words(sent.lots).map((w) => (
                <tr key={w.key}><td className={cellClass}>{w.name}</td><td className={cellClass}>{w.hsn}</td><td className={cellClass}>{w.sizes}</td><td className={`${cellClass} num text-right`}>{w.pairs}</td><td className={cellClass} /></tr>
              ))}
              <tr><td className={`${cellClass} font-bold`} colSpan={3}>Total</td><td className={`${cellClass} num text-right font-bold`}>{pairsOf(sent.lots)}</td><td className={cellClass} /></tr>
            </tbody>
          </table>
          <div className="mt-12 flex justify-between"><span>Sent by</span><span>Received by</span></div>
        </>)}</PrintDialog>
      ) : null}
    </div>
  );
}
