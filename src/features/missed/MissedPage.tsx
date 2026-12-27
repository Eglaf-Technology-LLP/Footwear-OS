import { useMemo, useState } from 'react';
import { MessageCircle, SearchX } from 'lucide-react';
import { Card, Page, Tabs, useChange, useMe, useSenior, waLink, type ModuleProps, type Notify } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Stat } from '../../components/ui';
import { missedRows, missedSizes, tellText, useCare, useUnsentRequests, wishText, type MissedRow, type RequestStep, type SizeRequest } from '../../data/care';
import { nPairs } from '../../data/lots';
import { addDays } from '../../data/period';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { formatDate, formatTime, isSameLocalDay } from '../../lib/util';
import { moveRequest, useCareYear, useSendRequests } from '../../live/actions/care';
import { settingsAt } from '../../live/actions/orderWork';
import { Loaded } from '../../live/period';
import { useWaiting, type Waiting } from './useFree';

type Tab = 'tell' | 'today' | 'report';

/** Sizes that were asked for and not here: whom to tell, and what was lost by it. */
export function MissedPage({ notify }: ModuleProps) {
  const senior = useSenior();
  const waiting = useWaiting();
  const [tab, setTab] = useState<Tab>('tell');
  const unsent = useUnsentRequests((s) => s.items.length);
  useSendRequests();
  const ready = waiting.filter((w) => w.here && !w.request.toldAt).length;
  return (
    <Page icon={SearchX} title="Missed sizes" hint="At the counter, tap a size with no pairs to note it here.">
      {unsent > 0 ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{unsent} noted on this device and not sent yet. They go by themselves when the server answers.</p> : null}
      <Tabs value={tab} onChange={setTab} options={[{ id: 'tell', label: `Whom to tell${ready ? ` (${ready})` : ''}` }, { id: 'today', label: 'Noted today' }, ...(senior ? [{ id: 'report' as const, label: 'What was missed' }] : [])]} />
      {tab === 'tell' ? <Tell waiting={waiting} notify={notify} /> : null}
      {tab === 'today' ? <Today notify={notify} /> : null}
      {tab === 'report' && senior ? <Report /> : null}
    </Page>
  );
}

function useStep(notify: Notify) {
  const me = useMe();
  const { busy, run } = useChange(notify);
  return { busy, step: (r: SizeRequest, step: RequestStep, said: string) => void run(async () => { await moveRequest(r.id, step, me.id); return said; }) };
}

function Tell({ waiting, notify }: { waiting: readonly Waiting[]; notify: Notify }) {
  const { busy, step } = useStep(notify);
  const data = useData();
  const place = (id: string) => data.locations.find((l) => l.id === id)?.name ?? 'another place';
  const list = (rows: readonly Waiting[]) => (
    <ul className="divide-y divide-slate-100">
      {rows.map(({ request: r, places, here }) => {
        const item = wishText(r, data);
        return (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
            <div>
              <div className="font-semibold">{item}</div>
              <div className="num text-slate-600">{[r.name, r.mobile].filter(Boolean).join(', ')} · asked {formatDate(r.at)}{r.toldAt ? ` · told ${formatDate(r.toldAt)}` : ''}</div>
              {places.length > 0 ? <div className="num text-emerald-800">{places.map((p) => `${nPairs(p.pairs)} at ${place(p.locationId)}`).join(', ')}{here ? '' : '. Send them here with a transfer.'}</div> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {here ? (
                <a
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer"
                  href={waLink(r.mobile!, tellText(r, item, settingsAt(r.locationId)))} onClick={() => step(r, 'told', 'WhatsApp opened. Press send there.')}
                >
                  <MessageCircle size={16} /> {r.toldAt ? 'Tell again' : 'Tell on WhatsApp'}
                </a>
              ) : null}
              <Button disabled={busy} onClick={() => step(r, 'bought', 'Closed: bought')}>Bought</Button>
              <Button tone="ghost" disabled={busy} onClick={() => step(r, 'dropped', 'Closed: not wanted any more')}>Not wanted</Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
  const groups = [
    { title: 'Has come: tell them now', rows: waiting.filter((w) => w.here && !w.request.toldAt) },
    { title: 'Told, not bought yet', rows: waiting.filter((w) => w.request.toldAt) },
    { title: 'Still waiting', rows: waiting.filter((w) => !w.here && !w.request.toldAt) },
  ].filter((g) => g.rows.length > 0);
  if (groups.length === 0) return <Card><p className="text-sm text-slate-500">No one waits for a size.</p></Card>;
  return <>{groups.map((g) => <Card key={g.title} title={g.title}>{list(g.rows)}</Card>)}</>;
}

function Today({ notify }: { notify: Notify }) {
  const { busy, step } = useStep(notify);
  const requests = useCare((s) => s.requests);
  const data = useData();
  const rows = requests.filter((r) => isSameLocalDay(r.at) && !r.outcome);
  return (
    <Card title="Noted today">
      {rows.length === 0 ? <p className="text-sm text-slate-500">Nothing was noted today.</p> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <span><b>{wishText(r, data)}</b> <span className="num text-slate-500">{formatTime(r.at)}, {data.staff.find((s) => s.id === r.by)?.name}{r.mobile ? `, ${r.mobile}` : ''}</span></span>
              <Button tone="ghost" disabled={busy} onClick={() => step(r, 'mistake', 'Removed')}>Tapped by mistake</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const DAYS = [30, 90, 365] as const;
function Report() {
  const data = useData();
  const year = useCareYear();
  const [days, setDays] = useState<(typeof DAYS)[number]>(30);
  const [place, setPlace] = useState('');
  const from = addDays(localDay(), 1 - days);
  const rows = useMemo(() => missedRows((year.data?.missed ?? []).filter((f) => f.day >= from && (!place || f.locationId === place)), data), [year.data, from, place, data.designs, data.variants]);
  const sizes = missedSizes(rows);
  const most = Math.max(1, ...sizes.map((s) => s.times));
  const columns: ReportColumn<MissedRow>[] = [
    { head: 'Item', value: (r) => r.item }, { head: 'Size', value: (r) => r.size }, { head: 'Times', kind: 'number', value: (r) => r.times, total: true },
    { head: 'Bought later', kind: 'number', value: (r) => r.bought, total: true }, { head: 'Sale lost', kind: 'money', value: (r) => r.lost, total: true }, { head: 'Last asked', kind: 'date', value: (r) => r.last },
  ];
  return (
    <Loaded view={year}>
      {() => (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs value={String(days)} onChange={(d) => setDays(Number(d) as (typeof DAYS)[number])} options={DAYS.map((d) => ({ id: String(d), label: d === 365 ? 'One year' : `${d} days` }))} />
            {data.locations.length > 1 ? (
              <select aria-label="Store" className="rounded-lg bg-white px-2.5 py-1.5 text-sm ring-1 ring-slate-300" value={place} onChange={(e) => setPlace(e.target.value)}>
                <option value="">All stores</option>{data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Times a pair was not here" value={String(rows.reduce((a, r) => a + r.times, 0))} />
            <Stat label="Sale lost, one pair each time" value={formatINR(rows.reduce((a, r) => a + r.lost, 0), true)} tone="bad" />
          </div>
          {sizes.length > 0 ? (
            <Card title="Which sizes were missing">
              <ul className="space-y-1.5">
                {sizes.map((s) => (
                  <li key={s.size} className="num grid grid-cols-[3rem_1fr_2.5rem] items-center gap-2 text-sm">
                    <span className="font-semibold">{s.size}</span><span className="h-3 rounded-full bg-slate-100"><span className="block h-3 rounded-full bg-brand-600" style={{ width: `${(s.times * 100) / most}%` }} /></span><span className="text-right">{s.times}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          <ReportTable title="Sizes asked for and not here" file={`missed-sizes-${localDay()}`} subtitle={`Last ${days} days`} rows={rows} columns={columns} keyOf={(r) => r.key} empty="Nothing was noted in these days." />
          <p className="text-sm text-slate-600">Reorder counts these like sales, so the suggestion to buy goes up by itself.</p>
        </>
      )}
    </Loaded>
  );
}
