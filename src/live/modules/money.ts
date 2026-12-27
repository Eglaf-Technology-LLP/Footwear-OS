import { create } from 'zustand';
import { useAccounts } from '../../data/accountsStore';
import { useBackup } from '../../data/backupStore';
import { pinIn, type Place } from '../../data/einvoice';
import { useGst } from '../../data/gstStore';
import type { DebitNote, VendorTerms } from '../../data/payables';
import { usePayables } from '../../data/payablesStore';
import type { CashMovement } from '../../data/types';
import { toVoucher, type EntryAnswer } from '../papers';
import type { LiveModule } from './types';

/* Vendor payments, accounts, GST, reports and the download. The papers of a period come through ../period.tsx. */

const iso = (t: string) => new Date(t).toISOString();

interface VendorAnswer {
  entries: EntryAnswer[];
  corrections: string[];
  wages: Record<string, number>;
  terms: Record<string, VendorTerms>;
  notes: {
    id: string; no: number; at: string; by: string; vendor_id: string; purchase_id: string; lot_no: number; goods: number; gst: number; total: number; lost: number;
    reason: string; lines: { batch_id: string; qty: number; landed_cost: number }[];
  }[];
}

export const noteNo = (no: number): string => `DN-${String(no).padStart(4, '0')}`;

export const PAYABLES: LiveModule<VendorAnswer> = {
  name: 'payables', counter: [], office: ['payables'], fn: 'vendor_accounts',
  fill: (a) => void usePayables.setState({
    terms: a.terms,
    live: { books: a.entries.map(toVoucher), corrections: new Set(a.corrections), wages: a.wages },
    notes: a.notes.map((n): DebitNote => ({
      id: n.id, no: noteNo(n.no), at: iso(n.at), by: n.by, vendorId: n.vendor_id, purchaseId: n.purchase_id, lotNo: n.lot_no, goods: n.goods, gst: n.gst,
      total: n.total, lost: n.lost, reason: n.reason, lines: n.lines.map((l) => ({ batchId: l.batch_id, qty: l.qty, landedCost: l.landed_cost })),
    })),
  }),
};

interface DeskAnswer {
  drawers: { device_id: string; name: string; cash: number }[];
  unsorted: { id: string; shift_id: string; kind: 'in' | 'out'; amount: number; reason: string; staff_id: string; at: string }[];
  bank: { id: string; day: string; text: string; amount: number }[];
}

export const ACCOUNTS: LiveModule<DeskAnswer> = {
  name: 'accounts', counter: [], office: ['accounts'], fn: 'accounts_desk',
  fill: (a) => void useAccounts.setState({
    statement: a.bank,
    desk: {
      drawers: a.drawers.map((d) => ({ deviceId: d.device_id, cash: d.cash })),
      unsorted: a.unsorted.map((c): CashMovement => ({ id: c.id, shiftId: c.shift_id, kind: c.kind, amount: c.amount, reason: c.reason, staffId: c.staff_id, at: iso(c.at) })),
    },
  }),
};

interface PlaceAnswer { id: string; address: string | null; city: string | null; pin: string | null }

export const GST: LiveModule<{ firms: PlaceAnswer[]; parties: PlaceAnswer[] }> = {
  name: 'gst', counter: [], office: ['gst'], fn: 'gst_places',
  fill: (a, s, state) => {
    const place = (x: PlaceAnswer, address = ''): Place => ({ address: x.address ?? address, city: x.city ?? '', pin: x.pin ?? pinIn(x.address ?? address) });
    const firmId = s.locations.find((l) => l.id === state.settings.locationId)?.firm_id;
    const firm = a.firms.find((f) => f.id === firmId);
    useGst.setState({
      places: { ...Object.fromEntries([...a.parties, ...a.firms].map((p) => [p.id, place(p)])), ...(firm ? { shop: place(firm, state.settings.address) } : {}) },
    });
  },
};

/** Pairs between two stores, which are in no store's stock. cost only for the owner. */
export const useOnTheWay = create<{ pairs: number; cost?: number }>()(() => ({ pairs: 0 }));

export const REPORTS: LiveModule<{ pairs: number; cost?: number }> = {
  name: 'reports', counter: [], office: ['reports'], fn: 'reports_desk',
  fill: (a) => useOnTheWay.setState(a, true),
};

export const BACKUP: LiveModule<Record<string, number>> = {
  name: 'backup', counter: [], office: ['backup'], fn: 'backup_info',
  fill: (counts) => void useBackup.setState({ counts }),
};
