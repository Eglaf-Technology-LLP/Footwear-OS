import type { CollectionNote, Debt } from '../../data/collect';
import type { DeskSales, DueOrders, Ways } from '../../data/desk';
import type { PrintSettings } from '../../data/invoice';
import type { Quote } from '../../data/quotes';
import { useSelling, useUnsentExtras } from '../../data/sellingStore';
import type { LiveModule } from './types';

const iso = (at: string) => new Date(at).toISOString();

interface SellingAnswer {
  extras: { bill_id: string; note: string | null; quotation_id: string | null }[];
  quotes: {
    id: string; no: string; at: string; valid_until: string; location_id: string; party_id: string | null; name: string | null; mobile: string | null; note: string | null;
    price_mode: Quote['priceMode']; lines: { variant_id: string; qty: number; rate: number }[]; total: number; by: string; cancelled_at: string | null; bill_no: string | null;
  }[];
  print: {
    firm_id: string; terms: string; footer: string; bank_name: string; account_name: string; account_no: string; ifsc: string; paper: PrintSettings['paper']; logo_at: string | null;
  }[];
}

/** Quotations, bill notes and the look of an invoice. The counter keeps them for work without internet. */
export const selling: LiveModule<SellingAnswer> = {
  name: 'selling', counter: ['quotes'], office: ['quotes', 'day-end'], fn: 'live_selling', always: true,
  fill: (a) => {
    const unsent = useUnsentExtras.getState().items;
    useSelling.setState({
      extras: {
        ...Object.fromEntries(a.extras.map((x) => [x.bill_id, { ...(x.note ? { note: x.note } : {}), ...(x.quotation_id ? { quoteId: x.quotation_id } : {}) }])),
        ...Object.fromEntries(unsent.map((x) => [x.billId, x.extra])),
      },
      quotes: a.quotes.map((q) => ({
        id: q.id, no: q.no, at: iso(q.at), validUntil: q.valid_until, locationId: q.location_id, priceMode: q.price_mode, total: q.total, by: q.by,
        lines: q.lines.map((l) => ({ variantId: l.variant_id, qty: l.qty, rate: l.rate })),
        ...(q.party_id ? { partyId: q.party_id } : {}), ...(q.name ? { name: q.name } : {}), ...(q.mobile ? { mobile: q.mobile } : {}), ...(q.note ? { note: q.note } : {}),
        ...(q.cancelled_at ? { cancelledAt: iso(q.cancelled_at) } : {}), ...(q.bill_no ? { billNo: q.bill_no } : {}),
      })),
      print: Object.fromEntries(a.print.map((p) => [p.firm_id, {
        terms: p.terms, footer: p.footer, bankName: p.bank_name, accountName: p.account_name, accountNo: p.account_no, ifsc: p.ifsc, paper: p.paper,
        ...(p.logo_at ? { logoAt: p.logo_at } : {}),
      }])),
    });
  },
};

interface DeskAnswer {
  day: string; today: DeskSales; yesterday: DeskSales; month: DeskSales; month_before: DeskSales; ways: Ways;
  shifts: { name: string; cash: number; opened_at: string; old: boolean }[];
  udhaar: { owed: number; people: number; overdue: number; late_people: number };
  promised: number;
  vendors: { owed: number; overdue: number; week: number };
  stock: { low: number; minimums: number; old: number };
  wedding: DueOrders; online: { fresh: number; open: number }; wholesale: DueOrders; approvals: number;
}

/** The owner's or a manager's first screen. */
export const desk: LiveModule<DeskAnswer> = {
  name: 'desk', counter: [], office: ['home'], fn: 'owner_desk',
  fill: ({ month_before, shifts, udhaar, ...a }) => {
    useSelling.setState({
      desk: {
        ...a, monthBefore: month_before, shifts: shifts.map((s) => ({ name: s.name, cash: s.cash, openedAt: iso(s.opened_at), old: s.old })),
        udhaar: { owed: udhaar.owed, people: udhaar.people, overdue: udhaar.overdue, latePeople: udhaar.late_people },
      },
    });
  },
};

interface CollectAnswer {
  people: {
    party_id: string; last_paid: { at: string; amount: number } | null;
    open: { id: string; text: string; at: string; due_on: string; amount: number; left: number }[];
    notes: { id: string; at: string; by: string; kind: CollectionNote['kind']; note: string | null; promised_on: string | null; amount: number | null }[];
  }[];
}

/** Who owes what, bill by bill. */
export const collect: LiveModule<CollectAnswer> = {
  name: 'collect', counter: [], office: ['collections'], fn: 'collections',
  fill: (a) => {
    useSelling.setState({
      debts: a.people.map((p): Debt => ({
        partyId: p.party_id, ...(p.last_paid ? { lastPaid: { at: iso(p.last_paid.at), amount: p.last_paid.amount } } : {}),
        open: p.open.map((o) => ({ id: o.id, text: o.text, at: iso(o.at), dueOn: o.due_on, amount: o.amount, left: o.left })),
        notes: p.notes.map((n) => ({
          id: n.id, partyId: p.party_id, at: iso(n.at), by: n.by, kind: n.kind, ...(n.note ? { note: n.note } : {}), ...(n.promised_on ? { promisedOn: n.promised_on } : {}),
          ...(n.amount ? { amount: n.amount } : {}),
        })),
      })),
    });
  },
};
