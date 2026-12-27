import { useMemo, useState } from 'react';
import { Hammer, MessageCircle, Plus, TriangleAlert } from 'lucide-react';
import { Page, Table, Tabs, attempt, useChange, useMe, waLink, type ModuleProps } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import { allVouchers } from '../../data/books';
import { LIVE } from '../../data/mode';
import { daysLate, formatQty, jobProgress, karigarStats, lineProgress, materialPools, type Job, type Material } from '../../data/karigar';
import { addUsualMaterials, karigarMoney, useKarigar } from '../../data/karigarStore';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import * as live from '../../live/actions/karigar';
import { countOf } from '../payables/MoneyParts';
import { VendorDialog } from '../stockin/VendorDialog';
import { KarigarAccount } from './KarigarAccount';
import { CloseJobDialog, IssueDialog, NewJobDialog } from './JobDialogs';
import { BuyDialog, CountDialog, NewMaterialDialog } from './MaterialDialogs';
import { ReceiveDialog } from './ReceiveDialog';

type Open =
  | { kind: 'job' | 'karigar' | 'buy' | 'material' }
  | { kind: 'receive' | 'issue' | 'close'; id: string }
  | { kind: 'account'; id: string }
  | { kind: 'count'; id: string };

/** Material goes out, finished pairs come back, wages are paid. */
export function KarigarPage({ notify }: ModuleProps) {
  const me = useMe();
  const isOwner = me.role === 'owner';
  const [tab, setTab] = useState<'work' | 'people' | 'material'>('work');
  const [open, setOpen] = useState<Open | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const data = useData();
  const { materials, moves, jobs, receipts } = useKarigar();
  const today = localDay();
  const vouchers = useMemo(() => allVouchers(data), [data]);
  const people = data.parties.filter((p) => p.kind === 'karigar');
  const nameOf = (id: string) => data.parties.find((p) => p.id === id)?.name ?? 'Karigar';

  const active = jobs.filter((j) => !j.closedAt).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const closed = jobs.filter((j) => j.closedAt);
  const pending = active.reduce((a, j) => a + jobProgress(j, receipts).pending, 0);
  const late = active.filter((j) => daysLate(j, receipts, today) > 0).length;
  const net = people.reduce((a, p) => a + Math.max(0, karigarMoney(p.id, vouchers).net), 0);
  const store = materialPools(moves);
  const outside = new Map<string, number>();
  for (const m of moves) if (m.jobId) outside.set(m.materialId, (outside.get(m.materialId) ?? 0) + m.qty);
  const close = () => setOpen(null);
  const { busy, run } = useChange(notify);
  const usual = () => {
    const done = 'Leather, velvet, sole, thread and beads added';
    if (LIVE) return void run(async () => { await live.addUsualMaterials(); return done; });
    attempt(notify, () => { addUsualMaterials(me.id); return done; });
  };
  // Looked up again each time: the job or material may change while its dialog is open.
  const job = open && 'id' in open ? jobs.find((j) => j.id === open.id && !j.closedAt) : undefined;
  const counted = open?.kind === 'count' ? materials.find((m) => m.id === open.id) : undefined;

  return (
    <Page
      icon={Hammer}
      title="Karigar"
      hint="Give material and work, receive finished pairs, pay wages."
      actions={
        <>
          <Button onClick={() => setOpen({ kind: 'karigar' })}>
            <Plus size={16} /> New karigar
          </Button>
          <Button tone="primary" onClick={() => setOpen({ kind: 'job' })}>
            <Plus size={16} /> Give work
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Pairs still to come" value={String(pending)} hint={countOf(active.length, 'open job')} />
        <Stat label="Late jobs" value={String(late)} tone={late ? 'bad' : undefined} />
        <Stat label="Wages to pay" value={formatINR(net, true)} hint="after advances" />
        {isOwner ? <Stat label="Material at cost" value={formatINR(moves.reduce((a, m) => a + m.value, 0), true)} hint="store and with karigars" /> : <Stat label="Finished jobs" value={String(closed.length)} />}
      </div>
      <Tabs value={tab} onChange={setTab} options={[{ id: 'work', label: 'Work' }, { id: 'people', label: 'Karigar accounts' }, { id: 'material', label: 'Material' }]} />

      {tab === 'work' ? (
        <div className="space-y-3">
          {active.length === 0 ? <p className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500 ring-1 ring-slate-200">No work is with a karigar. Use Give work to start.</p> : null}
          {active.map((j) => (
            <JobCard key={j.id} job={j} karigar={nameOf(j.karigarId)} mobile={data.parties.find((p) => p.id === j.karigarId)?.mobile} today={today} onOpen={(kind) => setOpen({ kind, id: j.id })} />
          ))}
          {closed.length > 0 ? (
            <Button tone="ghost" onClick={() => setShowClosed(!showClosed)}>
              {showClosed ? 'Hide' : 'Show'} {countOf(closed.length, 'finished job')}
            </Button>
          ) : null}
          {showClosed ? closed.map((j) => <JobCard key={j.id} job={j} karigar={nameOf(j.karigarId)} today={today} />) : null}
        </div>
      ) : null}

      {tab === 'people' ? (
        <Table
          rows={people}
          keyOf={(p) => p.id}
          empty="No karigar yet. Add one with New karigar."
          columns={[
            { head: 'Karigar', cell: (p) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setOpen({ kind: 'account', id: p.id })}>{p.name}</button> },
            { head: 'Wages owed', right: true, cell: (p) => formatINR(karigarMoney(p.id, vouchers).wages) },
            { head: 'Advance', right: true, cell: (p) => formatINR(karigarMoney(p.id, vouchers).advance) },
            {
              head: 'To pay',
              right: true,
              cell: (p) => {
                const n = karigarMoney(p.id, vouchers).net;
                return <span className={`font-semibold ${n < 0 ? 'text-amber-700' : ''}`}>{n < 0 ? `Owes us ${formatINR(-n)}` : formatINR(n)}</span>;
              },
            },
            { head: 'Pairs good / rejected', right: true, cell: (p) => { const s = karigarStats(p.id, jobs, receipts, moves, today); return `${s.good} / ${s.rejected}`; } },
            { head: 'Wastage', right: true, cell: (p) => `${karigarStats(p.id, jobs, receipts, moves, today).wastePercent}%` },
          ]}
        />
      ) : null}

      {tab === 'material' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" onClick={() => setOpen({ kind: 'buy' })} disabled={materials.length === 0}>
              Buy material
            </Button>
            <Button onClick={() => setOpen({ kind: 'material' })}>
              <Plus size={16} /> New material
            </Button>
            {materials.length === 0 ? (
              <Button disabled={busy} onClick={usual}>Add the usual materials</Button>
            ) : null}
          </div>
          <Table
            rows={materials}
            keyOf={(m) => m.id}
            empty="No material yet. Add the usual ones or your own."
            columns={[
              { head: 'Material', cell: (m) => <><span className="font-medium">{m.name}</span><button type="button" className="block text-xs font-medium text-indigo-700 hover:underline" aria-label={`Count ${m.name}`} onClick={() => setOpen({ kind: 'count', id: m.id })}>Count</button></> },
              { head: 'In our store', right: true, cell: (m) => <Qty n={store.get(m.id)?.qty ?? 0} unit={m.unit} /> },
              { head: 'With karigars', right: true, cell: (m) => <Qty n={outside.get(m.id) ?? 0} unit={m.unit} /> },
              ...(isOwner ? [{ head: 'Store value', right: true, cell: (m: Material) => formatINR(store.get(m.id)?.value ?? 0) }] : []),
            ]}
          />
        </div>
      ) : null}

      {open?.kind === 'karigar' ? <VendorDialog staffId={me.id} onClose={close} onSaved={(v) => { close(); notify(`${v.name} added`); }} /> : null}
      {open?.kind === 'job' ? <NewJobDialog notify={notify} onClose={close} onSaved={() => { close(); setTab('work'); }} /> : null}
      {open?.kind === 'receive' && job ? <ReceiveDialog job={job} notify={notify} onClose={close} /> : null}
      {open?.kind === 'issue' && job ? <IssueDialog job={job} notify={notify} onClose={close} /> : null}
      {open?.kind === 'close' && job ? <CloseJobDialog job={job} notify={notify} onClose={close} /> : null}
      {open?.kind === 'account' ? <KarigarAccount karigarId={open.id} notify={notify} onClose={close} /> : null}
      {open?.kind === 'buy' ? <BuyDialog notify={notify} onClose={close} /> : null}
      {open?.kind === 'material' ? <NewMaterialDialog notify={notify} onClose={close} /> : null}
      {counted ? <CountDialog material={counted} notify={notify} onClose={close} /> : null}
    </Page>
  );
}

const Qty = ({ n, unit }: { n: number; unit: string }) => <span className="whitespace-nowrap">{formatQty(n)} {unit}</span>;

function JobCard({ job, karigar, mobile, today, onOpen }: { job: Job; karigar: string; mobile?: string; today: string; onOpen?: (kind: 'receive' | 'issue' | 'close') => void }) {
  const { materials, moves, receipts } = useKarigar();
  const designs = useData((s) => s.designs);
  const shop = useData((s) => s.settings.businessName);
  const lines = lineProgress(job, receipts);
  const sum = jobProgress(job, receipts);
  const late = daysLate(job, receipts, today);
  const held = [...materialPools(moves, job.id)].filter(([, p]) => p.qty > 0);
  const design = designs.find((d) => d.id === job.lines[0]?.designId);
  const title = new Set(job.lines.map((l) => l.designId)).size > 1 ? `${job.lines.length} different pairs` : `${design?.name ?? 'Design'} ${design?.designNo ?? ''}`;
  const rejects = receipts.filter((r) => r.jobId === job.id && r.rejectReason).map((r) => r.rejectReason);
  const message = [
    `${shop}: job ${job.no}`,
    ...job.lines.map((l) => `${designs.find((d) => d.id === l.designId)?.name ?? ''} ${l.colour}, size ${l.size}: ${l.qty} pair, ${formatINR(l.rate, true)} each`),
    job.note ?? '',
    `Due ${formatDate(`${job.dueOn}T12:00:00`)}`,
  ].filter(Boolean).join('\n');

  return (
    <section aria-label={`Job ${job.no}`} className={`rounded-2xl bg-white p-3 ring-1 ${late ? 'ring-rose-300' : 'ring-slate-200'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold">
            Job {job.no} · {karigar}
            {job.orderNo ? <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">Order {job.orderNo}</span> : null}
          </h2>
          <p className="text-sm text-slate-600">{title}</p>
          {job.note ? <p className="text-xs text-slate-500">{job.note}</p> : null}
        </div>
        <div className="text-right text-sm">
          {job.closedAt ? <span className="text-slate-500">Finished {formatDate(job.closedAt)}</span> : <span>Due {formatDate(`${job.dueOn}T12:00:00`)}</span>}
          {late ? (
            <div className="flex items-center justify-end gap-1 font-semibold text-rose-700">
              <TriangleAlert size={14} /> {late} {late === 1 ? 'day' : 'days'} late
            </div>
          ) : null}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {job.lines.map((l) => {
          const p = lines.get(l.id)!;
          return (
            <span key={l.id} className={`num rounded-lg px-2 py-1 text-xs ${p.pending === 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100'}`}>
              Size <b>{l.size}</b>: {p.good} of {p.ordered}
              {p.rejected ? <span className="text-rose-700">, {p.rejected} rejected</span> : null}
            </span>
          );
        })}
      </div>
      <p className="num mt-2 text-xs text-slate-600">
        {sum.good} good, {sum.rejected} rejected, {sum.pending} {job.closedAt ? 'not made' : 'to come'}
        {held.length ? ` · material with karigar: ${held.map(([id, p]) => { const m = materials.find((x) => x.id === id); return `${m?.name} ${formatQty(p.qty)} ${m?.unit}`; }).join(', ')}` : ''}
        {rejects.length ? ` · rejected for: ${rejects.join('; ')}` : ''}
        {job.closeReason ? ` · ${job.closeReason}` : ''}
      </p>
      {onOpen ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button tone="primary" onClick={() => onOpen('receive')} disabled={sum.pending === 0}>
            Receive pairs
          </Button>
          <Button onClick={() => onOpen('issue')}>Give material</Button>
          <Button onClick={() => onOpen('close')}>Close job</Button>
          {mobile ? (
            <a className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50" href={waLink(mobile, message)} target="_blank" rel="noreferrer">
              <MessageCircle size={16} /> Send on WhatsApp
            </a>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
