import { useEffect, useMemo } from 'react';
import {
  addRepair, addRequest, checkRepair, factsOf, stepRepair, stepRequest, useCare, useUnsentRequests, type MissedFact, type Repair, type RepairInput, type RepairStep, type RequestInput,
  type RequestStep, type SizeRequest,
} from '../../data/care';
import { LIVE } from '../../data/mode';
import { useData } from '../../data/store';
import { theEngine } from '../account';
import { ServerError } from '../api';
import { useLive } from '../engine';
import { repairOf, type RepairRow } from '../modules/care';
import type { View } from '../period';
import { useServer } from '../serverAnswer';
import { post } from './orderWork';

/* What a person does about sizes that were not here and about repairs. In the demo the browser does it. */

/** Noted on the device first, so a counter without internet loses nothing. */
export function noteRequest(input: RequestInput, staffId: string): SizeRequest {
  const r = addRequest(input, staffId);
  if (LIVE) {
    useUnsentRequests.setState((s) => ({ items: [...s.items, r] }));
    void sendRequests();
  }
  return r;
}

let sending = false;
let again = 0;
/** What the server refuses for good is dropped: it is a note for the owner, not a paper. */
export async function sendRequests(): Promise<void> {
  if (!LIVE || sending || !useLive.getState().online) return;
  sending = true;
  try {
    for (let r = useUnsentRequests.getState().items[0]; r; r = useUnsentRequests.getState().items[0]) {
      const id = r.id;
      try {
        await theEngine().query('save_size_request', {
          p: {
            id, location_id: r.locationId, asked_at: r.at, variant_id: r.variantId ?? null, design_id: r.designId ?? null, size: r.size ?? null, what: r.what ?? null,
            name: r.name ?? null, mobile: r.mobile ?? null, staff_id: r.by,
          },
        });
      } catch (e) {
        // No internet, or the SQL for it is not run yet: later.
        if (!(e instanceof ServerError) || !e.refused || e.code === 'PGRST202') {
          // A short break may pass without the app ever calling itself offline, so nothing else would start it again.
          clearTimeout(again);
          if (!(e instanceof ServerError) || e.code !== 'PGRST202') again = Number(setTimeout(() => void sendRequests(), 10_000));
          return;
        }
        useCare.setState((s) => ({ requests: s.requests.filter((x) => x.id !== id) }));
      }
      useUnsentRequests.setState((s) => ({ items: s.items.filter((x) => x.id !== id) }));
    }
  } finally {
    sending = false;
  }
}

export function useSendRequests(): void {
  const waiting = useUnsentRequests((s) => s.items.length);
  const online = useLive((s) => s.online);
  const stamp = useLive((s) => s.snapshot?.stamp);
  useEffect(() => {
    if (LIVE && waiting > 0 && online) void sendRequests();
  }, [waiting, online, stamp]);
}

export async function moveRequest(id: string, step: RequestStep, staffId: string): Promise<void> {
  if (!LIVE) return stepRequest(id, step);
  if (useUnsentRequests.getState().items.some((r) => r.id === id)) {
    // The server does not know it yet. One taken back never has to go.
    if (step === 'mistake') {
      useUnsentRequests.setState((s) => ({ items: s.items.filter((r) => r.id !== id) }));
      return stepRequest(id, step);
    }
    await sendRequests();
  }
  await post(`size-request-${id}-${step}`, {}, (api) => api.call('close_size_request', { p_id: id, p_step: step, p_staff: staffId }));
}

export async function takeRepair(input: RepairInput, photo: string, staffId: string): Promise<Repair> {
  if (!LIVE) return addRepair(input, photo, staffId);
  const r = checkRepair(input);
  const { id, answer } = await post('repair', { ...r, photo }, (api, id) =>
    api.call<string>('save_repair', {
      p: {
        id, location_id: useData.getState().settings.locationId, kind: r.kind, name: r.name ?? null, mobile: r.mobile ?? null, bill_id: r.billId ?? null, batch_id: r.batchId ?? null,
        item: r.item ?? null, problem: r.problem, note: r.note ?? null, charge: r.charge, due_on: r.dueOn, photo: photo || null, staff_id: staffId,
      },
    }));
  const saved = useCare.getState().repairs.find((x) => x.id === id);
  if (!saved) throw new Error(`Slip ${answer} is saved. Open it from the list when the internet is back.`);
  return saved;
}

export async function moveRepair(id: string, s: RepairStep, staffId: string): Promise<void> {
  if (!LIVE) return stepRepair(id, s, staffId);
  await post(`repair-${id}`, s, (api) => api.call('move_repair', {
    p: { id, step: s.step, sent_to: s.step === 'sent' ? s.sentTo : null, outcome: s.step === 'given' ? s.outcome : null, due_on: s.step === 'day' ? s.dueOn : null, staff_id: staffId },
  }));
}

export async function repairPhoto(r: Repair): Promise<string | null> {
  return r.photo === true ? theEngine().query<string | null>('repair_photo', { p_id: r.id }) : r.photo ?? null;
}

export interface CareYear {
  missed: MissedFact[];
  repairs: Repair[];
}
interface YearAnswer {
  stamp: string;
  missed: {
    day: string; location_id: string; variant_id: string | null; design_id: string | null; size: string | null; what: string | null; times: number; bought: number; value: number; bought_value: number;
  }[];
  repairs: RepairRow[];
}
/** The last 365 days. For the owner and managers from their own login. */
export function useCareYear(ask = true): View<CareYear> {
  const { requests, repairs } = useCare();
  const { data: got, ...rest } = useServer<YearAnswer>('care_year', ask ? {} : null);
  const live = useMemo(() => got && {
    missed: got.missed.map((m): MissedFact => ({
      day: m.day, locationId: m.location_id, times: m.times, bought: m.bought, value: m.value, boughtValue: m.bought_value, ...(m.variant_id ? { variantId: m.variant_id } : {}),
      ...(m.design_id ? { designId: m.design_id } : {}), ...(m.size ? { size: m.size } : {}), ...(m.what ? { what: m.what } : {}),
    })),
    repairs: got.repairs.map(repairOf),
  }, [got]);
  const here = useMemo(() => ({ missed: factsOf(requests), repairs }), [requests, repairs]);
  return { ...rest, data: LIVE ? live : here };
}

interface TopsAnswer { stamp: string; tops: Record<string, number> }
export const usePriceTops = (): View<TopsAnswer> => useServer<TopsAnswer>('price_tops', {});
