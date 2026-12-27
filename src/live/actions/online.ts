import { heldTotal, planLots, statusOf, type OnlineConfig, type OnlineOrder, type ShownStatus } from '../../data/online';
import { useOnline } from '../../data/onlineStore';
import { useData } from '../../data/store';
import { financialYear, formatBillNumber } from '../../domain/billNumber';
import { theEngine } from '../account';
import { ServerError, type Api } from '../api';
import { useLive } from '../engine';
import { useOutbox } from '../outbox';
import { settingsOf } from '../snapshot';

/* Work on online orders that the server saves. The screens call these inside useChange(). */

const orderOf = (id: string): OnlineOrder => {
  const o = useOnline.getState().orders.find((x) => x.id === id);
  if (!o) throw new Error('Order not found');
  return o;
};

/** Nothing is sent when the order is already there: the answer of the first try was lost. */
async function step(what: string, id: string, target: ShownStatus, send: (api: Api, order: OnlineOrder) => Promise<void>): Promise<void> {
  await theEngine().post(`online ${what}`, { id }, async (api) => {
    const o = orderOf(id);
    if (statusOf(o, Date.now()) !== target) await send(api, o);
  });
}

/** Keeps the pairs aside at this counter's store, or at the place chosen on an office login. */
export const acceptOrderLive = (id: string, staffId: string): Promise<void> =>
  step('accept', id, 'accepted', (api, o) => {
    const d = useData.getState();
    const lots = planLots(d, useOnline.getState().orders, o, Date.now()).map((l) => ({ batch_id: l.batch.id, qty: l.qty }));
    return api.call('accept_online_order', { p_order: id, p_location: d.settings.locationId, p_lots: lots, p_staff: staffId });
  });

export const sendOutLive = (id: string, staffId: string): Promise<void> =>
  step('send', id, 'out', (api) => api.call('send_online_order', { p_order: id, p_staff: staffId }));

export function rejectOrderLive(id: string, reason: string, staffId: string): Promise<void> {
  if (reason.trim().length < 3) throw new Error('Give a reason: the customer will see it');
  return step('reject', id, 'rejected', (api) => api.call('reject_online_order', { p_order: id, p_reason: reason.trim(), p_staff: staffId }));
}

/** What the kept pairs come to now, by the GST rules of the store that keeps them. */
export function billTotalLive(order: OnlineOrder, staffId: string): number {
  const d = useData.getState();
  const { snapshot } = useLive.getState();
  return heldTotal(snapshot && order.hold ? { ...d, settings: settingsOf(snapshot, order.hold.locationId) } : d, order, staffId);
}

/** Numbers given to bills whose answer is not here yet, so that trying again does not use up another one. */
const given = new Map<string, { fy: string; seq: number; no: string }>();

function numberFor(billId: string): { fy: string; seq: number; no: string } {
  const old = given.get(billId);
  if (old) return old;
  const { billSeq, settings } = useData.getState();
  const fy = financialYear(new Date());
  const seq = (billSeq[fy] ?? 0) + 1;
  const mine = { fy, seq, no: formatBillNumber(settings.seriesPrefix, fy, seq) };
  // Written down first: the next bill of this counter must not take the same number.
  useOutbox.setState((s) => ({ seq: { ...s.seq, [fy]: Math.max(s.seq[fy] ?? 0, seq) } }));
  given.set(billId, mine);
  theEngine().show();
  return mine;
}
function giveBack(billId: string): void {
  const mine = given.get(billId);
  given.delete(billId);
  if (!mine || useOutbox.getState().seq[mine.fy] !== mine.seq) return;
  useOutbox.setState((s) => ({ seq: { ...s.seq, [mine.fy]: mine.seq - 1 } }));
  theEngine().show();
}

export interface OnlineBillInput {
  id: string;
  mode: 'cash' | 'upi' | 'card';
  reference: string;
  expected: number;
  staffId: string;
}
/** deviceId: on an office login, the counter whose drawer the cash goes into. Returns the bill number. */
export async function billOrderLive(input: OnlineBillInput, deviceId: string): Promise<string> {
  const { answer } = await theEngine().post<string>('online bill', { ...input, deviceId }, async (api, id, s) => {
    const shift = theEngine().openShift(deviceId);
    if (input.mode === 'cash' && !shift) throw new Error('Open the shift first: cash goes into the counter drawer');
    const counter = s.device !== null;
    if (counter && !theEngine().outboxIsMine()) throw new Error('This browser still holds unsent papers of another counter. Send those first.');
    const from = counter ? { bill_no: numberFor(id).no } : { device_id: await api.call<string>('office_series') };
    try {
      const no = await api.call<string>('bill_online_order', {
        p: {
          id, order_id: input.id, staff_id: input.staffId, mode: input.mode, reference: input.reference.trim() || null, expected: input.expected,
          shift_id: counter || input.mode === 'cash' ? (shift ?? null) : null, ...from,
        },
      });
      given.delete(id);
      return no;
    } catch (e) {
      if (counter && e instanceof ServerError && e.refused) giveBack(id);
      throw e;
    }
  });
  return answer;
}

export async function setPublishedLive(designId: string, on: boolean): Promise<void> {
  await theEngine().post('online design', { designId, on }, (api) => api.update('designs', designId, { online: on }));
}
export async function publishAllLive(): Promise<number> {
  return (await theEngine().post<number>('online designs', {}, (api) => api.call('publish_all_designs'))).answer;
}
export async function saveOnlineConfigLive(config: OnlineConfig): Promise<void> {
  await theEngine().post('online settings', config, (api) => api.call('save_online_settings', { p: config }));
}
