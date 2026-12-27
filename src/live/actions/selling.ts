import { useEffect, useMemo, useState } from 'react';
import type { CollectionNote, PeriodStatement } from '../../data/collect';
import { debtsOf, statementOf } from '../../data/collect';
import type { DayEnd, DayShift, DrawerMove } from '../../data/dayEnd';
import { dayEndFrom } from '../../data/dayEnd';
import { allVouchers } from '../../data/books';
import { checkPrint, type PrintSettings } from '../../data/invoice';
import { LIVE } from '../../data/mode';
import { localDay } from '../../data/purchase';
import { checkQuote, type Quote, type QuoteInput } from '../../data/quotes';
import {
  addNote, cancelQuote, checkNote, printOf, savePrint, saveQuote, setExtra, useLogos, useSelling, useUnsentExtras, type BillExtra,
} from '../../data/sellingStore';
import { useData } from '../../data/store';
import type { Bill } from '../../data/types';
import type { StatementRow } from '../../domain/ageing';
import { theEngine } from '../account';
import { ServerError } from '../api';
import { isCounter, useLive } from '../engine';
import { useOutbox } from '../outbox';
import { bounds } from '../papers';
import { post } from './orderWork';

/* What a person does on the pages for quotations, collection, day end and invoices. In the demo the browser does it. */

// ------------------------------------------------------------------------------- quotations

export async function makeQuote(input: QuoteInput, staffId: string): Promise<Quote> {
  if (!LIVE) return saveQuote(input, staffId);
  const { variants, settings } = useData.getState();
  const q = checkQuote(input, variants, settings.priceMode, localDay());
  const { id, answer } = await post('quotation', q, (api, id) =>
    api.call<string>('save_quotation', {
      p: {
        id, location_id: settings.locationId, party_id: q.partyId ?? null, name: q.name ?? null, mobile: q.mobile ?? null, valid_until: q.validUntil, note: q.note ?? null, staff_id: staffId,
        lines: q.lines.map((l) => ({ variant_id: l.variantId, qty: l.qty, rate: l.rate })),
      },
    }));
  const saved = useSelling.getState().quotes.find((x) => x.id === id);
  if (!saved) throw new Error(`Quotation ${answer} is saved. Open it from the list when the internet is back.`);
  return saved;
}

export async function dropQuote(id: string, staffId: string): Promise<void> {
  if (!LIVE) return cancelQuote(id, staffId);
  await post(`cancel quotation ${id}`, {}, (api) => api.call('cancel_quotation', { p_quotation: id, p_staff: staffId }));
}

// ------------------------------------------------------------------------------- the note of a bill

/** Kept on the device first. The bill itself never waits for it. */
export function noteBill(billId: string, extra: BillExtra, staffId: string): void {
  setExtra(billId, extra);
  if (!LIVE) return;
  useUnsentExtras.setState((s) => ({ items: [...s.items.filter((x) => x.billId !== billId), { billId, staffId, extra }] }));
  void sendExtras();
}

let sending = false;
/** Sends the notes whose bills the server has. What it refuses for good is dropped; the bill is not touched. */
export async function sendExtras(): Promise<void> {
  if (!LIVE || sending || !useLive.getState().online) return;
  sending = true;
  try {
    for (const x of useUnsentExtras.getState().items) {
      if (useOutbox.getState().items.some((i) => i.kind === 'bill' && i.bill.id === x.billId && i.sentAt === undefined)) continue;
      try {
        await theEngine().query('save_bill_extra', { p: { bill_id: x.billId, note: x.extra.note ?? null, quotation_id: x.extra.quoteId ?? null, staff_id: x.staffId } });
      } catch (e) {
        // No internet, or the SQL for it is not run yet: later.
        if (!(e instanceof ServerError) || !e.refused || e.code === 'PGRST202') return;
      }
      useUnsentExtras.setState((s) => ({ items: s.items.filter((i) => i !== x) }));
    }
  } finally {
    sending = false;
  }
}

/** On the screens of a counter: sends waiting notes when the bills are through. */
export function useSendExtras(): void {
  const waiting = useUnsentExtras((s) => s.items.length);
  const online = useLive((s) => s.online);
  const stamp = useLive((s) => s.snapshot?.stamp);
  const left = useOutbox((s) => s.items.filter((i) => i.kind === 'bill' && i.sentAt === undefined).length);
  useEffect(() => {
    if (LIVE && waiting > 0 && online) void sendExtras();
  }, [waiting, online, stamp, left]);
}

// ------------------------------------------------------------------------------- collection

export async function saveNote(n: Omit<CollectionNote, 'id' | 'at'>): Promise<void> {
  if (!LIVE) return addNote(n);
  checkNote(n);
  await post('collection note', n, (api, id) =>
    api.call('save_collection_note', { p: { id, party_id: n.partyId, kind: n.kind, note: n.note ?? null, promised_on: n.promisedOn ?? null, amount: n.amount ?? null } }));
}

export async function partyStatement(partyId: string, from: string, to: string): Promise<PeriodStatement> {
  if (!LIVE) return statementOf(allVouchers(useData.getState()), partyId, from, to);
  const a = await theEngine().query<{ opening: number; advance: number; rows: { id: string; at: string; net: number; text: string }[] }>(
    'statement_between', { p_party: partyId, ...bounds({ from, to }) });
  let balance = a.opening;
  const rows = a.rows.map((r): StatementRow => {
    balance += r.net;
    return { id: r.id, at: new Date(r.at).toISOString(), text: r.text, debit: Math.max(0, r.net), credit: Math.max(0, -r.net), balance };
  });
  return { opening: a.opening, closing: balance, advance: a.advance, rows };
}

// ------------------------------------------------------------------------------- day end

interface DayAnswer {
  sales: DayEnd['sales']; ways: DayEnd['ways']; bills: { total: number; round_off: number; cancelled: number }; returns: DayEnd['returns']; collected: DayEnd['collected'];
  cash: (Omit<DrawerMove, 'account'> & { account: DrawerMove['account'] | null })[];
  shifts: {
    id: string; counter: string; opened_at: string; opened_by: string; closed_at: string | null; closed_by: string | null; opening: number; sales: number; returns: number;
    cash_in: number; cash_out: number; expected: number; counted: number | null; difference: number | null;
  }[];
}

export async function loadDayEnd(day: string, locationId: string): Promise<DayEnd> {
  if (!LIVE) return dayEndFrom(useData.getState(), day, locationId);
  const a = await theEngine().query<DayAnswer>('day_end', { p_day: day, p_location: locationId || null });
  return {
    sales: a.sales, ways: a.ways, bills: { total: a.bills.total, roundOff: a.bills.round_off, cancelled: a.bills.cancelled }, returns: a.returns, collected: a.collected,
    cash: a.cash.map(({ account, ...m }) => ({ ...m, at: new Date(m.at).toISOString(), ...(account ? { account } : {}) })),
    shifts: a.shifts.map((s): DayShift => ({
      id: s.id, counter: s.counter, openedAt: new Date(s.opened_at).toISOString(), openedBy: s.opened_by, opening: s.opening, sales: s.sales, returns: s.returns, cashIn: s.cash_in, cashOut: s.cash_out,
      expected: s.expected, ...(s.closed_at ? { closedAt: new Date(s.closed_at).toISOString() } : {}), ...(s.closed_by ? { closedBy: s.closed_by } : {}),
      ...(s.counted !== null ? { counted: s.counted } : {}), ...(s.difference !== null ? { difference: s.difference } : {}),
    })),
  };
}

// ------------------------------------------------------------------------------- invoices

/** The registration a place belongs to. The demo has one, called ''. */
export function firmOf(locationId: string | undefined): string {
  const { snapshot } = useLive.getState();
  const id = locationId ?? useData.getState().settings.locationId;
  return snapshot?.locations.find((l) => l.id === id)?.firm_id ?? snapshot?.firms[0]?.id ?? '';
}

export function usePrint(locationId: string | undefined): PrintSettings {
  const print = useSelling((s) => s.print);
  const logos = useLogos((s) => s.logos);
  const firm = firmOf(locationId);
  const at = print[firm]?.logoAt;
  const mine = logos[firm]?.at;
  useEffect(() => {
    if (!LIVE || !at || at === mine) return;
    theEngine().query<string | null>('shop_logo', { p_firm: firm }).then(
      (data) => data && useLogos.setState((s) => ({ logos: { ...s.logos, [firm]: { at, data } } })),
      () => undefined, // without internet the invoice has no logo
    );
  }, [firm, at, mine]);
  return useMemo(() => printOf(print, logos, firm), [print, logos, firm]);
}

/** Name on the GST certificate, when it is another than the name of the shop. */
export function legalName(locationId: string | undefined): string {
  const firm = firmOf(locationId);
  return useLive.getState().snapshot?.firms.find((f) => f.id === firm)?.legal_name ?? '';
}

/** Left to pay on this bill now. null: not known without the server, so nothing is asked for on the paper. */
export function useBillOpen(bill: Bill): number | null | undefined {
  const credit = bill.status === 'cancelled' ? 0 : bill.payments.filter((p) => p.mode === 'credit').reduce((a, p) => a + p.amount, 0);
  const [open, setOpen] = useState<number | null | undefined>(credit === 0 || !bill.synced ? credit : undefined);
  useEffect(() => {
    if (credit === 0 || (LIVE && !bill.synced)) return;
    if (!LIVE) {
      const d = useData.getState();
      const mine = debtsOf(allVouchers(d), d.parties.filter((p) => p.id === bill.customerId), [])[0];
      return setOpen(mine?.open.find((o) => o.id === `v-${bill.id}`)?.left ?? 0);
    }
    let gone = false;
    theEngine().query<number>('bill_open', { p_bill: bill.id }).then((n) => !gone && setOpen(n), () => !gone && setOpen(null));
    return () => void (gone = true);
  }, [bill, credit]);
  return open;
}

/** logo: undefined keeps the old one, null removes it. */
export async function savePrintSettings(input: PrintSettings, logo: string | null | undefined, staffId: string): Promise<void> {
  const { logo: old, ...rest } = checkPrint({ ...input, ...(logo ? { logo } : {}) });
  if (!LIVE) return savePrint({ ...rest, ...(logo ?? (logo === undefined && old) ? { logo: logo ?? old! } : {}) }, staffId);
  await post('invoice look', { ...rest, logo: logo ?? null }, (api) =>
    api.call('save_print_settings', {
      p: {
        firm_id: firmOf(undefined), terms: rest.terms, footer: rest.footer, bank_name: rest.bankName, account_name: rest.accountName, account_no: rest.accountNo, ifsc: rest.ifsc, paper: rest.paper,
        ...(logo === undefined ? {} : { logo }),
      },
    }));
}

// ------------------------------------------------------------------------------- while billing

export interface Bought { at: string; variantId: string; qty: number; price: number }
/** The last pairs of one buyer. Without internet, or on an older database, only what this device knows. */
export async function lastBought(customerId: string): Promise<Bought[]> {
  const here = () =>
    useData.getState().bills.filter((b) => b.customerId === customerId && b.status !== 'cancelled').slice(0, 3)
      .flatMap((b) => b.lines.map((l) => ({ at: b.billedAt, variantId: l.variantId, qty: l.qty, price: l.unitPrice })));
  if (!LIVE) return here();
  try {
    const a = await theEngine().query<{ at: string; variant_id: string; qty: number; price: number }[]>('last_bought', { p_customer: customerId });
    return a.map((x) => ({ at: new Date(x.at).toISOString(), variantId: x.variant_id, qty: x.qty, price: x.price }));
  } catch {
    return here();
  }
}

/** The owner's or a manager's own login; a counter never asks for these figures. */
export const inOffice = (): boolean => !LIVE || !isCounter(useLive.getState());
