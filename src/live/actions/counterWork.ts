import { useEffect, useMemo } from 'react';
import {
  checkDelivery, checkVoucher, newDelivery, sellVoucher, stepDelivery, useCounterWork, useUnsentWork, voidVoucher, watchFrom, type CounterEvent, type Delivery, type DeliveryInput, type DeliveryStep,
  type GiftVoucher, type VoucherInput, type Watch, type WatchEvent,
} from '../../data/counterWork';
import { LIVE } from '../../data/mode';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import { useTeam } from '../../data/teamStore';
import { salesByMonth } from '../../data/team';
import { useTransfers } from '../../data/transfersStore';
import { periodError, type Period } from '../../data/period';
import type { Bill } from '../../data/types';
import type { Paise } from '../../domain/money';
import type { LangId } from '../../lang/say';
import { nowIso, uid } from '../../lib/util';
import { theEngine } from '../account';
import { ServerError } from '../api';
import { useLive } from '../engine';
import { useOutbox } from '../outbox';
import type { View } from '../period';
import { useServer } from '../serverAnswer';
import { payOf, post } from './orderWork';
import { askTransfer } from './stock';

/* What a person does about gift vouchers, deliveries, the language of a bill and unusual activity. In the demo the browser does it. */

// ------------------------------------------------------------------------------- gift vouchers

export async function makeVoucher(input: VoucherInput, staffId: string): Promise<GiftVoucher> {
  if (!LIVE) return sellVoucher(input, staffId);
  const v = checkVoucher(input);
  const { id, answer } = await post('gift voucher', v, (api, id) =>
    api.call<string>('sell_gift_voucher', {
      p: { id, location_id: useData.getState().settings.locationId, amount: v.amount, buyer: v.buyer ?? null, mobile: v.mobile ?? null, staff_id: staffId, ...payOf({ how: v.how, ...(v.reference ? { reference: v.reference } : {}) }) },
    }));
  const saved = useCounterWork.getState().vouchers.find((x) => x.id === id);
  if (!saved) throw new Error(`Gift voucher ${answer} is saved. Open it from the list when the internet is back.`);
  return saved;
}

export async function takeVoucherBack(id: string, how: VoucherInput['how'], staffId: string): Promise<void> {
  if (!LIVE) return voidVoucher(id, how, staffId);
  await post(`voucher back ${id}`, { how }, (api) => api.call('void_gift_voucher', { p: { id, ...payOf({ how }) } }));
}

// ------------------------------------------------------------------------------- the queue of this device

const LATER = (e: unknown) => !(e instanceof ServerError) || !e.refused || e.code === 'PGRST202';
let sending = false;
let again = 0;
export async function sendWork(): Promise<void> {
  if (!LIVE || sending || !useLive.getState().online) return;
  sending = true;
  try {
    for (const { error: _e, ...d } of useUnsentWork.getState().deliveries.filter((x) => !x.error)) {
      if (useOutbox.getState().items.some((i) => i.kind === 'bill' && i.bill.id === d.billId && i.sentAt === undefined)) continue;
      try {
        await theEngine().query('save_delivery', {
          p: { id: d.id, bill_id: d.billId, name: d.name ?? null, mobile: d.mobile ?? null, address: d.address, note: d.note ?? null, charge: d.charge, due_on: d.dueOn, staff_id: d.by },
        });
        useUnsentWork.setState((s) => ({ deliveries: s.deliveries.filter((x) => x.id !== d.id) }));
      } catch (e) {
        if (LATER(e)) throw e;
        // Goods wait for this one, so it is never dropped without a word: the page shows why.
        useUnsentWork.setState((s) => ({ deliveries: s.deliveries.map((x) => (x.id === d.id ? { ...x, error: (e as Error).message } : x)) }));
      }
    }
    for (let part = useUnsentWork.getState().events.slice(0, 100); part.length > 0; part = useUnsentWork.getState().events.slice(0, 100)) {
      try {
        await theEngine().query('save_counter_events', {
          p_events: part.map((x) => ({ id: x.id, at: x.at, kind: x.kind, staff_id: x.staffId, pairs: x.pairs, value: x.value, what: x.what, location_id: x.locationId })),
        });
      } catch (e) {
        if (LATER(e)) throw e;
        // Refused for good: only notes for the owner.
      }
      const sent = new Set(part.map((x) => x.id));
      useUnsentWork.setState((s) => ({ events: s.events.filter((x) => !sent.has(x.id)) }));
    }
  } catch (e) {
    // No internet, or the SQL for it is not run yet: later.
    clearTimeout(again);
    if (!(e instanceof ServerError) || e.code !== 'PGRST202') again = Number(setTimeout(() => void sendWork(), 10_000));
  } finally {
    sending = false;
  }
}

/** On the counter and on the page of deliveries. */
export function useSendWork(): void {
  const waiting = useUnsentWork((s) => s.deliveries.filter((d) => !d.error).length + s.events.length);
  const online = useLive((s) => s.online);
  const stamp = useLive((s) => s.snapshot?.stamp);
  const left = useOutbox((s) => s.items.filter((i) => i.kind === 'bill' && i.sentAt === undefined).length);
  useEffect(() => {
    if (LIVE && waiting > 0 && online) void sendWork();
  }, [waiting, online, stamp, left]);
}

// ------------------------------------------------------------------------------- home delivery

/** Kept on the device first; the bill itself is already saved. */
export function bookDelivery(input: DeliveryInput, bill: Bill, staffId: string): Delivery {
  const d = newDelivery(input, bill, staffId);
  if (LIVE) useUnsentWork.setState((s) => ({ deliveries: [...s.deliveries, d] }));
  useCounterWork.setState((s) => ({ deliveries: [d, ...s.deliveries] }));
  if (LIVE) void sendWork();
  return d;
}
/** Refused by the server: put right and sent again, or given up. */
export function fixDelivery(id: string, input: DeliveryInput | null): void {
  const next = input && checkDelivery(input);
  const change = <T extends Delivery & { error?: string }>(list: readonly T[]): T[] =>
    next ? list.map((d) => {
      if (d.id !== id) return d;
      const { name: _n, mobile: _m, note: _t, error: _e, ...rest } = d;
      return { ...rest, ...next } as T;
    }) : list.filter((d) => d.id !== id);
  useUnsentWork.setState((s) => ({ deliveries: change(s.deliveries) }));
  useCounterWork.setState((s) => ({ deliveries: change(s.deliveries) }));
  void sendWork();
}

export async function moveDelivery(id: string, s: DeliveryStep, staffId: string): Promise<void> {
  if (!LIVE) return stepDelivery(id, s, staffId);
  if (useUnsentWork.getState().deliveries.some((d) => d.id === id)) {
    await sendWork();
    if (useUnsentWork.getState().deliveries.some((d) => d.id === id)) throw new Error('This delivery is not on the server yet. Try again when the internet is back.');
  }
  await post(`delivery-${id}`, s, (api) => api.call('move_delivery', { p: { id, step: s.step, carrier: s.step === 'sent' ? s.carrier : null, staff_id: staffId } }));
}

// ------------------------------------------------------------------------------- the language of a customer's bill

/** The bill on the screen does not wait for it. */
export async function keepLanguage(partyId: string, lang: LangId, staffId: string): Promise<void> {
  const before = useCounterWork.getState().languages;
  if ((before[partyId] ?? 'en') === lang) return;
  useCounterWork.setState({ languages: { ...before, [partyId]: lang } });
  if (LIVE) await theEngine().query('set_party_language', { p_party: partyId, p_language: lang, p_staff: staffId }).catch(() => undefined);
}

// ------------------------------------------------------------------------------- unusual activity

export function noteEvent(kind: CounterEvent['kind'], lines: readonly { qty: number; unitPrice: Paise }[], what: string, staffId: string | undefined): void {
  if (!staffId || lines.length === 0) return;
  const e: CounterEvent = { id: uid(), at: nowIso(), kind, staffId, pairs: lines.reduce((a, l) => a + l.qty, 0), value: lines.reduce((a, l) => a + l.qty * l.unitPrice, 0), what: what.slice(0, 120) };
  if (!LIVE) {
    useCounterWork.setState((s) => ({ events: [e, ...s.events].slice(0, 1000) }));
    return;
  }
  useUnsentWork.setState((s) => ({ events: [...s.events, { ...e, locationId: useData.getState().settings.locationId }].slice(-1000) }));
  void sendWork();
}

interface WatchAnswer {
  stamp: string;
  people: {
    staff_id: string; removed: number; removed_value: number; bills: number; list_total: number; off: number; cancelled: number; cancelled_value: number; returns: number; returned_value: number; short: number;
  }[];
  events: { at: string; kind: WatchEvent['kind']; staff_id: string; pairs: number; value: number; what: string | null }[];
}
/** For the owner and managers from their own login. */
export function useWatch(period: Period): View<Watch> {
  const data = useData();
  const events = useCounterWork((s) => s.events);
  const { data: got, ...rest } = useServer<WatchAnswer>('watch', periodError(period) ? null : { p_from: period.from, p_to: period.to });
  const live = useMemo((): Watch | null => got && {
    people: got.people.map((p) => ({
      staffId: p.staff_id, removed: p.removed, removedValue: p.removed_value, bills: p.bills, listTotal: p.list_total, off: p.off, cancelled: p.cancelled, cancelledValue: p.cancelled_value,
      returns: p.returns, returnedValue: p.returned_value, short: p.short,
    })),
    events: got.events.map((e) => ({ at: new Date(e.at).toISOString(), kind: e.kind, staffId: e.staff_id, pairs: e.pairs, value: e.value, what: e.what ?? '' })),
  }, [got]);
  const here = useMemo(() => (LIVE || periodError(period) ? null : watchFrom(data, events, period)), [data, events, period]);
  return { ...rest, data: LIVE ? live : here };
}

// ------------------------------------------------------------------------------- while billing

/** Target of this month and sales against it, bills of this device that the server does not have yet included. */
export function useTarget(staffId: string | undefined): { target: Paise; sales: Paise } | null {
  const bills = useData((s) => s.bills);
  const salesReturns = useData((s) => s.salesReturns);
  const batches = useData((s) => s.batches);
  const server = useCounterWork((s) => s.targets);
  const targets = useTeam((s) => s.targets);
  const runs = useTeam((s) => s.runs);
  const rules = useTeam((s) => s.rules);
  return useMemo(() => {
    if (!staffId) return null;
    const month = localDay().slice(0, 7);
    if (LIVE) {
      const t = server.find((x) => x.staffId === staffId && x.month === month);
      if (!t) return null;
      const unsent = bills.filter((b) => !b.synced && b.status !== 'cancelled').flatMap((b) => b.lines).filter((l) => l.salespersonId === staffId).reduce((a, l) => a + l.gross, 0);
      return { target: t.target, sales: t.sales + unsent };
    }
    const target = targets[`${staffId}|${month}`] ?? 0;
    return target > 0 ? { target, sales: salesByMonth({ bills, salesReturns, batches }, runs, rules).get(`${staffId}|${month}`)?.sales ?? 0 } : null;
  }, [staffId, bills, salesReturns, batches, server, targets, runs, rules]);
}

/** Asks another place for one pair of this size. Whoever is there sends it under Transfers. */
export async function bringPair(variantId: string, from: string, staffId: string): Promise<void> {
  const input = { from, to: useData.getState().settings.locationId, note: 'A customer waits for it', lines: [{ variantId, qty: 1 }] };
  if (!LIVE) return void useTransfers.getState().request(input, staffId);
  await theEngine().want('transfers');
  await askTransfer(input, staffId);
}
