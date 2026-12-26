import { useMemo } from 'react';
import { allVouchers } from '../../data/books';
import { useData } from '../../data/store';
import { ageing, statement } from '../../domain/ageing';
import type { Paise } from '../../domain/money';

/** Udhaar of one party, as saveBill checks it: goods on credit less receipts, advances apart. */
export function useOwed(partyId: string): { owed: Paise; oldestDays: number } {
  const data = useData();
  return useMemo(() => {
    if (!partyId) return { owed: 0, oldestDays: 0 };
    const rows = statement(allVouchers(data).map((v) => ({ ...v, lines: v.lines.filter((l) => l.account === 'debtors') })), partyId);
    return { owed: rows.at(-1)?.balance ?? 0, oldestDays: ageing(rows).oldestDays };
  }, [data, partyId]);
}
