import { useCare, useUnsentRequests, type Problem, type Repair, type RepairOutcome, type SizeRequest } from '../../data/care';
import type { LiveModule } from './types';

const iso = (at: string) => new Date(at).toISOString();

export interface RepairRow {
  id: string; no: string; kind: Repair['kind']; at: string; location_id: string; by: string; name: string | null; mobile: string | null; bill_id: string | null; bill_no: string | null;
  batch_id: string | null; item: string | null; problem: Problem; note: string | null; charge: number; due_on: string; sent_to: string | null; sent_at: string | null;
  ready_at: string | null; outcome: RepairOutcome | null; closed_at: string | null; photo: boolean;
}
interface CareAnswer {
  requests: {
    id: string; at: string; location_id: string; variant_id: string | null; design_id: string | null; size: string | null; what: string | null; value: number;
    name: string | null; mobile: string | null; by: string; told_at: string | null;
  }[];
  repairs: RepairRow[];
}

export const repairOf = (r: RepairRow): Repair => ({
  id: r.id, no: r.no, kind: r.kind, at: iso(r.at), locationId: r.location_id, by: r.by, problem: r.problem, charge: r.charge, dueOn: r.due_on,
  ...(r.name ? { name: r.name } : {}), ...(r.mobile ? { mobile: r.mobile } : {}), ...(r.bill_id ? { billId: r.bill_id } : {}), ...(r.bill_no ? { billNo: r.bill_no } : {}),
  ...(r.batch_id ? { batchId: r.batch_id } : {}), ...(r.item ? { item: r.item } : {}), ...(r.note ? { note: r.note } : {}), ...(r.sent_to ? { sentTo: r.sent_to } : {}),
  ...(r.sent_at ? { sentAt: iso(r.sent_at) } : {}), ...(r.ready_at ? { readyAt: iso(r.ready_at) } : {}), ...(r.outcome ? { outcome: r.outcome } : {}),
  ...(r.closed_at ? { closedAt: iso(r.closed_at) } : {}), ...(r.photo ? { photo: true as const } : {}),
});

/** People who wait for a size, and pairs taken for repair. Always here, because sizes are noted while billing. */
export const care: LiveModule<CareAnswer> = {
  name: 'care', counter: ['missed', 'repairs'], office: ['missed', 'repairs', 'clearance'], fn: 'live_care', always: true,
  fill: (a) => {
    const got = a.requests.map((r): SizeRequest => ({
      id: r.id, at: iso(r.at), locationId: r.location_id, value: r.value, by: r.by, ...(r.variant_id ? { variantId: r.variant_id } : {}), ...(r.design_id ? { designId: r.design_id } : {}),
      ...(r.size ? { size: r.size } : {}), ...(r.what ? { what: r.what } : {}), ...(r.name ? { name: r.name } : {}), ...(r.mobile ? { mobile: r.mobile } : {}),
      ...(r.told_at ? { toldAt: iso(r.told_at) } : {}),
    }));
    const known = new Set(got.map((r) => r.id));
    useCare.setState({ requests: [...useUnsentRequests.getState().items.filter((r) => !known.has(r.id)).reverse(), ...got], repairs: a.repairs.map(repairOf) });
  },
};
