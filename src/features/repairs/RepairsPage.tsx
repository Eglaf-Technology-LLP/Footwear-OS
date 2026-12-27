import { useMemo, useState } from 'react';
import { MessageCircle, Plus, Printer, Wrench } from 'lucide-react';
import { Card, Page, Tabs, useChange, useMe, useSenior, waLink, type ModuleProps, type Notify } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Modal, PrintPortal } from '../../components/ui';
import {
  failRows, isLate, OUTCOMES, PROBLEMS, REPAIR_STATUS, repairItem, repairStatus, repairText, useCare, type FailRow, type Repair, type RepairInput, type RepairOutcome, type RepairStep,
} from '../../data/care';
import { LIVE } from '../../data/mode';
import { dayOf } from '../../data/period';
import { localDay } from '../../data/purchase';
import { findOpenShift, stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import { inTransitByBatch, useTransfers } from '../../data/transfersStore';
import { formatINR } from '../../domain/money';
import { go, useRouteParam } from '../../lib/router';
import { formatDate, printWithPage } from '../../lib/util';
import { moveRepair, repairPhoto, useCareYear } from '../../live/actions/care';
import { settingsAt } from '../../live/actions/orderWork';
import { isCounter, useLive } from '../../live/engine';
import { Loaded } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';
import { RepairForm } from './RepairForm';

type Tab = 'open' | 'closed' | 'fails';
const day = (d: string) => formatDate(`${d}T12:00:00`);

/** Pairs taken for repair and complaints: a slip number, a promised day, and which goods fail. */
export function RepairsPage({ notify }: ModuleProps) {
  const senior = useSenior();
  const data = useData();
  const repairs = useCare((s) => s.repairs);
  const fromBill = useRouteParam('bill');
  const [tab, setTab] = useState<Tab>('open');
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState<Partial<RepairInput> | null>(fromBill ? { billId: fromBill } : null);
  const today = localDay();
  const shown = repairs.filter((r) => Boolean(r.closedAt) === (tab === 'closed'));
  const late = repairs.filter((r) => isLate(r, today)).length;
  const current = repairs.find((r) => r.id === open);
  const columns: ReportColumn<Repair>[] = [
    { head: 'Slip', value: (r) => r.no },
    { head: 'Pair', value: (r) => repairItem(r, data) },
    { head: 'Customer', value: (r) => [r.name, r.mobile].filter(Boolean).join(', ') },
    { head: 'Problem', value: (r) => PROBLEMS[r.problem] },
    { head: 'Taken', kind: 'date', value: (r) => dayOf(r.at) },
    { head: 'Promised', kind: 'date', value: (r) => r.dueOn, show: (r) => <span className={isLate(r, today) ? 'font-semibold text-rose-700' : ''}>{day(r.dueOn)}{isLate(r, today) ? ', late' : ''}</span> },
    { head: 'Status', value: (r) => (r.outcome ? OUTCOMES[r.outcome] : REPAIR_STATUS[repairStatus(r)]) },
  ];
  return (
    <Page icon={Wrench} title="Repairs and complaints" hint="Every pair gets a slip number and a promised day." actions={<Button tone="primary" onClick={() => setMaking({})}><Plus size={16} /> Take a pair</Button>}>
      <Tabs value={tab} onChange={setTab} options={[{ id: 'open', label: `With us${late ? ` (${late} late)` : ''}` }, { id: 'closed', label: 'Given back' }, ...(senior ? [{ id: 'fails' as const, label: 'Which goods fail' }] : [])]} />
      {tab === 'fails' && senior ? <Fails /> : (
        <ReportTable
          title={tab === 'open' ? 'Pairs with us' : 'Pairs given back'} file={`repairs-${today}`} rows={shown} columns={columns} keyOf={(r) => r.id} onOpen={(r) => setOpen(r.id)}
          empty={tab === 'open' ? 'No pair is here for repair.' : 'Nothing in the last 60 days.'}
        />
      )}
      {current ? <RepairDialog key={current.id} repair={current} notify={notify} onClose={() => setOpen(null)} /> : null}
      {making ? <RepairForm start={making} notify={notify} onClose={() => setMaking(null)} onSaved={(r) => { setMaking(null); setTab('open'); setOpen(r.id); }} /> : null}
    </Page>
  );
}

function RepairDialog({ repair: r, notify, onClose }: { repair: Repair; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const data = useData();
  const counter = useLive(isCounter) || !LIVE;
  const { busy, run } = useChange(notify);
  const [photo, setPhoto] = useState<string | null>(typeof r.photo === 'string' ? r.photo : null);
  const [who, setWho] = useState(r.sentTo ?? '');
  const [outcome, setOutcome] = useState<RepairOutcome>('repaired');
  const [cash, setCash] = useState(true);
  const [due, setDue] = useState(r.dueOn);
  const status = repairStatus(r);
  const item = repairItem(r, data);
  const lot = data.batches.find((b) => b.id === r.batchId);
  const shift = counter ? findOpenShift(data.shifts) : undefined;
  const s = settingsAt(r.locationId);
  const step = (x: RepairStep, said: string) => run(async () => { await moveRepair(r.id, x, me.id); return said; });
  const give = async () => {
    if (!(await step({ step: 'given', outcome }, `${r.no}: given back`))) return;
    // The slip is closed first, so the money cannot be taken twice for it.
    if (r.charge > 0 && shift && cash) data.addCashMovement('in', r.charge, `Repair ${r.no}`, me.id);
    onClose();
  };
  return (
    <Modal
      title={`Slip ${r.no}`} size="lg" onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => printWithPage('margin: 0')}><Printer size={16} /> Print slip</Button>
          {r.mobile && status !== 'closed' ? (
            <a className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer" href={waLink(r.mobile, repairText(r, item, s))}>
              <MessageCircle size={16} /> {status === 'ready' ? 'Tell: it is ready' : 'Send the slip'}
            </a>
          ) : null}
          {status === 'here' || status === 'sent' ? <Button tone="primary" disabled={busy} onClick={() => void step({ step: 'ready' }, `${r.no} is ready`)}>It is ready</Button> : null}
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-1">
          <p><b>{item}</b> · {r.kind === 'complaint' ? 'Complaint' : 'Repair'} · {r.outcome ? OUTCOMES[r.outcome] : REPAIR_STATUS[status]}{isLate(r) ? <span className="font-semibold text-rose-700"> · late</span> : null}</p>
          <p>{PROBLEMS[r.problem]}{r.note ? `: ${r.note}` : ''}</p>
          <p className="num text-slate-600">{[r.name, r.mobile].filter(Boolean).join(', ')}</p>
          <p className="num text-slate-600">
            Taken {formatDate(r.at)} by {data.staff.find((x) => x.id === r.by)?.name}. Promised {day(r.dueOn)}. {r.charge ? `Charge ${formatINR(r.charge)}.` : 'No charge.'}
            {r.billNo ? ` Bill ${r.billNo}.` : ''}{lot ? ` Lot ${lot.lotNo}${lot.vendor ? ` of ${lot.vendor}` : ''}.` : ''}
            {r.sentTo ? ` With ${r.sentTo} since ${formatDate(r.sentAt!)}.` : ''}{r.closedAt ? ` Given back ${formatDate(r.closedAt)}.` : ''}
          </p>
          {photo ? <img src={photo} alt="The pair when it was taken" className="max-h-60 rounded-xl" /> : r.photo ? <Button disabled={busy} onClick={() => void run(async () => { setPhoto(await repairPhoto(r)); return 'Photo loaded'; })}>Show the photo</Button> : null}
        </div>
        {status === 'closed' ? null : (
          <>
            {status === 'ready' ? null : (
              <Card title="Send it for repair">
                <div className="flex gap-2"><input aria-label="Who repairs it" className={inputClass} maxLength={100} value={who} onChange={(e) => setWho(e.target.value)} placeholder="Mochi, karigar or vendor" /><Button disabled={busy || !who.trim()} onClick={() => void step({ step: 'sent', sentTo: who }, `${r.no}: with ${who.trim()}`)}>Sent</Button></div>
              </Card>
            )}
            {status === 'ready' ? null : (
              <Card title="Change the promised day">
                <div className="flex gap-2"><input aria-label="Another promised day" type="date" className={inputClass} min={localDay()} value={due} onChange={(e) => setDue(e.target.value)} /><Button disabled={busy || due === r.dueOn} onClick={() => void step({ step: 'day', dueOn: due }, `Promised for ${day(due)}`)}>Change</Button></div>
              </Card>
            )}
            <Card title="Give it back">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="How it ended" className="min-w-44 flex-1">
                  <select className={inputClass} value={outcome} onChange={(e) => setOutcome(e.target.value as RepairOutcome)}>{Object.entries(OUTCOMES).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
                </Field>
                <Button tone="success" disabled={busy} onClick={() => void give()}>Given back</Button>
              </div>
              {r.charge > 0 ? (shift ? (
                <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={cash} onChange={(e) => setCash(e.target.checked)} /> {formatINR(r.charge)} taken in cash: put it in the drawer of this counter</label>
              ) : <p className="mt-2 text-slate-600">Take {formatINR(r.charge)}. It is not booked by itself here: enter it at the counter under Shift & cash, or as income in Accounts.</p>) : null}
              {outcome === 'replaced' || outcome === 'money_back' ? (
                <p className="mt-2 text-slate-600">This only closes the slip. The pair and the money move under <button type="button" className="font-medium text-brand-700 underline" onClick={() => go(r.billId ? `returns?bill=${r.billId}` : 'returns')}>Exchange and return</button>.</p>
              ) : null}
            </Card>
          </>
        )}
      </div>
      <PrintPortal><Slip repair={r} item={item} /></PrintPortal>
    </Modal>
  );
}

/** 80 mm, for the customer. */
function Slip({ repair: r, item }: { repair: Repair; item: string }) {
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

function Fails() {
  const data = useData();
  const transfers = useTransfers((s) => s.transfers);
  const year = useCareYear();
  const [by, setBy] = useState<'vendor' | 'design'>('vendor');
  const rows = useMemo(() => {
    const stock = stockByBatch(data.movements);
    for (const [id, n] of inTransitByBatch(transfers)) stock.set(id, (stock.get(id) ?? 0) + n);
    return failRows(year.data?.repairs ?? [], by, data, stock);
  }, [year.data, by, data.batches, data.designs, data.variants, data.movements, transfers]);
  const columns: ReportColumn<FailRow>[] = [
    { head: by === 'vendor' ? 'Vendor' : 'Design', value: (r) => r.name }, { head: 'Came back', kind: 'number', value: (r) => r.problems, total: true },
    { head: 'Pairs that left the shop', kind: 'number', value: (r) => r.sold }, { head: 'In 100 pairs', kind: 'percent', value: (r) => r.percent }, { head: 'Most often', value: (r) => PROBLEMS[r.most] },
  ];
  return (
    <Loaded view={year}>
      {() => (
        <>
          <Tabs value={by} onChange={setBy} options={[{ id: 'vendor', label: 'By vendor' }, { id: 'design', label: 'By design' }]} />
          <ReportTable title="Which goods come back" file={`goods-that-fail-${localDay()}`} subtitle="Slips of the last 365 days" rows={rows} columns={columns} keyOf={(r) => r.key} empty="No pair of ours came back." />
          <p className="text-sm text-slate-600">A pair that was only tight or loose is not counted. The pairs that left the shop are counted since the first lot.</p>
        </>
      )}
    </Loaded>
  );
}
