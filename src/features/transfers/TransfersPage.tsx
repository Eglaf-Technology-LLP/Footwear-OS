import { useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { attempt, Card, Page, Table, Tabs, useChange, useMe, type ModuleProps } from '../../components/kit';
import { DesignSearch, GroupTitle, SizeInputs } from '../../components/SizeGrid';
import { Button, Stat } from '../../components/ui';
import { designColours, sumByVariant, type DesignColour } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import { inTransitByBatch, inTransitValue, pairsOf, STATUS_LABEL, transferStatus, useTransfers, onTheWay, type Transfer } from '../../data/transfersStore';
import { formatINR } from '../../domain/money';
import { formatDateTime } from '../../lib/util';
import { askTransfer } from '../../live/actions/stock';
import { PlacePicker } from '../../live/PlacePicker';
import { Field, inputClass } from '../stockin/Field';
import { TransferDetail } from './TransferDetail';

type Tab = 'open' | 'new' | 'find' | 'old';
interface Draft {
  from: string;
  to: string;
  note: string;
  groups: string[];
  qty: Record<string, number>;
}

export function TransfersPage({ notify }: ModuleProps) {
  const me = useMe();
  const locations = useData((s) => s.locations);
  const here = useData((s) => s.settings.locationId);
  const batches = useData((s) => s.batches);
  const transfers = useTransfers((s) => s.transfers);
  const [tab, setTab] = useState<Tab>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ from: locations.find((l) => l.id !== here)?.id ?? '', to: here, note: '', groups: [], qty: {} });
  const name = (id: string) => locations.find((l) => l.id === id)?.name ?? '?';

  const { busy, run } = useChange(notify);
  const saveLive = () =>
    void run(async () => {
      const t = await askTransfer({ from: draft.from, to: draft.to, note: draft.note, lines: Object.entries(draft.qty).map(([variantId, qty]) => ({ variantId, qty })) }, me.id);
      setDraft({ ...draft, note: '', groups: [], qty: {} });
      setTab('open');
      setOpenId(t.id);
      return `${t.no} saved. ${name(t.from)} must send it now.`;
    });

  const current = transfers.find((t) => t.id === openId);
  if (current) return <TransferDetail transfer={current} notify={notify} onBack={() => setOpenId(null)} />;

  const isOpen = (t: Transfer) => !['done', 'cancelled'].includes(transferStatus(t));
  const open = transfers.filter(isOpen);
  const way = (status: string) => open.filter((t) => transferStatus(t) === status).reduce((a, t) => a + [...onTheWay(t).values()].reduce((x, n) => x + n, 0), 0);
  const next = (t: Transfer) => {
    const s = transferStatus(t);
    if (s === 'requested') return t.from === here ? 'Pack and send from here' : `Waiting for ${name(t.from)}`;
    if (s === 'in_transit') return t.to === here ? 'Count and receive here' : `${name(t.to)} must receive`;
    return 'Owner or manager must settle';
  };

  return (
    <Page icon={ArrowLeftRight} title="Transfers" hint={`This device works for ${name(here)}. Pairs on the way are in no store until they are received.`} actions={<PlacePicker />}>
      <Tabs
        value={tab}
        onChange={setTab}
        options={[{ id: 'open', label: `Open (${open.length})` }, { id: 'new', label: 'New transfer' }, { id: 'find', label: 'Find a size' }, { id: 'old', label: 'Finished' }]}
      />
      {tab === 'open' || tab === 'old' ? (
        <>
          {tab === 'open' ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Asked, not sent" value={String(open.filter((t) => transferStatus(t) === 'requested').length)} />
              <Stat label="Pairs on the way" value={String(way('in_transit'))} />
              <Stat label="Pairs short" value={String(way('short'))} {...(way('short') ? { tone: 'bad' as const } : {})} />
              {me.role === 'owner' ? <Stat label="Cost of pairs not received" value={formatINR(inTransitValue(transfers, batches), true)} /> : null}
            </div>
          ) : null}
          <Table
            rows={tab === 'open' ? open : transfers.filter((t) => !isOpen(t))}
            keyOf={(t) => t.id}
            empty={tab === 'open' ? 'Nothing is being moved. Start with New transfer.' : 'Nothing finished yet.'}
            columns={[
              { head: 'No.', cell: (t) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setOpenId(t.id)}>{t.no}</button> },
              { head: 'From → to', cell: (t) => <span className="block min-w-40">{name(t.from)} → {name(t.to)}</span> },
              { head: 'Pairs', right: true, cell: (t) => (t.dispatch ? pairsOf(t.dispatch.lots) : pairsOf(t.lines)) },
              { head: 'Status', cell: (t) => <span className={transferStatus(t) === 'short' ? 'font-semibold text-rose-700' : ''}>{STATUS_LABEL[transferStatus(t)]}</span> },
              ...(tab === 'open' ? [{ head: 'Next step', cell: (t: Transfer) => <span className="block min-w-36">{next(t)}</span> }] : []),
              { head: 'Asked on', cell: (t) => <span className="whitespace-nowrap text-slate-500">{formatDateTime(t.requestedAt)}</span> },
              { head: '', cell: (t) => <Button aria-label={`Open ${t.no}`} onClick={() => setOpenId(t.id)}>Open</Button> },
            ]}
          />
        </>
      ) : null}
      {tab === 'new' ? (
        <NewTransfer
          draft={draft}
          setDraft={setDraft}
          notify={notify}
          busy={busy}
          onSave={() =>
            LIVE ? saveLive() : attempt(notify, () => {
              const t = useTransfers.getState().request(
                { from: draft.from, to: draft.to, note: draft.note, lines: Object.entries(draft.qty).map(([variantId, qty]) => ({ variantId, qty })) },
                me.id,
              );
              setDraft({ ...draft, note: '', groups: [], qty: {} });
              setTab('open');
              setOpenId(t.id);
              return `${t.no} saved. ${name(t.from)} must send it now.`;
            })
          }
        />
      ) : null}
      {tab === 'find' ? (
        <FindSize
          notify={notify}
          onAsk={(from, g) => {
            setDraft({ from, to: from === here ? (locations.find((l) => l.id !== here)?.id ?? '') : here, note: '', groups: [g.key], qty: {} });
            setTab('new');
          }}
        />
      ) : null}
    </Page>
  );
}

function NewTransfer({ draft, setDraft, notify, busy, onSave }: { busy: boolean; draft: Draft; setDraft: (d: Draft) => void; notify: ModuleProps['notify']; onSave: () => void }) {
  const { locations, designs, variants, batches, movements } = useData();
  const groups = useMemo(() => designColours(designs, variants), [designs, variants]);
  const there = useMemo(() => sumByVariant(batches, stockByBatch(movements, draft.from)), [batches, movements, draft.from]);
  const place = (label: string, key: 'from' | 'to') => (
    <Field label={label}>
      <select aria-label={label} className={inputClass} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}>
        {locations.map((l) => (
          <option key={l.id} value={l.id}>{l.name}</option>
        ))}
      </select>
    </Field>
  );
  const pairs = Object.values(draft.qty).reduce((a, n) => a + n, 0);
  if (locations.length < 2) return <p className="p-6 text-center text-sm text-slate-500">There is only one place. The owner can add a store or godown in Settings.</p>;
  return (
    <>
      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          {place('From', 'from')}
          {place('To', 'to')}
          <Field label="Note (optional)">
            <input className={inputClass} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </Field>
        </div>
      </Card>
      <DesignSearch
        notify={notify}
        onPick={(g, v) => setDraft({
          ...draft,
          groups: draft.groups.includes(g.key) ? draft.groups : [...draft.groups, g.key],
          qty: v ? { ...draft.qty, [v.id]: (draft.qty[v.id] ?? 0) + 1 } : draft.qty,
        })}
      />
      {draft.groups.flatMap((key) => groups.filter((g) => g.key === key)).map((g) => (
        <section key={g.key} aria-label={g.design.name} className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <GroupTitle group={g} />
          <SizeInputs
            variants={g.variants}
            label="Pairs needed"
            value={(id) => draft.qty[id] ?? 0}
            onChange={(id, n) => setDraft({ ...draft, qty: { ...draft.qty, [id]: n } })}
            hint={(id) => ({ text: `${there.get(id) ?? 0} there`, warn: (draft.qty[id] ?? 0) > (there.get(id) ?? 0) })}
          />
        </section>
      ))}
      <div className="flex items-center justify-end gap-3">
        <span className="num text-sm font-semibold">{pairs} pairs</span>
        <Button tone="primary" disabled={pairs === 0 || busy} onClick={onSave}>{busy ? 'Saving…' : 'Save transfer'}</Button>
      </div>
    </>
  );
}

function FindSize({ notify, onAsk }: { notify: ModuleProps['notify']; onAsk: (from: string, group: DesignColour) => void }) {
  const { locations, batches, movements } = useData();
  const transfers = useTransfers((s) => s.transfers);
  const [group, setGroup] = useState<DesignColour | null>(null);
  const rows = useMemo(
    () => [
      ...locations.map((l) => ({ id: l.id, name: l.name, stock: sumByVariant(batches, stockByBatch(movements, l.id)) })),
      { id: '', name: 'On the way', stock: sumByVariant(batches, inTransitByBatch(transfers)) },
    ],
    [locations, batches, movements, transfers],
  );
  return (
    <>
      <DesignSearch notify={notify} label="Find a size" onPick={setGroup} />
      {group ? (
        <>
          <GroupTitle group={group} />
          <Table
            rows={rows}
            keyOf={(r) => r.id || 'way'}
            empty=""
            columns={[
              { head: 'Place', cell: (r) => <span className="block min-w-28 font-medium">{r.name}</span> },
              ...group.variants.map((v) => ({
                head: v.size, right: true,
                cell: (r: (typeof rows)[number]) => <span className={r.stock.get(v.id) ? 'font-semibold' : 'text-slate-300'}>{r.stock.get(v.id) ?? 0}</span>,
              })),
              {
                head: '',
                cell: (r) => (r.id && group.variants.some((v) => (r.stock.get(v.id) ?? 0) > 0) ? <Button className="whitespace-nowrap" onClick={() => onAsk(r.id, group)}>Move from here</Button> : null),
              },
            ]}
          />
        </>
      ) : (
        <p className="p-6 text-center text-sm text-slate-500">Choose a design to see which store or godown has each size.</p>
      )}
    </>
  );
}
