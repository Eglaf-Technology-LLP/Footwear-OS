import { pickKey, useTransfers, type ShortReason, type Transfer } from '../../data/transfersStore';
import { keepDraft } from '../drafts';
import type { LiveModule } from './types';

interface Answer {
  transfers: {
    id: string; no: number; from: string; to: string; note: string | null; requested_at: string; requested_by: string; carrier: string | null;
    shortage_reason: ShortReason | null; shortage_by: string | null; shortage_at: string | null;
    cancel_reason: string | null; cancelled_by: string | null; cancelled_at: string | null;
    lines: { variant_id: string; qty: number }[];
    steps: { id: string; step: 'sent' | 'received' | 'written_off'; at: string; by: string; place: string | null; reason: string | null; lots: { batch_id: string; qty: number }[] }[];
    /** Missing on a counter. */
    lost: number | null;
  }[];
  kept: { location_id: string; batch_id: string; qty: number }[];
}

function toTransfer(t: Answer['transfers'][number]): Transfer {
  const steps = t.steps.map((s) => ({ ...s, lots: s.lots.map((l) => ({ batchId: l.batch_id, qty: l.qty })) }));
  const sent = steps.find((s) => s.step === 'sent');
  return {
    id: t.id, no: `TR-${t.no}`, from: t.from, to: t.to, requestedAt: t.requested_at, requestedBy: t.requested_by, ...(t.note ? { note: t.note } : {}),
    lines: t.lines.map((l) => ({ variantId: l.variant_id, qty: l.qty })),
    ...(sent ? { dispatch: { id: sent.id, at: sent.at, by: sent.by, lots: sent.lots, ...(t.carrier ? { carrier: t.carrier } : {}) } } : {}),
    receipts: steps.filter((s) => s.step === 'received').map((s) => ({ id: s.id, at: s.at, by: s.by, lots: s.lots, place: s.place ?? '' })),
    ...(t.shortage_reason ? { shortage: { at: t.shortage_at ?? '', by: t.shortage_by ?? '', reason: t.shortage_reason } } : {}),
    writeOffs: steps.filter((s) => s.step === 'written_off').map((s) => ({ id: s.id, at: s.at, by: s.by, lots: s.lots, reason: s.reason ?? '', value: t.lost ?? 0 })),
    ...(t.cancelled_at ? { cancelled: { at: t.cancelled_at, by: t.cancelled_by ?? '', reason: t.cancel_reason ?? '' } } : {}),
  };
}

keepDraft('picked', useTransfers, 'picked');

/** Also for the buying plan, which counts the pairs between our places. */
export const transfers: LiveModule<Answer> = {
  name: 'transfers', counter: ['transfers'], office: ['transfers', 'reorder'], fn: 'transfer_list',
  fill: (data) => {
    const list = data.transfers.map(toTransfer);
    const steps = new Set(list.map(pickKey));
    const { picked } = useTransfers.getState();
    const gone = Object.keys(picked).filter((k) => !steps.has(k));
    useTransfers.setState({
      transfers: list,
      kept: data.kept.map((k) => ({ place: k.location_id, batchId: k.batch_id, qty: k.qty })),
      ...(gone.length ? { picked: Object.fromEntries(Object.entries(picked).filter(([k]) => steps.has(k))) } : {}),
    });
  },
};
