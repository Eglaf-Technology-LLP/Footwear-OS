import { useMemo } from 'react';
import { LIVE } from '../../data/mode';
import { allVouchers } from '../../data/books';
import { useData } from '../../data/store';
import { ageing, statement } from '../../domain/ageing';
import type { Paise } from '../../domain/money';
import { useLive } from '../../live/engine';
import { useWholesale } from '../../data/wholesaleStore';
import type { Bill } from '../../data/types';

/** Udhaar of one party, as saveBill checks it: goods on credit less receipts, advances apart. */
export function useOwed(partyId: string): { owed: Paise; oldestDays: number } {
  const data = useData();
  // Live, old entries are only on the server: it says how old the oldest unpaid invoice is.
  const due = useLive((s) => s.snapshot?.dues?.find((d) => d.party_id === partyId));
  return useMemo(() => {
    if (!partyId) return { owed: 0, oldestDays: 0 };
    const rows = statement(allVouchers(data).map((v) => ({ ...v, lines: v.lines.filter((l) => l.account === 'debtors') })), partyId);
    return { owed: rows.at(-1)?.balance ?? 0, oldestDays: LIVE ? (due?.oldest_days ?? 0) : ageing(rows).oldestDays };
  }, [data, partyId, due]);
}

/** Bills with, live, the older invoices of this screen. */
export function useInvoices(): readonly Bill[] {
  const bills = useData((s) => s.bills);
  const old = useWholesale((s) => s.oldBills);
  return useMemo(() => (old.length ? [...bills, ...old.filter((b) => !bills.some((x) => x.id === b.id))] : bills), [bills, old]);
}
