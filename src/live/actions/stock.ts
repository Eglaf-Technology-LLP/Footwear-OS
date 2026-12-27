import type { CountInput } from '../../data/count';
import { codeOf, useCounterWork } from '../../data/counterWork';
import { takeLots, variantLabel, type LotQty, type Picked } from '../../data/lots';
import { isNewestLot, planLotCorrection, type LotEdit } from '../../data/lotCorrection';
import { useOffers } from '../../data/offerStore';
import type { BuyLine, ReorderRules } from '../../data/reorder';
import { useReorder } from '../../data/reorderStore';
import { stockByBatch } from '../../data/selectors';
import { useData, useStockCount } from '../../data/store';
import { onTheWay, useTransfers, type ShortReason, type Transfer, type TransferInput } from '../../data/transfersStore';
import type { Batch, Variant } from '../../data/types';
import { checkOffer, type Offer } from '../../domain/offers';
import { theEngine } from '../account';
import { ServerError, type Api } from '../api';
import { OLD_DATABASE, useLive } from '../engine';
import type { Snapshot } from '../snapshot';

/* Count, lot correction, transfers, reorder and offers on the live shop. */

/**
 * Saves one paper. arrived() looks for it in what the server sent: when an answer was lost the shop is
 * asked again, so the person hears "saved" and not "try again" for a paper that is there.
 */
async function paper(what: string, typed: object, arrived: (id: string) => boolean, send: (api: Api, id: string, s: Snapshot) => Promise<unknown>): Promise<string> {
  const engine = theEngine();
  let tried = '';
  const post = () =>
    engine.post(what, typed, async (api, id, s) => {
      tried = '';
      if (arrived(id)) return;
      tried = id;
      await send(api, id, s);
    });
  try {
    return (await post()).id;
  } catch (e) {
    if (!tried || (e instanceof ServerError && e.refused)) throw e;
    await engine.sync();
    if (!useLive.getState().online || !arrived(tried)) throw e;
    return (await post()).id;
  }
}

// --- Count and lot correction ------------------------------------------------------------------------

export async function saveCount(input: CountInput): Promise<void> {
  const place = useStockCount.getState().place ?? useData.getState().settings.locationId;
  await paper('count', { ...input, place }, (id) => useData.getState().stockCounts.some((c) => c.id === id), (api, id, s) => {
    useStockCount.setState({ sent: id });
    return api.call('save_count', {
      p: {
        id, business_id: s.business.id, location_id: place, counted_by: input.countedBy, note: input.note,
        lines: Object.entries(input.rows).map(([variant_id, r]) => ({
          variant_id, expected: r.expected, counted: r.count, reason: input.reasons[variant_id] ?? null, scans: r.scans,
        })),
      },
    });
  });
  useStockCount.getState().clearCount();
}

/** opened: the sizes as they were when the person began to type. */
export async function correctLot(
  lotNo: number, opened: readonly { batch: Batch; variant: Variant; newest: boolean }[], edits: readonly LotEdit[], reason: string, place: string,
): Promise<{ tagsChanged: boolean }> {
  const edited = edits.filter((e) => {
    const was = opened.find((o) => o.batch.id === e.batchId);
    return !was || e.qtyReceived !== was.batch.qtyReceived || e.landedCost !== was.batch.landedCost || e.mrp !== was.batch.mrp || e.floorPrice !== was.batch.floorPrice
      || (e.listPrice !== undefined && e.listPrice !== was.variant.listPrice);
  });
  await paper(`correct-${lotNo}`, { edited, reason, place }, (id) => useData.getState().lotCorrections.some((c) => c.id === id), async (api, id) => {
    const d = useData.getState();
    // Somebody else may have changed the lot, or a newer delivery the price, while this was typed.
    for (const { batch, variant, newest } of opened) {
      const b = d.batches.find((x) => x.id === batch.id);
      const v = d.variants.find((x) => x.id === variant.id);
      if (!b || !v || b.qtyReceived !== batch.qtyReceived || b.landedCost !== batch.landedCost || b.mrp !== batch.mrp || b.floorPrice !== batch.floorPrice
        || newest !== isNewestLot(b, d.batches) || (newest && v.listPrice !== variant.listPrice)) {
        throw new Error('This lot was changed meanwhile. Close this window and open it again.');
      }
    }
    planLotCorrection(lotNo, edited, reason, d, ''); // the same checks as the server, in clearer words
    await api.call('correct_lot', {
      p: {
        id, purchase_id: d.purchases.find((p) => p.lotNo === lotNo)?.id ?? null, location_id: place, reason,
        lines: edited.map((e) => ({
          batch_id: e.batchId, qty_received: e.qtyReceived, landed_cost: e.landedCost, mrp: e.mrp, floor_price: e.floorPrice, list_price: e.listPrice ?? null,
        })),
      },
    });
  });
  return { tagsChanged: edited.some((e) => opened.some((o) => o.batch.id === e.batchId && (o.batch.mrp !== e.mrp || o.batch.floorPrice !== e.floorPrice))) };
}

// --- Transfers ---------------------------------------------------------------------------------------

const transfer = (id: string): Transfer | undefined => useTransfers.getState().transfers.find((t) => t.id === id);
const mustFind = (id: string): Transfer => {
  const t = transfer(id);
  if (!t) throw new Error('Transfer not found');
  return t;
};

/** Pairs a place can send: its stock less what is promised to customers. */
export function freeToSend(movements: Parameters<typeof stockByBatch>[0], kept: readonly { place: string; batchId: string; qty: number }[], place: string): Map<string, number> {
  const free = stockByBatch(movements, place);
  for (const k of kept) if (k.place === place) free.set(k.batchId, (free.get(k.batchId) ?? 0) - k.qty);
  return free;
}

function lotsOf(picked: Picked, available: ReadonlyMap<string, number>, note = ''): { batch_id: string; qty: number }[] {
  const d = useData.getState();
  return Object.entries(picked.count)
    .flatMap(([variantId, qty]): LotQty[] => takeLots(d.batches, available, variantId, qty, picked.scans, variantLabel(variantId, d.designs, d.variants) + note))
    .map((l) => ({ batch_id: l.batchId, qty: l.qty }));
}

export async function askTransfer(input: TransferInput, staffId: string): Promise<Transfer> {
  const lines = input.lines.filter((l) => l.qty > 0);
  if (input.from === input.to) throw new Error('Choose two different places');
  if (lines.length === 0) throw new Error('Enter the pairs you need');
  const id = await paper('transfer-ask', { ...input, lines, staffId }, (x) => Boolean(transfer(x)), (api, x, s) =>
    api.call('request_transfer', {
      p: { id: x, business_id: s.business.id, from: input.from, to: input.to, note: input.note, staff_id: staffId, lines: lines.map((l) => ({ variant_id: l.variantId, qty: l.qty })) },
    }));
  const t = transfer(id);
  if (!t) throw new Error('The transfer is saved. It shows here when the internet is back.');
  return t;
}

export async function sendTransfer(transferId: string, picked: Picked, carrier: string): Promise<void> {
  await paper('transfer-send', { transferId, picked, carrier }, (id) => transfer(transferId)?.dispatch?.id === id, (api, id) => {
    const t = mustFind(transferId);
    if (t.dispatch || t.cancelled) throw new Error('This transfer was already sent or cancelled');
    const { movements } = useData.getState();
    const lots = lotsOf(picked, freeToSend(movements, useTransfers.getState().kept, t.from));
    if (lots.length === 0) throw new Error('Scan or type the pairs you are sending');
    return api.call('move_transfer', { p: { id, transfer_id: t.id, step: 'send', lots, carrier } });
  });
}

export async function receiveTransfer(transferId: string, picked: Picked, place: string, shortage: ShortReason | undefined): Promise<void> {
  await paper('transfer-receive', { transferId, picked, place, shortage }, (id) => Boolean(transfer(transferId)?.receipts.some((r) => r.id === id)), (api, id) => {
    const lots = lotsOf(picked, onTheWay(mustFind(transferId)), ', still on the way');
    return api.call('move_transfer', { p: { id, transfer_id: transferId, step: 'receive', lots, place, shortage: shortage ?? null } });
  });
}

export async function writeOffTransfer(transferId: string, reason: string): Promise<void> {
  await paper('transfer-lost', { transferId, reason }, (id) => Boolean(transfer(transferId)?.writeOffs.some((w) => w.id === id)), (api, id) =>
    api.call('move_transfer', { p: { id, transfer_id: transferId, step: 'write_off', reason } }));
}

export async function cancelTransfer(transferId: string, reason: string, staffId: string): Promise<void> {
  await paper('transfer-cancel', { transferId, reason, staffId }, () => Boolean(transfer(transferId)?.cancelled), (api) =>
    api.call('cancel_transfer', { p_transfer: transferId, p_reason: reason, p_staff: staffId }));
}

// --- Reorder -------------------------------------------------------------------------------------------

export async function saveRules(rules: ReorderRules): Promise<void> {
  if (!Number.isInteger(rules.coverDays) || rules.coverDays < 1 || rules.coverDays > 365) throw new Error('Days must be 1 to 365');
  await theEngine().change((api, s) => api.call('save_reorder', { p: { business_id: s.business.id, rules: { cover_days: rules.coverDays, count_wholesale: rules.countWholesale } } }));
}

export async function saveMinimums(min: Record<string, number>): Promise<void> {
  await theEngine().change((api, s) =>
    api.call('save_reorder', { p: { business_id: s.business.id, minimums: Object.entries(min).map(([variant_id, pairs]) => ({ variant_id, pairs })) } }));
}

export async function orderFromVendor(vendorId: string, lines: readonly BuyLine[]): Promise<void> {
  if (!vendorId) throw new Error('Choose whom you ordered from');
  const pairs = lines.map((l) => ({ variant_id: l.variantId, qty: l.qty }));
  await paper('vendor-order', { vendorId, pairs }, (id) => useReorder.getState().placed.some((o) => o.id === id), (api, id, s) =>
    api.call('place_vendor_order', { p: { id, business_id: s.business.id, vendor_id: vendorId, lines: pairs } }));
  const done = new Set(lines.map((l) => l.variantId));
  useReorder.setState((s) => ({ typed: Object.fromEntries(Object.entries(s.typed).filter(([id]) => !done.has(id))) }));
}

export async function closeVendorOrder(orderId: string): Promise<void> {
  // Only open orders come from the server.
  await paper('vendor-order-close', { orderId }, () => !useReorder.getState().placed.some((o) => o.id === orderId), (api) => api.call('close_vendor_order', { p_order: orderId }));
}

// --- Offers ---------------------------------------------------------------------------------------------

/** The name of a saved offer stays: bills waiting on a counter without internet know their offer by its name. */
function offerError(e: unknown): never {
  // The column or the kind of offer is not known there.
  if (e instanceof ServerError && (e.code === 'PGRST204' || e.message.includes('offers_kind_check'))) throw new Error(OLD_DATABASE);
  if (e instanceof ServerError && e.message.includes('offers_code')) throw new Error('Another running offer has this code');
  throw e;
}

export async function saveOffer(offer: Omit<Offer, 'id' | 'createdBy'> & { id?: string }, staffId: string): Promise<void> {
  const percent = offer.type === 'percent' || offer.type === 'second_pair';
  const o: Offer = {
    ...offer, id: offer.id ?? '', createdBy: staffId, name: offer.name.trim(),
    // A box that is not on the screen for this kind may hold anything.
    percent: percent ? offer.percent : 0, amount: offer.type === 'flat' || offer.type === 'bundle' || offer.type === 'set' ? offer.amount : 0,
    buy: offer.type === 'buy_get' || offer.type === 'bundle' ? offer.buy : 0, get: offer.type === 'buy_get' ? offer.get : 0,
  };
  const error = checkOffer(o);
  if (error) throw new Error(error);
  const row = {
    kind: o.type, percent: o.percent, amount: o.amount, buy: o.buy, get: o.get, categories: o.categories, min_bill: o.minBill, starts_on: o.from, ends_on: o.to, below_floor: o.belowFloor,
  };
  // Only when it is used, so that offers without a code also work on an older database.
  const code = o.code ?? null;
  if (code && useOffers.getState().offers.some((x) => x.id !== o.id && x.active && codeOf(x, useCounterWork.getState().codes) === code)) throw new Error('Another running offer has this code');
  const withCode = { ...row, ...(code !== (useCounterWork.getState().codes[o.id] ?? null) ? { code } : {}) };
  if (offer.id) return theEngine().change((api) => api.update('offers', o.id, withCode)).catch(offerError);
  await paper('offer', { ...withCode, name: o.name }, (id) => useOffers.getState().offers.some((x) => x.id === id), async (api, id, s) => {
    if (useOffers.getState().offers.some((x) => x.id !== id && x.name.toLowerCase() === o.name.toLowerCase())) {
      throw new Error('Another offer has this name. Add the year, for example.');
    }
    await api.insert('offers', { id, business_id: s.business.id, name: o.name, created_by: staffId, active: o.active, ...withCode }).catch((e: unknown) => {
      if (!(e instanceof ServerError && e.code === '23505' && e.message.includes('offers_pkey'))) throw e;
    });
  }).catch(offerError);
}

export const switchOffer = (id: string, active: boolean): Promise<void> => theEngine().change((api) => api.update('offers', id, { active })).catch(offerError);
