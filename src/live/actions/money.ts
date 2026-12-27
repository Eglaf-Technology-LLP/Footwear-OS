import type { EntryKind } from '../../data/accounts';
import type { StatementLine } from '../../data/bankMatch';
import type { Place } from '../../data/einvoice';
import type { Pay } from '../../data/moneyRules';
import { joinCorrections } from '../../data/moneyRules';
import { openBills, type DebitNote, type VendorTerms } from '../../data/payables';
import { usePayables } from '../../data/payablesStore';
import type { Papers } from '../../data/papers';
import type { Period } from '../../data/period';
import { useData } from '../../data/store';
import type { AccountId } from '../../domain/ledger';
import { formatINR, type Paise } from '../../domain/money';
import { theEngine } from '../account';
import { ServerError, type Api } from '../api';
import { OLD_DATABASE, useLive } from '../engine';
import { booksOf, bounds, canShow, papersOf, type BooksAnswer, type PapersAnswer } from '../papers';
import { noteNo } from '../modules/money';

/* What a person does on the pages for vendor payments, accounts, GST and backup, on the live shop. */

/** deviceId: the counter whose drawer the cash goes through. */
export interface OfficePay extends Pay {
  deviceId: string;
}
export const payOf = (pay: OfficePay) => ({
  how: pay.how, reference: pay.reference?.trim() || null, shift_id: pay.how === 'cash' ? (theEngine().openShift(pay.deviceId) ?? null) : null,
});

/** kind starts the name of the try: the same amount may honestly be paid twice (see Engine.direct). */
const saveMoney = (kind: string, input: { amount: Paise | null; pay: OfficePay; [more: string]: unknown }, check?: (id: string) => void, day?: string) =>
  theEngine().post(`money ${kind}`, day ? { ...input, day } : input, (api, id, s) => {
    check?.(id);
    const { pay, ...rest } = input;
    const p = { ...rest, id, business_id: s.business.id, kind, pay: payOf(pay) };
    return day ? api.call('save_money_on', { p, p_day: day }) : api.call('save_money', { p });
  });

// ------------------------------------------------------------------------------- vendors

export async function payVendor(input: { partyId: string; amount: Paise; pay: OfficePay; billKey?: string; asAdvance: boolean }): Promise<void> {
  await saveMoney('vendor_payment', { party_id: input.partyId, amount: input.amount, pay: input.pay, ref_id: input.billKey ?? null, advance: input.asAdvance }, (id) => {
    // The server checks what we owe in all, but not that this one bill is still open. Someone else may just have paid it.
    const live = usePayables.getState().live;
    if (!input.billKey || !live || live.books.some((v) => v.id === id)) return;
    const bill = openBills(joinCorrections(live.books, live.corrections), 'creditors', input.partyId).bills.find((b) => b.key === input.billKey);
    if (!bill) throw new Error('This bill is not open any more');
    if (input.amount > bill.left) throw new Error(`Only ${formatINR(bill.left)} is left on this bill`);
  });
}

export const receiveFromVendor = async (partyId: string, amount: Paise, pay: OfficePay): Promise<void> =>
  void (await saveMoney('vendor_refund', { party_id: partyId, amount, pay }));

export const payCharges = async (input: { billKey: string; amount: Paise; pay: OfficePay; paidTo: string }): Promise<void> =>
  void (await saveMoney('charges', { ref_id: input.billKey, amount: input.amount, pay: input.pay, note: input.paidTo.trim() }));

export async function saveTerms(partyId: string, terms: VendorTerms, creditDays: number): Promise<void> {
  // In the database 0 stands for "not set", and the page would show the usual 30 days again.
  if (!Number.isInteger(creditDays) || creditDays < 1 || creditDays > 365) throw new Error('Credit days must be 1 to 365');
  await theEngine().change((api) => api.update('parties', partyId, { msme: terms.msme, written_agreement: terms.agreement, credit_days: creditDays }));
}

/** From the stock of the place chosen in Settings. */
export async function returnToVendor(input: { purchaseId: string; lines: { batchId: string; qty: number }[]; reason: string }): Promise<DebitNote> {
  const p = {
    purchase_id: input.purchaseId, location_id: useData.getState().settings.locationId, reason: input.reason.trim(),
    lines: input.lines.filter((l) => l.qty > 0).map((l) => ({ batch_id: l.batchId, qty: l.qty })),
  };
  const { id, answer } = await theEngine().post('vendor return', p, (api, id) => api.call<number>('return_to_vendor', { p: { ...p, id } }));
  const note = usePayables.getState().notes.find((n) => n.id === id);
  if (!note) throw new Error(`Debit note ${noteNo(answer)} is saved. Open it from the list when the internet is back.`);
  return note;
}

// ------------------------------------------------------------------------------- accounts

/** day: only for an older day than today. */
export const saveEntry = async (input: { kind: EntryKind; amount: Paise | null; pay: OfficePay; note: string; day?: string }): Promise<void> =>
  void (await saveMoney(input.kind, { amount: input.amount, pay: input.pay, note: input.note.trim() || null }, undefined, input.day).catch((e: unknown) => {
    throw input.day && e instanceof ServerError && e.code === 'PGRST202' ? new Error(OLD_DATABASE) : e;
  }));

/** Work whose answer was lost. Doing it again is refused as "already", which then means that it was saved. */
const lost = new Set<string>();
export async function onlyOnce(key: string, already: string, typed: object, send: (api: Api) => Promise<unknown>): Promise<void> {
  await theEngine().post(key, typed, async (api) => {
    try {
      await send(api);
    } catch (e) {
      if (e instanceof ServerError && !e.refused) lost.add(key);
      if (!(e instanceof ServerError && e.refused && lost.has(key) && e.message.includes(already))) throw e;
    }
    lost.delete(key);
  });
}

/** deviceId: needed when the entry moved cash in a drawer; it goes back through a drawer that is open now. */
export const reverseEntry = (voucherId: string, reason: string, deviceId?: string): Promise<void> =>
  onlyOnce(`reverse ${voucherId}`, 'already reversed', { reason }, (api) =>
    api.call('reverse_entry', { p_voucher: voucherId, p_reason: reason, p_shift: deviceId ? (theEngine().openShift(deviceId) ?? null) : null }));

export const sortCash = (movementId: string, account: AccountId): Promise<void> =>
  onlyOnce(`sort ${movementId}`, 'already sorted', { account }, (api) => api.call('sort_cash', { p_movement: movementId, p_account: account }));

/** Returns how many lines were new. */
export async function addBankLines(lines: readonly StatementLine[]): Promise<number> {
  let added = 0;
  await theEngine().change(async (api) => {
    added = await api.call<number>('save_bank_lines', { p_lines: lines });
  });
  return added;
}

export const clearBankLines = (): Promise<void> => theEngine().change((api) => api.call('clear_bank_lines'));

// ------------------------------------------------------------------------------- GST

const placeRow = (p: Place) => {
  if (p.pin && !/^[1-9]\d{5}$/.test(p.pin)) throw new Error('A PIN code has 6 digits');
  return { address: p.address.trim() || null, city: p.city.trim() || null, pin_code: p.pin || null };
};

/** Addresses for the next e-invoice. shop goes to our own firm; without firmId, that of the place chosen in Settings. */
export async function savePlaces(shop: Place | null, buyer: { id: string; place: Place } | null, firmId?: string): Promise<void> {
  const [ours, theirs] = [shop && placeRow(shop), buyer && placeRow(buyer.place)];
  await theEngine().change(async (api, s) => {
    const firm = firmId ?? s.locations.find((l) => l.id === useData.getState().settings.locationId)?.firm_id;
    if (ours && firm) await api.update('firms', firm, ours);
    if (theirs && buyer) await api.update('parties', buyer.id, theirs);
  });
}

// ------------------------------------------------------------------------------- backup

/** The papers of a period with the complete books in them, for the lists. */
export async function loadLists(period: Period): Promise<Papers> {
  const engine = theEngine();
  const [papers, books] = await Promise.all([engine.query<PapersAnswer>('shop_papers', bounds(period)), engine.query<BooksAnswer>('shop_books', bounds(period))]);
  let { snapshot } = useLive.getState();
  if (snapshot && !canShow(papers, snapshot)) {
    await engine.sync({ force: true });
    ({ snapshot } = useLive.getState());
  }
  if (!snapshot || !canShow(papers, snapshot)) throw new Error('The shop is changing just now. Try again.');
  return { ...papersOf(papers, period, snapshot, useData.getState()), books: booksOf(books, period) };
}

interface ShopCopy {
  made_at: string;
  business: Record<string, unknown>;
  tables: Record<string, Record<string, unknown>[]>;
}

/** Everything the server has of this shop, as the text of one file. Photos come in small parts, because they are large. */
export async function shopCopy(): Promise<string> {
  const engine = theEngine();
  const copy = await engine.query<ShopCopy>('shop_backup');
  const designs = copy.tables.designs ?? [];
  for (let i = 0; i < designs.length; i += 20) {
    const part = designs.slice(i, i + 20);
    const photos = await engine.query<{ id: string; photos: string[] }[]>('design_photos', { p_designs: part.map((d) => d.id) });
    for (const d of part) d.photos = photos.find((x) => x.id === d.id)?.photos ?? [];
  }
  return JSON.stringify({ app: 'footwear-os', kind: 'copy of the live shop', ...copy });
}
