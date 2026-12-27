import { nowIso, uid } from '../lib/util';
import { financialYear } from '../domain/billNumber';
import type { CollectionNote, Debt } from './collect';
import type { Desk } from './desk';
import { checkPrint, NO_PRINT, type PrintSettings } from './invoice';
import { createModuleStore } from './moduleStore';
import { localDay } from './purchase';
import { checkQuote, priceQuote, quoteStatus, type Quote, type QuoteInput } from './quotes';
import { MAIN_LOCATION } from './selectors';
import { useData } from './store';

/** Of a bill, but not on it: post_bill() does not know these two. */
export interface BillExtra {
  note?: string;
  quoteId?: string;
}

interface SellingState {
  quotes: Quote[];
  extras: Record<string, BillExtra>;
  notes: CollectionNote[];
  /** By GST registration; the demo has one, called ''. */
  print: Record<string, PrintSettings & { logoAt?: string }>;
  /** Live only, from the server. The demo works these out from its own papers. */
  debts: Debt[] | null;
  desk: Desk | null;
}

export const useSelling = createModuleStore<SellingState>('selling', () => ({ quotes: [], extras: {}, notes: [], print: {}, debts: null, desk: null }));

/** Notes of bills made on this device that the server does not have yet, oldest first. */
export const useUnsentExtras = createModuleStore<{ items: { billId: string; staffId: string; extra: BillExtra }[] }>('bill-extras', () => ({ items: [] }), true);

/** The logo of each registration, kept on this device because it is large. */
export const useLogos = createModuleStore<{ logos: Record<string, { at: string; data: string }> }>('logos', () => ({ logos: {} }), true);

const roleOf = (staffId: string) => {
  const s = useData.getState().staff.find((x) => x.id === staffId && !x.inactive);
  if (!s) throw new Error('Enter your PIN first');
  return s.role;
};
function senior(staffId: string, what: string): void {
  if (!['owner', 'manager'].includes(roleOf(staffId))) throw new Error(`Only the owner or a manager can ${what}`);
}

export function saveQuote(input: QuoteInput, staffId: string): Quote {
  roleOf(staffId);
  const d = useData.getState();
  const at = nowIso();
  const q = checkQuote(input, d.variants, d.settings.priceMode, localDay());
  const fy = financialYear(new Date(at));
  const { quotes } = useSelling.getState();
  const n = Math.max(0, ...quotes.filter((x) => x.no.split('/')[1] === fy).map((x) => Number(x.no.split('/')[2]))) + 1;
  const quote: Quote = {
    ...q, id: uid(), no: `QTN/${fy}/${String(n).padStart(7, '0')}`, at, locationId: d.settings.locationId || MAIN_LOCATION, priceMode: d.settings.priceMode,
    total: priceQuote(q.lines, d.settings.priceMode, d, d.settings).total, by: staffId,
  };
  useSelling.setState({ quotes: [quote, ...quotes] });
  return quote;
}

export function cancelQuote(id: string, staffId: string): void {
  roleOf(staffId);
  const q = useSelling.getState().quotes.find((x) => x.id === id);
  if (!q || quoteStatus(q, localDay()) === 'billed') throw new Error('This quotation is already billed');
  useSelling.setState((s) => ({ quotes: s.quotes.map((x) => (x.id === id ? { ...x, cancelledAt: nowIso() } : x)) }));
}

export function setExtra(billId: string, extra: BillExtra): void {
  useSelling.setState((s) => ({ extras: { ...s.extras, [billId]: { ...s.extras[billId], ...extra } } }));
}

/** With the bill number of the ones that became a bill. A cancelled bill opens its quotation again. */
export function quotesWithBills(quotes: readonly Quote[], extras: Record<string, BillExtra>, bills: readonly { id: string; billNo: string; status: string }[]): Quote[] {
  const billed = new Map<string, string>();
  for (const b of bills) {
    const quoteId = b.status === 'cancelled' ? undefined : extras[b.id]?.quoteId;
    if (quoteId) billed.set(quoteId, b.billNo);
  }
  return quotes.map((q) => (q.billNo || !billed.has(q.id) ? q : { ...q, billNo: billed.get(q.id)! }));
}

export function addNote(n: Omit<CollectionNote, 'id' | 'at'>): void {
  senior(n.by, 'collect udhaar');
  checkNote(n);
  useSelling.setState((s) => ({ notes: [{ ...n, id: uid(), at: nowIso() }, ...s.notes] }));
}

export function checkNote(n: Omit<CollectionNote, 'id' | 'at' | 'by'>): void {
  if (n.kind === 'note' && !n.note?.trim()) throw new Error('Write the note');
  if (n.kind === 'promise' && (!n.promisedOn || n.promisedOn < localDay())) throw new Error('Choose the promised day, today or later');
}

export function savePrint(p: PrintSettings, staffId: string): void {
  if (roleOf(staffId) !== 'owner') throw new Error('Only the owner can change the invoice');
  useSelling.setState({ print: { '': checkPrint(p) } });
}

export const printOf = (print: SellingState['print'], logos: Record<string, { data: string }>, firmId: string): PrintSettings => {
  const own = print[firmId];
  const logo = own?.logo ?? (own?.logoAt ? logos[firmId]?.data : undefined);
  return { ...NO_PRINT, ...own, ...(logo ? { logo } : {}) };
};

/** A customer deleted on request also leaves these papers. */
export function eraseFromSelling(customerId: string, mobile: string | undefined): void {
  const bills = new Set(useData.getState().bills.filter((b) => b.customerId === customerId || (!b.customerId && mobile && b.customerMobile === mobile)).map((b) => b.id));
  useSelling.setState((s) => ({
    quotes: s.quotes.map((q) => {
      if (q.partyId !== customerId && !(mobile && !q.partyId && q.mobile === mobile)) return q;
      const { name: _n, mobile: _m, note: _t, ...rest } = q;
      return rest;
    }),
    notes: s.notes.filter((n) => n.partyId !== customerId),
    extras: Object.fromEntries(Object.entries(s.extras).map(([id, x]) => [id, bills.has(id) && x.note ? { ...(x.quoteId ? { quoteId: x.quoteId } : {}) } : x])),
  }));
}
