import type { PartyRow } from './partyImport';
import type { ReceiveInput } from './purchase';
import { useData } from './store';
import type { Design } from './types';
import { uid } from '../lib/util';

/* The demo: a file is saved as a whole or not at all, as the server does it. */

function allOrNothing<T>(work: () => T): T {
  const before = useData.getState();
  try {
    return work();
  } catch (e) {
    useData.setState(before);
    throw e;
  }
}

export const importStockHere = (input: ReceiveInput, designs: readonly Design[], staffId: string): number =>
  allOrNothing(() => {
    for (const d of designs) useData.getState().saveDesign(d, staffId);
    return useData.getState().receivePurchase(input, staffId).lotNo;
  });

export const importPartiesHere = (kind: 'vendor' | 'customer' | 'retailer', rows: readonly PartyRow[], staffId: string): number =>
  allOrNothing(() => {
    for (const r of rows) {
      useData.getState().saveParty({
        id: uid(), kind, name: r.name, creditLimit: r.creditLimit, creditDays: r.creditDays, ...(r.mobile ? { mobile: r.mobile } : {}), ...(r.gstin ? { gstin: r.gstin } : {}),
        ...(r.stateCode ? { stateCode: r.stateCode } : {}), ...(r.address ? { address: r.address } : {}),
      }, staffId);
    }
    return rows.length;
  });
