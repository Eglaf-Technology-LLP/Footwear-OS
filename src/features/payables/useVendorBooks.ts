import { useMemo } from 'react';
import { allVouchers } from '../../data/books';
import { partyBooks, useKarigar } from '../../data/karigarStore';
import { LIVE } from '../../data/mode';
import { joinCorrections } from '../../data/moneyRules';
import { usePayables } from '../../data/payablesStore';
import { useData } from '../../data/store';
import type { Voucher } from '../../domain/ledger';

/**
 * all: every entry in the accounts of vendors and karigars. joined: with our own material taken out of a
 * karigar's lot, as bills and statements show it. Live, a device holds only recent papers, so both come
 * from the server.
 */
export function useVendorBooks(): { all: readonly Voucher[]; joined: readonly Voucher[] } {
  const data = useData();
  const receipts = useKarigar((s) => s.receipts);
  const live = usePayables((s) => s.live);
  return useMemo(() => {
    if (LIVE) return { all: live?.books ?? [], joined: live ? joinCorrections(live.books, live.corrections) : [] };
    const all = allVouchers(data);
    return { all, joined: partyBooks(all, receipts) };
  }, [data, receipts, live]);
}
