import { lotsFor, type AdjustInput } from '../../data/adjust';
import type { LotQty } from '../../data/lots';
import { brandOf } from '../../data/brand';
import type { PartyRow } from '../../data/partyImport';
import type { PreviewRow } from '../../data/priceChange';
import type { ReceiveInput } from '../../data/purchase';
import type { BuyLine } from '../../data/reorder';
import { useReorder } from '../../data/reorderStore';
import type { Design } from '../../data/types';
import { theEngine } from '../account';
import { ServerError, type Api } from '../api';
import { OLD_DATABASE } from '../engine';
import type { Snapshot } from '../snapshot';

/*
 * Adjustments, prices, files, vendor orders and shelves on the live shop. The server knows the id of every
 * paper and answers the same again, so pressing twice, or again after a lost answer, saves once.
 */

async function send<T>(what: string, typed: object, work: (api: Api, id: string, s: Snapshot) => Promise<T>): Promise<T> {
  try {
    return (await theEngine().post(what, typed, work)).answer;
  } catch (e) {
    if (e instanceof ServerError && e.code === 'PGRST202') throw new Error(OLD_DATABASE);
    throw e;
  }
}

/** The lots sent with an id. After a lost answer the pairs may be gone already, and choosing again would fail or differ. */
const lotsSent = new Map<string, LotQty[]>();
export const saveAdjustment = (a: AdjustInput): Promise<number> =>
  send('adjust', a, (api, id, s) => {
    const lots = lotsSent.get(id) ?? lotsFor(a);
    lotsSent.set(id, lots);
    return api.call<number>('save_adjustment', {
      p: { id, business_id: s.business.id, location_id: a.locationId, reason: a.reason, note: a.note, photo: a.photo ?? null, lots: lots.map((l) => ({ batch_id: l.batchId, qty: l.qty })) },
    });
  });

export const reverseAdjustment = (adjustmentId: string, reason: string): Promise<number> =>
  send(`adjust-back-${adjustmentId}`, { reason }, (api, id) => api.call<number>('reverse_adjustment', { p: { id, adjustment_id: adjustmentId, reason } }));

export function changePrices(rows: readonly PreviewRow[], note: string): Promise<number> {
  const lines = rows.map((r) => ({ variant_id: r.variantId, old_list: r.oldList, old_mrp: r.oldMrp, list: r.list, mrp: r.mrp, floor: r.floor }));
  return send('prices', { lines, note }, (api, id, s) => api.call<number>('change_prices', { p: { id, business_id: s.business.id, note, lines } }));
}

/** typed: the rows of the file. The ids of new designs are made again at each try, so they do not count as a change. */
export function importStock(typed: object, input: ReceiveInput, designs: readonly Design[], place: string): Promise<number> {
  return send('stock-file', { typed, ...input, lines: input.lines.length, place }, (api, id, s) => api.call<number>('import_stock', {
    p: {
      id, business_id: s.business.id, location_id: place, kind: input.kind, vendor_id: input.vendorId ?? null, vendor_bill_no: input.vendorBillNo ?? null,
      received_on: input.receivedOn, freight: input.freight, packing: input.packing, other_charges: input.otherCharges, gst: input.gst ?? 0,
      designs: designs.map((d) => ({ id: d.id, design_no: d.designNo, name: d.name, brand: brandOf(d), category: d.category, style: d.style, colour_hex: d.colourHex, hsn: d.hsn, tax_class: d.taxClass })),
      lines: input.lines.map((l) => ({
        design_id: l.designId, size: l.size, colour: l.colour, qty: l.qty, unit_cost: l.unitCost, list_price: l.listPrice, mrp: l.mrp, floor_price: l.floorPrice,
      })),
    },
  }));
}

export function importParties(kind: 'vendor' | 'customer' | 'retailer', rows: readonly PartyRow[]): Promise<number> {
  const people = rows.map((r) => ({
    name: r.name, mobile: r.mobile || null, gstin: r.gstin || null, state_code: r.stateCode || null, address: r.address || null, credit_limit: r.creditLimit, credit_days: r.creditDays,
  }));
  return send(`people-file-${kind}`, people, (api, id, s) => api.call<number>('import_parties', { p: { id, business_id: s.business.id, kind, rows: people } }));
}

export async function saveVendorOrder(vendorId: string, lines: readonly BuyLine[], dueOn: string, note: string): Promise<number> {
  if (!vendorId) throw new Error('Choose the vendor');
  const pairs = lines.map((l) => ({ variant_id: l.variantId, qty: l.qty }));
  const no = await send('vendor-order-new', { vendorId, pairs, dueOn, note }, (api, id, s) =>
    api.call<number>('save_vendor_order', { p: { id, business_id: s.business.id, vendor_id: vendorId, due_on: dueOn || null, note, lines: pairs } }));
  const done = new Set(lines.map((l) => l.variantId));
  useReorder.setState((s) => ({ typed: Object.fromEntries(Object.entries(s.typed).filter(([id]) => !done.has(id))) }));
  return no;
}

export const saveShelf = async (designId: string, locationId: string, shelf: string): Promise<void> => {
  try {
    await theEngine().change((api) => api.call('save_shelf', { p_design: designId, p_location: locationId, p_shelf: shelf }));
  } catch (e) {
    if (e instanceof ServerError && e.code === 'PGRST202') throw new Error(OLD_DATABASE);
    throw e;
  }
};
