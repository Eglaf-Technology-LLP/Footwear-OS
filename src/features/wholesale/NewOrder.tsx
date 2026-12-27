import { useMemo } from 'react';
import { Trash2 } from 'lucide-react';
import { attempt, Card, PartySelect, useChange, useMe, type Notify } from '../../components/kit';
import { DesignSearch, GroupTitle, SizeInputs } from '../../components/SizeGrid';
import { Button } from '../../components/ui';
import { designColours, sumByVariant, type DesignColour } from '../../data/lots';
import { parseRupees } from '../../data/purchase';
import { LIVE } from '../../data/mode';
import { isMadeToOrder, stockByBatch } from '../../data/selectors';
import { useData } from '../../data/store';
import { parseBps, parseSet } from '../../data/wholesale';
import { EMPTY_ORDER, useWholesale, type DraftGroup } from '../../data/wholesaleStore';
import { formatINR } from '../../domain/money';
import * as live from '../../live/actions/wholesale';
import { Field, inputClass, RupeeInput } from '../stockin/Field';
import { useOwed } from './useOwed';

export function NewOrder({ notify, onSaved }: { notify: Notify; onSaved: (orderId: string) => void }) {
  const me = useMe();
  const { designs, variants, batches, movements, parties } = useData();
  const { lists, draft, setDraft, lastBps, lastSet, rememberSet, createOrder } = useWholesale();
  // A pair made for one family is not sold to a retailer.
  const groups = useMemo(() => designColours(designs, variants.filter((v) => !isMadeToOrder(v))), [designs, variants]);
  const stock = useMemo(() => sumByVariant(batches, stockByBatch(movements)), [batches, movements]);
  const party = parties.find((p) => p.id === draft.partyId);
  const { owed, oldestDays } = useOwed(draft.partyId);
  const late = oldestDays > (party?.creditDays ?? 0) && owed > 0;
  const list = party?.priceList && party.priceList !== 'retail' ? party.priceList : undefined;
  const listRate = (g: DesignColour) => (list ? lists[g.design.id]?.[list]?.rate : undefined);
  const rateText = (g: DesignColour, row: DraftGroup) => row.rate ?? (listRate(g) ? String(listRate(g)! / 100) : '');
  const bpsText = (brokerId: string) => (lastBps[brokerId] ? String(lastBps[brokerId] / 100) : '');

  const rows = draft.groups.flatMap((row) => groups.filter((g) => g.key === row.key).map((g) => ({ g, row })));
  const change = (key: string, patch: Partial<DraftGroup>) => setDraft({ groups: draft.groups.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  const pairsIn = (row: DraftGroup) => Object.values(row.qty).reduce((a, n) => a + n, 0);
  const pairs = rows.reduce((a, r) => a + pairsIn(r.row), 0);
  const value = rows.reduce((a, r) => a + pairsIn(r.row) * (parseRupees(rateText(r.g, r.row)) ?? 0), 0);

  const { busy, run } = useChange(notify);
  const read = () => {
    const bps = parseBps(draft.bps);
    if (bps === null) throw new Error('Enter the commission percent, like 2 or 2.5');
    return {
      partyId: draft.partyId, dueOn: draft.dueOn, note: draft.note, brokerId: draft.brokerId, brokerBps: bps,
      lines: rows.flatMap(({ g, row }) => {
        const rate = parseRupees(rateText(g, row));
        if (pairsIn(row) > 0 && !rate) throw new Error(`${g.design.name}: enter the rate per pair`);
        return Object.entries(row.qty).map(([variantId, qty]) => ({ variantId, qty, rate: rate ?? 0 }));
      }),
    };
  };
  const save = () => {
    const done = (order: { id: string; no: string }) => {
      setDraft(EMPTY_ORDER);
      onSaved(order.id);
      return `Order ${order.no} saved`;
    };
    if (LIVE) return void run(async () => done(await live.createOrder(read())));
    attempt(notify, () => done(createOrder(read(), me.id)));
  };

  return (
    <>
      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Retailer" hint={party ? `${list ? `Price list ${list}` : 'No price list'} · owes ${formatINR(owed, true)}, limit ${formatINR(party.creditLimit ?? 0, true)}` : 'Add new retailers in Parties and udhaar'}>
            <PartySelect
              label="Retailer"
              kinds={['retailer']}
              value={draft.partyId}
              onChange={(partyId) => {
                const brokerId = parties.find((p) => p.id === partyId)?.brokerId ?? '';
                setDraft({ partyId, brokerId, bps: bpsText(brokerId) });
              }}
            />
          </Field>
          <Field label="Send by (optional)">
            <input type="date" className={inputClass} value={draft.dueOn} onChange={(e) => setDraft({ dueOn: e.target.value })} />
          </Field>
          <Field label="Note (optional)">
            <input className={inputClass} value={draft.note} onChange={(e) => setDraft({ note: e.target.value })} />
          </Field>
          <Field label="Broker (optional)">
            <PartySelect label="Broker" kinds={['broker']} value={draft.brokerId} onChange={(brokerId) => setDraft({ brokerId, bps: bpsText(brokerId) })} />
          </Field>
          {draft.brokerId ? (
            <Field label="Commission %" hint="On goods value without GST, for each invoice">
              <input className={inputClass} inputMode="decimal" value={draft.bps} onChange={(e) => setDraft({ bps: e.target.value })} />
            </Field>
          ) : null}
        </div>
        {late ? <p className="mt-2 text-sm font-medium text-rose-700">Payment is late: the oldest unpaid invoice is {oldestDays} days old, {party?.creditDays ?? 0} days were agreed.</p> : null}
      </Card>
      <DesignSearch
        notify={notify}
        onPick={(g) => {
          if (draft.groups.some((r) => r.key === g.key)) return;
          setDraft({ groups: [...draft.groups, { key: g.key, set: lastSet[g.key] ?? g.variants.map((v) => v.size).join(','), sets: '', qty: {} }] });
        }}
      />
      {rows.map(({ g, row }) => (
        <section key={g.key} aria-label={g.design.name} className="space-y-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <div className="flex items-center justify-between gap-2">
            <GroupTitle group={g} />
            <Button tone="ghost" aria-label={`Remove ${g.design.name}`} onClick={() => setDraft({ groups: draft.groups.filter((r) => r.key !== g.key) })}><Trash2 size={16} /></Button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Rate per pair, no GST" hint={listRate(g) ? `List ${list}: ${formatINR(listRate(g)!)}` : 'Not on the price list'}>
              <RupeeInput value={rateText(g, row)} onChange={(e) => change(g.key, { rate: e.target.value })} />
            </Field>
            <Field label="One set has sizes">
              <input className={inputClass} value={row.set} onChange={(e) => change(g.key, { set: e.target.value })} />
            </Field>
            <Field label="Sets">
              <input className={inputClass} inputMode="numeric" value={row.sets} onChange={(e) => change(g.key, { sets: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
            </Field>
            <div className="flex items-start pt-5">
              <Button
                disabled={!row.sets}
                onClick={() =>
                  attempt(notify, () => {
                    const set = parseSet(row.set, g.variants.map((v) => v.size));
                    change(g.key, { qty: Object.fromEntries(g.variants.map((v) => [v.id, (set[v.size] ?? 0) * Number(row.sets)])) });
                    rememberSet(g.key, row.set);
                  })
                }
              >
                Fill sets
              </Button>
            </div>
          </div>
          <SizeInputs
            variants={g.variants}
            label="Pairs ordered"
            value={(id) => row.qty[id] ?? 0}
            onChange={(id, n) => change(g.key, { qty: { ...row.qty, [id]: n } })}
            hint={(id) => ({ text: `have ${stock.get(id) ?? 0}`, warn: (row.qty[id] ?? 0) > (stock.get(id) ?? 0) })}
          />
        </section>
      ))}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="num text-sm font-semibold">{pairs} pairs · {formatINR(value)} + GST</span>
        <Button tone="primary" disabled={pairs === 0 || busy} onClick={save}>Save order</Button>
      </div>
    </>
  );
}
