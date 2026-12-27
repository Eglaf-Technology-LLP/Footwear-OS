import { POINT_VALUE } from './loyalty';
import type { Paise } from './money';

export type TenderMode = 'cash' | 'upi' | 'card' | 'split' | 'credit' | 'many';
export type PayParts = Record<'cash' | 'upi' | 'card' | 'credit', Paise>;
export const NO_PARTS: PayParts = { cash: 0, upi: 0, card: 0, credit: 0 };

export interface TenderInput {
  total: Paise;
  mode: TenderMode;
  /** The cash part when paying cash and UPI, or the part paid now on udhaar. */
  part: Paise;
  creditNote?: { no: string; left: Paise } | null;
  points: number;
  /** For "many": what is paid in each way. */
  parts?: PayParts;
}

export interface TenderPayment {
  mode: 'cash' | 'upi' | 'card' | 'credit' | 'credit_note' | 'loyalty';
  amount: Paise;
  reference?: string;
}

/** Credit note first, then points, then money. Returns what is left to pay and the payments. */
export function buildTender(t: TenderInput): { due: Paise; payments: TenderPayment[]; error?: string } {
  const payments: TenderPayment[] = [];
  let due = t.total;
  if (t.creditNote && t.creditNote.left > 0 && due > 0) {
    const amount = Math.min(due, t.creditNote.left);
    payments.push({ mode: 'credit_note', amount, reference: t.creditNote.no });
    due -= amount;
  }
  const points = Math.min(t.points, Math.floor(due / POINT_VALUE));
  if (points > 0) {
    payments.push({ mode: 'loyalty', amount: points * POINT_VALUE });
    due -= points * POINT_VALUE;
  }
  if (due === 0) return { due, payments };
  if (t.mode === 'cash') payments.push({ mode: 'cash', amount: due });
  if (t.mode === 'upi') payments.push({ mode: 'upi', amount: due, reference: 'UPI-QR' });
  if (t.mode === 'card') payments.push({ mode: 'card', amount: due, reference: 'CARD' });
  if (t.mode === 'split') {
    if (t.part <= 0 || t.part >= due) return { due, payments, error: 'Enter the cash part of the split' };
    payments.push({ mode: 'cash', amount: t.part }, { mode: 'upi', amount: due - t.part, reference: 'UPI-QR' });
  }
  if (t.mode === 'credit') {
    if (t.part >= due) return { due, payments, error: 'Nothing is left for udhaar; choose cash' };
    if (t.part > 0) payments.push({ mode: 'cash', amount: t.part });
    payments.push({ mode: 'credit', amount: due - t.part });
  }
  if (t.mode === 'many') {
    const parts = t.parts ?? NO_PARTS;
    for (const mode of ['cash', 'upi', 'card', 'credit'] as const) {
      if (parts[mode] > 0) payments.push({ mode, amount: parts[mode], ...(mode === 'upi' ? { reference: 'UPI-QR' } : mode === 'card' ? { reference: 'CARD' } : {}) });
    }
    const left = due - partsTotal(parts);
    if (left !== 0) return { due, payments, error: left > 0 ? 'The parts are less than the bill' : 'The parts are more than the bill' };
  }
  return { due, payments };
}

export const partsTotal = (p: PayParts): Paise => p.cash + p.upi + p.card + p.credit;
