import type { Job, JobLine, JobReceipt, Material, MaterialMove, MaterialMoveKind } from '../../data/karigar';
import { useKarigar } from '../../data/karigarStore';
import { orderNo } from '../../data/orders';
import { filled, iso, isoOr } from '../snapshot';
import type { LiveModule } from './types';

export interface KarigarAnswer {
  materials: Material[];
  moves: { material_id: string; job_id: string | null; kind: MaterialMoveKind; qty: number; value: number }[];
  jobs: {
    id: string; no: number; at: string; by: string; karigar_id: string; due_on: string; note: string | null; order_id: string | null; order_no: number | null;
    closed_at: string | null; closed_by: string | null; close_reason: string | null;
    lines: { id: string; design_id: string; colour: string; size: string; qty: number; rate: number; list_price: number | null; mrp: number | null; floor_price: number | null }[];
  }[];
  receipts: {
    id: string; job_id: string; at: string; by: string; wages: number; purchase_id: string | null; lot_no: number | null; voucher_id: string | null; reject_reason: string | null;
    lines: { line_id: string; good: number; rejected: number }[];
  }[];
}

export const karigar: LiveModule<KarigarAnswer> = {
  name: 'karigar', counter: [], office: ['karigar'], fn: 'live_karigar',
  fill(data) {
    useKarigar.setState({
      materials: data.materials,
      // Sums, not a history: the screens only add them up.
      moves: data.moves.map((m) => filled<MaterialMove>({
        id: `${m.material_id}:${m.job_id ?? ''}:${m.kind}`, at: '', materialId: m.material_id, jobId: m.job_id, kind: m.kind, qty: m.qty, value: m.value, refId: '', by: '',
      })),
      jobs: data.jobs.map((j) => filled<Job>({
        id: j.id, no: j.no, at: iso(j.at), createdBy: j.by, karigarId: j.karigar_id, dueOn: j.due_on, note: j.note, orderId: j.order_id,
        orderNo: j.order_no ? orderNo({ no: j.order_no }) : undefined, closedAt: isoOr(j.closed_at), closedBy: j.closed_by, closeReason: j.close_reason,
        lines: j.lines.map((l) => filled<JobLine>({
          id: l.id, designId: l.design_id, colour: l.colour, size: l.size, qty: l.qty, rate: l.rate,
          prices: l.list_price !== null && l.mrp !== null && l.floor_price !== null ? { list: l.list_price, mrp: l.mrp, floor: l.floor_price } : undefined,
        })),
      })),
      receipts: data.receipts.map((r) => filled<JobReceipt>({
        id: r.id, jobId: r.job_id, at: iso(r.at), by: r.by, wages: r.wages, purchaseId: r.purchase_id, lotNo: r.lot_no, voucherId: r.voucher_id, rejectReason: r.reject_reason,
        lines: r.lines.map((l) => ({ lineId: l.line_id, good: l.good, rejected: l.rejected })),
      })),
    });
  },
};
